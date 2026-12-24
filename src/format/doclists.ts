/** Properties of the paragraphs of an old Word document: where rows of tables end, and the numbers Word itself puts before the points of a list. */

/** Places of tables of the document, in its heading: the offset, its length follows. */
const STYLES = 0xa2;
const PAGES = 0x102;
const LISTS = 0x2e2;
const OVERRIDES = 0x2ea;
const PAGE = 512;

const ROW_END = 0x2417;
const LIST = 0x460b;
const LEVEL = 0x260a;
const LEVELS = 9;

interface Properties {
  rowEnd?: boolean;
  /** Number of the list, 0 = none, and the level in it. */
  list?: number;
  level?: number;
}

/** Bytes of a value by the kind of the property; 6 has its length before it. */
const SIZES = [1, 1, 2, 4, 2, 2, 0, 3];

function properties(b: Buffer): Properties {
  const out: Properties = {};
  for (let at = 0; at + 2 < b.length; ) {
    const code = b.readUInt16LE(at);
    at += 2;
    if (code === ROW_END) out.rowEnd = b[at] === 1;
    else if (code === LIST) out.list = b.readUInt16LE(at);
    else if (code === LEVEL) out.level = b[at];
    const kind = code >> 13;
    if (kind !== 6) at += SIZES[kind];
    else if (code === 0xd608) at += b.readUInt16LE(at) + 1;
    else if (code === 0xc615 && b[at] === 255) return out;
    else at += b[at] + 1;
  }
  return out;
}

/** Properties the styles give, those of the style below included. */
function styles(main: Buffer, table: Buffer): (id: number) => Properties {
  const from = main.readUInt32LE(STYLES);
  const head = table.readUInt16LE(from);
  const count = table.readUInt16LE(from + 2);
  const base = table.readUInt16LE(from + 4);
  const own: { below: number; is: Properties }[] = [];
  for (let i = 0, at = from + 2 + head; i < count && at + 2 <= table.length; i++) {
    const size = table.readUInt16LE(at);
    const style = table.subarray(at + 2, at + 2 + size);
    at += 2 + size;
    if (size < base + 4) {
      own.push({ below: 0xfff, is: {} });
      continue;
    }
    const kind = style.readUInt16LE(2);
    let next = base + 2 + style.readUInt16LE(base) * 2 + 2;
    next += next & 1;
    const length = (kind & 15) === 1 && next + 2 <= size ? style.readUInt16LE(next) : 0;
    own.push({ below: kind >> 4, is: length > 2 ? properties(style.subarray(next + 4, next + 2 + length)) : {} });
  }
  const of = (id: number, depth = 0): Properties => (own[id] && depth < 12 ? { ...of(own[id].below, depth + 1), ...own[id].is } : {});
  return of;
}

/** Properties of the paragraph that ends at a place in the stream. */
export function paragraphProperties(main: Buffer, table: Buffer): Map<number, Properties> {
  const out = new Map<number, Properties>();
  let style: (id: number) => Properties = () => ({});
  try {
    style = styles(main, table);
  } catch {
    // the paragraphs' own properties have to do
  }
  const at = main.readUInt32LE(PAGES);
  const count = Math.floor((main.readUInt32LE(PAGES + 4) - 4) / 8);
  for (let i = 0; i < count; i++) {
    const from = table.readUInt32LE(at + (count + 1) * 4 + i * 4) * PAGE;
    const page = main.subarray(from, from + PAGE);
    if (page.length < PAGE) continue;
    const runs = page[PAGE - 1];
    for (let r = 0; r < runs; r++) {
      const offset = page[(runs + 1) * 4 + r * 13] * 2;
      if (!offset) continue;
      const [start, size] = page[offset] ? [offset + 1, page[offset] * 2 - 1] : [offset + 2, page[offset + 1] * 2];
      if (size < 2) continue;
      out.set(page.readUInt32LE((r + 1) * 4), { ...style(page.readUInt16LE(start)), ...properties(page.subarray(start + 2, start + size)) });
    }
  }
  return out;
}

export interface Level {
  start: number;
  /** Kind of the numbers. */
  kind: number;
  /** Characters 0 to 8 stand for the number of that level. */
  text: string;
}

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const RUSSIAN = 'абвгдежзиклмнопрстуфхцчшщэюя';
const LATIN = 'abcdefghijklmnopqrstuvwxyz';

function counted(n: number, kind: number): string {
  const letters = (abc: string): string => abc[(n - 1) % abc.length].repeat(Math.ceil(n / abc.length));
  if (n < 1) return String(n);
  if (kind === 1 || kind === 2) {
    let out = '';
    for (const [value, sign] of ROMAN) for (; n >= value; n -= value) out += sign;
    return kind === 1 ? out.toUpperCase() : out;
  }
  if (kind === 3) return letters(LATIN).toUpperCase();
  if (kind === 4) return letters(LATIN);
  if (kind === 58) return letters(RUSSIAN);
  if (kind === 59) return letters(RUSSIAN).toUpperCase();
  return kind === 22 ? String(n).padStart(2, '0') : String(n);
}

function levelAt(table: Buffer, at: number): { level: Level; next: number } {
  const text = at + 28 + table[at + 24] + table[at + 25];
  const length = table.readUInt16LE(text);
  return { level: { start: table.readInt32LE(at), kind: table[at + 4], text: table.toString('utf16le', text + 2, text + 2 + length * 2) }, next: text + 2 + length * 2 };
}

/** Gives the number of each point of the lists in turn: "1.", "2.1.", "а)"; "" for bullets and plain paragraphs. */
export function listNumbers(main: Buffer, table: Buffer): (p: Properties | undefined) => string {
  const lists = new Map<number, Level[]>();
  const used: { id: number; starts: Map<number, number>; levels: Map<number, Level> }[] = [];
  try {
    if (!main.readUInt32LE(LISTS + 4)) return () => '';
    const from = main.readUInt32LE(LISTS);
    const count = table.readUInt16LE(from);
    let at = from + 2 + count * 28;
    for (let i = 0; i < count; i++) {
      const head = from + 2 + i * 28;
      const levels: Level[] = [];
      for (let n = table[head + 26] & 1 ? 1 : LEVELS; n > 0; n--) {
        const { level, next } = levelAt(table, at);
        levels.push(level);
        at = next;
      }
      lists.set(table.readInt32LE(head), levels);
    }
    const over = main.readUInt32LE(OVERRIDES);
    const uses = table.readUInt32LE(over);
    at = over + 4 + uses * 16;
    for (let i = 0; i < uses; i++) {
      const head = over + 4 + i * 16;
      const use = { id: table.readInt32LE(head), starts: new Map<number, number>(), levels: new Map<number, Level>() };
      used.push(use);
      at += 4;
      for (let n = table[head + 12]; n > 0; n--) {
        const flags = table.readUInt32LE(at + 4);
        if (flags & 16) use.starts.set(flags & 15, table.readInt32LE(at));
        at += 8;
        if (flags & 32) {
          const { level, next } = levelAt(table, at);
          use.levels.set(flags & 15, level);
          at = next;
        }
      }
    }
  } catch {
    // what was read before the damage is used
  }
  const next = counter();
  return (p) => {
    const use = p?.list ? used[p.list - 1] : undefined;
    const levels = use && lists.get(use.id);
    if (!p || !use || !levels) return '';
    return next({ ...use, key: p.list!, of: (i) => use.levels.get(i) ?? levels[i] }, Math.min(p.level ?? 0, levels.length - 1));
  };
}

/** One use of a list: several may go on counting in the same list. */
export interface ListUse {
  key: number;
  /** The list whose numbers it takes. */
  id: number;
  starts: Map<number, number>;
  of(level: number): Level | undefined;
}

/** Counts the points of lists in the order of the text. */
export function counter(): (use: ListUse, depth: number) => string {
  const counters = new Map<number, number[]>();
  const begun = new Set<string>();
  return (use, depth) => {
    const { of } = use;
    const level = of(depth);
    if (!level) return '';
    const numbers = counters.get(use.id) ?? [];
    counters.set(use.id, numbers);
    const again = `${use.key}/${depth}`;
    const start = use.starts.get(depth);
    if (start !== undefined && !begun.has(again)) numbers[depth] = start;
    else numbers[depth] = numbers[depth] === undefined ? level.start : numbers[depth] + 1;
    begun.add(again);
    numbers.length = depth + 1;
    if (level.kind === 23 || level.kind === 255) return '';
    return level.text.replace(/[\x00-\x08]/g, (c) => {
      const i = c.charCodeAt(0);
      return counted(numbers[i] ?? of(i)?.start ?? 1, of(i)?.kind ?? 0);
    });
  };
}
