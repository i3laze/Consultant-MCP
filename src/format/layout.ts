/**
 * Characters of a page put together into text by their places: lines, paragraphs, tables by their ruling lines, the
 * margin comments of a commented form as one line each.
 */
import { CELL } from './sheet.js';

/** A character, or the value of a form field, on the page: along its line, down the page, its end and its size. */
export interface Glyph {
  text: string;
  x: number;
  end: number;
  y: number;
  size: number;
}

/** A straight ruling line along the text (`at` is its height) or across it. */
export interface Ruler {
  along: boolean;
  at: number;
  from: number;
  to: number;
}

export interface Area {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** In sizes of the letter: a gap that parts words, and one that parts columns. */
const WORD_GAP = 0.18;
const COLUMN_GAP = 1.5;
/** The same between two figures: the thousands of a number stand closer. */
const FIGURE_GAP = 0.7;
/** Letters no further down than this stand on the same line. */
const SAME_LINE = 0.45;

interface Line {
  text: string;
  x: number;
  end: number;
  y: number;
  size: number;
}

/** Characters that draw frames: those across the text stand between the boxes, the others say nothing. */
const FRAME = /^[\u2500-\u257f]+$/;
const BAR = /^[\u2502\u2503\u2551]$/;

/** Figures raised above the line, "333⁴⁰" and marks of notes, stay at their word: "333^40". */
function lowered(glyphs: Glyph[]): Glyph[] {
  let base: Glyph | undefined;
  let last: Glyph | undefined;
  return glyphs.map((g) => {
    if (!g.text.trim()) return g;
    if (/^\d$/.test(g.text) && base && last) {
      const rise = (base.y - g.y) / base.size;
      if (g.size < base.size * 0.8 && rise > 0.15 && rise < 0.8 && Math.abs(g.x - last.end) < base.size * 0.35) {
        const text = last === base ? `^${g.text}` : g.text;
        last = g;
        return { ...g, text, y: base.y, size: base.size };
      }
    }
    base = last = g;
    return g;
  });
}

/** "│7│7│2│7│" as "7727": a box for every character. */
function withoutFrames(text: string): string {
  if (!/[\u2502\u2503\u2551]/.test(text)) return text;
  const out: string[] = [];
  let boxes = false;
  for (const part of text.split(/[\u2502\u2503\u2551]/)) {
    if (part.length === 1 && boxes) out[out.length - 1] += part;
    else out.push(part);
    boxes = part.length === 1;
  }
  return out
    .map((c) => c.replace(/^[\s|]+|[\s|]+$/g, ''))
    .filter(Boolean)
    .join(CELL);
}

/** Dashes in the empty boxes of a form say nothing: "АЛЬФА--------", "- - - - -". Two of them may be a value: "0--". */
function withoutDashes(text: string): string {
  if (!text.includes('--') && !text.includes('- -')) return text;
  if (text.length > 4 && /^[-\s|/]+$/.test(text)) return '';
  if (!/\p{L}/u.test(text)) text = text.replace(/(?<=\d{2})-{2,}(?=[\s|]|$)/g, '');
  return text
    .replace(/(?<![^\s-])-(?: -){3,}(?![^\s-])/g, '-')
    .replace(/(?<![^\s|])-{3,}(?=[\s|]|$)/g, '-')
    .replace(/(?<=[\p{L}\d"».)])-{3,}(?=[\s|]|$)/gu, '')
    .replace(/(?<![^\s|])(\d) - -(?=[\s|]|$)/g, '$1--');
}

/** "С х е м а" as "Схема", "7 7 2 7 0" as "77270". */
function unspaced(text: string): string {
  if (!/\p{L}/u.test(text)) text = text.replace(/(?<![\d.,] ?)\d(?: \d){2,}(?! ?[\d.,])/g, (m) => m.replace(/ /g, '')).replace(/(?<=\d)(?: -)+$/, '');
  return text
    .replace(/(,\d) (?=\d{1,3}(?: \d{3})+,\d(?!\d))/g, `$1${CELL}`)
    .replace(/(?<![\p{L}\d.,-] ?)\p{Lu}(?:(?: \p{Ll}){3,}|(?: \p{Lu}){3,}|(?: \p{Lu}){2})(?![\p{L}\d]| \p{L}(?!\p{L}))/gu, (m) => m.replace(/ /g, ''))
    .replace(/(?<![\p{L}\d.,-] ?)\d(?: \d){3,}(?![\d.,]|\p{L}| [\d-](?!\d))/gu, (m) => m.replace(/ /g, ''));
}

interface Gap {
  at: number;
  wide: number;
  column: boolean;
}

/** "год | год | год" */
const repeated = (text: string, at: number): boolean => /[^ ]*$/.exec(text.slice(0, at))![0] === /^[^ ]*/.exec(text.slice(at + CELL.length))![0];

/** Gaps of the same width between the words of a line stretched to its margins part no columns. */
function evenly(text: string, gaps: Gap[]): string {
  let out = text;
  for (let i = gaps.length - 1; i >= 0; i--) {
    const { at, wide, column } = gaps[i];
    if (!column) continue;
    const same = (g: Gap | undefined): boolean => g !== undefined && Math.abs(g.wide - wide) <= wide * 0.06;
    if (!same(gaps[i - 1]) && !same(gaps[i + 1])) continue;
    if (/[\p{L}\d,"»)]$/u.test(text.slice(0, at)) && !/\d$/.test(text.slice(0, at)) && /^[«"]?\p{Ll}/u.test(text.slice(at + CELL.length)) && !repeated(text, at)) out = `${out.slice(0, at)} ${out.slice(at + CELL.length)}`;
  }
  return out;
}

/** Share of the size of the letters by which a value may stand off the line of its label. */
const NEXT_TO = 0.7;
export function linesOf(glyphs: Glyph[]): Line[] {
  const sorted = lowered(glyphs).sort((a, b) => a.y - b.y);
  const rows: Glyph[][] = [];
  let y = -Infinity;
  for (const g of sorted) {
    const row = rows[rows.length - 1];
    if (row && g.y - y <= SAME_LINE * Math.max(g.size, row[0].size)) row.push(g);
    else {
      rows.push([g]);
      y = g.y;
    }
  }
  const out: Line[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let text = '';
    let last: Glyph | undefined;
    let first: Glyph | undefined;
    let blank = false;
    const gaps: Gap[] = [];
    for (const g of row) {
      if (!g.text.trim()) {
        blank = true;
        continue;
      }
      if ((FRAME.test(g.text) && !BAR.test(g.text))) continue;
      // Bold type may be made by drawing a letter twice.
      if (last && last.text === g.text && g.x - last.x < (g.end - g.x) * 0.3) continue;
      if (last) {
        const gap = (g.x - last.end) / Math.max(1e-6, Math.min(g.size, last.size));
        const column = gap > COLUMN_GAP || (gap > FIGURE_GAP && /[\d%]$/.test(last.text) && /^\d/.test(g.text));
        if (column || gap > WORD_GAP || (blank && gap > WORD_GAP / 3)) {
          gaps.push({ at: text.length, wide: gap, column });
          text += column ? CELL : ' ';
        }
      }
      blank = false;
      text += g.text;
      if (!last || g.end > last.end) last = g;
      first ??= g;
    }
    text = unspaced(withoutDashes(withoutFrames(evenly(text, gaps))));
    if (!first || !last || !text) continue;
    const line = { text, x: first.x, end: last.end, y: row[0].y, size: first.size };
    const above = out[out.length - 1];
    // A value printed a little higher or lower than its label.
    if (above && line.y - above.y <= NEXT_TO * Math.min(line.size, above.size) && (line.x > above.end + line.size || above.x > line.end + line.size)) {
      const [left, right] = line.x > above.x ? [above, line] : [line, above];
      out[out.length - 1] = { text: left.text + CELL + right.text, x: left.x, end: right.end, y: line.y, size: Math.max(line.size, above.size) };
    } else out.push(line);
  }
  return out;
}

const SENTENCE_GOES_ON = /[^.;:!?|]$/;
/** "информационно-телекоммуникационный": the hyphen at the end of the line is one of the word. */
const FIRST_HALF = /(?<!\p{L})(?:научно|медико|военно|физико|химико|технико|экономико|историко|лечебно|учебно|жилищно|инженерно|санитарно|административно|хозяйственно|производственно|организационно|материально|социально|культурно|информационно|финансово|контрольно|торгово|проектно|опытно|северо|юго)-$/iu;
const ORDINAL = /(?<!\p{L})(?:во|в|по)-$/iu;
const TWO_WORDS = /\p{L}{4,}(?:нно|ски|льно|рно|чно|тно|вно|ово|ско|мо)-$/u;

/** A line and the one that goes on, a word broken between them made whole. */
function joined(whole: string, next: string): string {
  if (!/\p{L}-$/u.test(whole) || !/^\p{Ll}/u.test(next)) return `${whole} ${next}`;
  if (/(?<!\p{L})\p{Lu}{2,}-$/u.test(whole) || (FIRST_HALF.test(whole) && !/(?<!\p{L})\p{Lu}-$/u.test(whole)) || (ORDINAL.test(whole) && /^(?:перв|втор|трет|четверт|пят|наш|прежн)/.test(next))) return whole + next;
  return TWO_WORDS.test(whole) && /^\p{Ll}{7,}/u.test(next) ? whole + next : whole.slice(0, -1) + next;
}

interface Text {
  text: string;
  y: number;
}

/** Lines of one paragraph as one. */
function paragraphsOf(lines: Line[]): Text[] {
  const plain = lines.filter((l) => !l.text.includes(CELL));
  const ends = plain.map((l) => l.end).sort((a, b) => a - b);
  const right = ends[Math.floor(ends.length * 0.9)] ?? 0;
  const left = Math.min(...plain.map((l) => l.x));
  const out: Text[] = [];
  let above: Line | undefined;
  for (const l of lines) {
    const near = above && l.y - above.y <= 2 * Math.max(l.size, above.size) && Math.abs(l.size - above.size) <= 0.15 * l.size;
    const full = above && above.end >= right - (right - left) * 0.12;
    // Figures in the boxes of a form: every line of them is a value of its own.
    const values = above && !/\p{L}/u.test(above.text) && !/\p{L}/u.test(l.text);
    const cells = above && (values || above.text.includes(CELL) || l.text.includes(CELL));
    // A line that begins further to the right opens a paragraph, one with a number a point.
    const opens = above && ((l.x > above.x + l.size && !/^\p{Ll}/u.test(l.text)) || /^(?:\d+(?:\.\d+)*[.)]|[-–—•])\s/.test(l.text));
    if (above && near && full && !cells && !opens && (SENTENCE_GOES_ON.test(above.text) || l.x < above.x - l.size || Math.abs(l.x - above.x) < l.size)) {
      const whole = out[out.length - 1];
      out[out.length - 1] = { text: joined(whole.text, l.text), y: l.y };
    } else out.push({ text: l.text, y: l.y });
    above = l;
  }
  return out;
}

/** Headings of the comments that stand in the margin of a commented form. */
const COMMENT = /^(?:(?:Юридический|Налоговый|Финансовый|Бухгалтерский) )?(?:Риск|Рекомендация|Примечание|Комментарий|Внимание)[.:!]?$/i;
/** So many comments in one column make a margin; one word may be a heading of the form. */
const FEW = 200;

const EDGES = [1.5, 4, 7, 10];
/** Share of the lines of a margin that a word of the form may run into. */
const MOST_CUT = 0.2;
/** Lines in which an upright line goes through a word: a heading in the middle of a page of text makes no margin. */
function wordsCut(glyphs: Glyph[], x: number, from: number): number {
  const left = glyphs.filter((g) => g.y >= from && g.x < x && g.end > x - g.size * WORD_GAP && g.text.trim());
  return new Set(left.filter((g) => glyphs.some((o) => o.x >= x && o.x - g.end < g.size * WORD_GAP && Math.abs(o.y - g.y) < 1 && o.text.trim())).map((g) => Math.round(g.y / 3))).size;
}

/** Comments in the margin, each as one line, and the characters of the form itself. */
function marginComments(glyphs: Glyph[]): { form: Glyph[]; comments: Text[] } {
  // A heading is looked for in every column of its own: the form stands on the same height.
  const starts = new Map<number, number>();
  for (const g of glyphs) if (/^[РПКВЮНФБ]/.test(g.text)) starts.set(Math.round(g.x), (starts.get(Math.round(g.x)) ?? 0) + 1);
  for (const x of [...starts.keys()].sort((a, b) => b - a)) {
    let edge = x - EDGES[0];
    let column = glyphs.filter((g) => g.x >= edge);
    if (column.length < 20 || column.length === glyphs.length) continue;
    let lines = linesOf(column);
    const headsOf = (list: Line[]): Line[] => list.filter((l) => Math.abs(l.x - x) < 2 && COMMENT.test(l.text));
    let heads = headsOf(lines);
    if (heads.length) {
      // The text of the comments may begin a little to the left of their heading.
      const cuts = EDGES.map((e) => wordsCut(glyphs, x - e, heads[0].y));
      const best = cuts.indexOf(Math.min(...cuts));
      if (best) {
        edge = x - EDGES[best];
        column = glyphs.filter((g) => g.x >= edge);
        lines = linesOf(column);
        heads = headsOf(lines);
      }
    }
    // The column holds comments only: all of its lines begin at its edge.
    if (!heads.length || lines.filter((l) => Math.abs(l.x - x) < 14).length < lines.length * 0.8) continue;
    const from = heads[0].y;
    if (wordsCut(glyphs, edge, from) > lines.filter((l) => l.y >= from).length * MOST_CUT) continue;
    const comments: Text[] = [];
    for (const l of lines) {
      if (l.y < from) continue;
      const last = comments[comments.length - 1];
      if (heads.includes(l) || !last) comments.push({ text: `${l.text.replace(/[.:!]$/, '')}:`, y: l.y });
      else last.text = joined(last.text, l.text.replaceAll(CELL, ' '));
    }
    const top = from - heads[0].size;
    // There may be another column of them to the left.
    const left = marginComments(glyphs.filter((g) => g.x < edge || g.y < top));
    return { form: left.form, comments: [...comments, ...left.comments].sort((a, b) => a.y - b.y) };
  }
  return { form: glyphs, comments: [] };
}

const NEAR = 1.6;
/** Rulers shorter than this belong to letters and marks, not to tables. */
const SHORT = 6;
const MOST_RULERS = 4000;
/** A cell with more lines is a frame around text, not a cell. */
const LONG_CELL = 40;
/** More columns than this have the boxes of single characters. */
const MOST_COLUMNS = 26;

/** Pieces of one ruling line as one. */
function merged(rulers: Ruler[]): Ruler[] {
  const out: Ruler[] = [];
  for (const r of [...rulers].sort((a, b) => a.at - b.at || a.from - b.from)) {
    let same: Ruler | undefined;
    for (let i = out.length - 1; i >= 0 && r.at - out[i].at <= NEAR && !same; i--) if (r.from <= out[i].to + NEAR * 2 && r.to >= out[i].from - NEAR * 2) same = out[i];
    if (same) [same.from, same.to] = [Math.min(same.from, r.from), Math.max(same.to, r.to)];
    else out.push({ ...r });
  }
  return out.filter((r) => r.to - r.from >= SHORT);
}

interface Cell {
  left: number;
  right: number;
  top: number;
  bottom: number;
  glyphs: Glyph[];
}

interface Row extends Text {
  bottom: number;
  left: number;
  right: number;
}

/** A label beside a box belongs to what is in the box: "Форма по ОКУД" before "0330201". */
function withLabels(rows: Row[], lines: Line[]): Line[] {
  const taken = new Set<Line>();
  for (const row of rows) {
    const beside = lines.filter((l) => l.y > row.y && l.y <= row.bottom + 1 && (l.end <= row.left + NEAR || l.x >= row.right - NEAR));
    if (beside.length !== 1 || taken.has(beside[0]) || !/[\p{L}\d]/u.test(beside[0].text)) continue;
    taken.add(beside[0]);
    row.text = beside[0].x < row.left ? beside[0].text + CELL + row.text.replace(/^(?:\s*\|\s*)+/, '') : row.text + CELL + beside[0].text;
  }
  return lines.filter((l) => !taken.has(l));
}

/** Rows of the tables whose cells are ruled on all sides, and the characters outside of them. */
function tablesOf(glyphs: Glyph[], rulers: Ruler[]): { rest: Glyph[]; rows: Row[] } {
  const none = { rest: glyphs, rows: [] };
  if (rulers.length < 6 || rulers.length > MOST_RULERS) return none;
  const along = merged(rulers.filter((r) => r.along));
  const across = merged(rulers.filter((r) => !r.along));
  if (along.length < 3 || across.length < 3) return none;
  const cells = new Map<string, Cell>();
  const rest: Glyph[] = [];
  const edge = (list: Ruler[], at: number, over: number): [number, number] => {
    let [below, above] = [-Infinity, Infinity];
    for (const r of list) {
      if (over < r.from - NEAR || over > r.to + NEAR) continue;
      if (r.at <= at) below = Math.max(below, r.at);
      else above = Math.min(above, r.at);
    }
    return [below, above];
  };
  let known: Cell | undefined;
  let last: Glyph | undefined;
  for (const g of glyphs) {
    if (!g.text.trim()) continue;
    const [x, y] = [(g.x + g.end) / 2, g.y - g.size * 0.3];
    // An arrow that ends in the middle of a word does not part it.
    const inWord = known && last && last.y === g.y && Math.abs(g.x - last.end) < g.size * 0.1 && /\p{L}/u.test(last.text) && /\p{L}/u.test(g.text);
    last = g;
    if (inWord) {
      known!.glyphs.push(g);
      continue;
    }
    if (!known || x < known.left || x > known.right || y < known.top || y > known.bottom) {
      const [left, right] = edge(across, x, y);
      const [top, bottom] = edge(along, y, x);
      if (![left, right, top, bottom].every(Number.isFinite)) {
        rest.push(g);
        known = undefined;
        continue;
      }
      const key = [left, right, top, bottom].map((n) => Math.round(n)).join();
      known = cells.get(key);
      if (!known) cells.set(key, (known = { left, right, top, bottom, glyphs: [] }));
    }
    known.glyphs.push(g);
  }
  const rows: Row[] = [];
  const list = [...cells.values()].sort((a, b) => a.top - b.top || a.left - b.left);
  for (let i = 0; i < list.length; ) {
    const table: Cell[] = [];
    for (let bottom = list[i].bottom; i < list.length && list[i].top <= bottom + NEAR * 2; i++) {
      table.push(list[i]);
      bottom = Math.max(bottom, list[i].bottom);
    }
    const lines = new Map(table.map((c) => [c, linesOf(c.glyphs)]));
    const heights: Cell[][] = [];
    for (const c of table) {
      const row = heights[heights.length - 1];
      // A row of the numbers of the columns may be this low.
      if (row && c.top - row[0].top <= NEAR * 2 && !row.some((o) => Math.abs(o.left - c.left) < NEAR && c.top > o.bottom - 0.5)) row.push(c);
      else heights.push([c]);
    }
    const columns: number[] = [];
    for (const x of table.map((c) => c.left).sort((a, b) => a - b)) if (!columns.length || x - columns[columns.length - 1] > NEAR * 2) columns.push(x);
    if (!heights.some((r) => r.length > 1) || columns.length > MOST_COLUMNS || heights.some((r) => r.some((c) => lines.get(c)!.length > LONG_CELL) && r.filter((c) => lines.get(c)!.length >= LONG_CELL / 5).length < 2)) {
      rest.push(...table.flatMap((c) => c.glyphs));
      continue;
    }
    const place = (x: number): number => columns.findLastIndex((c) => c <= x + NEAR * 2);
    for (const row of heights) {
      row.sort((a, b) => a.left - b.left);
      const days = calendarRows(row, lines, rest);
      if (days.length) {
        rows.push(...days);
        continue;
      }
      const texts: string[] = [];
      for (const c of row) {
        const at = place(c.left);
        while (texts.length < at) texts.push('');
        const text = lines.get(c)!.map((l) => l.text.replaceAll(CELL, ' ')).reduce((a, b) => (a ? joined(a, b) : b), '');
        if (texts.length > at) texts[at] += ` ${text}`;
        else texts.push(text);
      }
      // Empty rows of a form: one of them tells enough.
      const text = texts.join(CELL);
      if (!/[\p{L}\d]/u.test(text) && !/[\p{L}\d]/u.test(rows[rows.length - 1]?.text ?? '-')) continue;
      rows.push({ text, y: row[0].top, bottom: Math.min(...row.map((c) => c.bottom)), left: row[0].left, right: row[row.length - 1].right });
    }
  }
  return { rest, rows };
}

const FEWEST_DAYS = 4;
/**
 * A calendar: the days of a month stand in one cell, the names of the days and the last month outside of the ruled ones.
 * One row for each line, a month to a cell; the characters used are taken out of `rest`.
 */
function calendarRows(row: Cell[], lines: Map<Cell, Line[]>, rest: Glyph[]): Row[] {
  if (row.length < 2 || row.some((c) => lines.get(c)!.length < FEWEST_DAYS || lines.get(c)!.some((l) => /\p{L}/u.test(l.text)))) return [];
  const [left, right] = [row[0].left, row[row.length - 1].right];
  const beside = (g: Glyph): boolean => g.y > row[0].top && g.y < row[0].bottom + g.size / 2 && (g.end <= left + NEAR || g.x >= right - NEAR);
  const names = linesOf(rest.filter((g) => beside(g) && g.x < left));
  if (names.length < FEWEST_DAYS || names.some((l) => !/^\p{L}+$/u.test(l.text))) return [];
  const last = linesOf(rest.filter((g) => beside(g) && g.x >= left));
  const at = (list: Line[], y: number): string => list.filter((l) => Math.abs(l.y - y) < l.size * 0.8).map((l) => l.text.replaceAll(CELL, ' ')).join(' ');
  for (let i = rest.length - 1; i >= 0; i--) if (beside(rest[i])) rest.splice(i, 1);
  return names.map((l) => ({ text: [l.text, ...row.map((c) => at(lines.get(c)!, l.y)), ...(last.length ? [at(last, l.y)] : [])].join(CELL), y: l.y, bottom: l.y, left, right }));
}

/** Two pages of a book on one sheet: nothing stands in the middle. */
function pagesOfSheet(glyphs: Glyph[], rulers: Ruler[], area: Area): Glyph[][] {
  const width = area.right - area.left;
  if (width < (area.bottom - area.top) * 1.2 || glyphs.length < FEW) return [glyphs];
  const middle = (area.left + area.right) / 2;
  const gap = width * 0.015;
  if (glyphs.some((g) => g.end > middle - gap && g.x < middle + gap && g.text.trim()) || rulers.some((r) => r.along && r.from < middle - gap && r.to > middle + gap)) return [glyphs];
  const halves = [glyphs.filter((g) => g.x < middle), glyphs.filter((g) => g.x >= middle)];
  return halves.every((h) => linesOf(h).filter((l) => l.text.length > 20).length >= 10) ? halves : [glyphs];
}

/** Text of one page in the order of reading. */
export function pageText(glyphs: Glyph[], rulers: Ruler[], area?: Area): string[] {
  const seen = area ? glyphs.filter((g) => g.end > area.left - 1 && g.x < area.right + 1 && g.y > area.top - 1 && g.y < area.bottom + g.size) : glyphs;
  const out: string[] = [];
  for (const sheet of area ? pagesOfSheet(seen, rulers, area) : [seen]) {
    const { form, comments } = marginComments(sheet);
    const { rest, rows } = tablesOf(form, rulers);
    const lines = withLabels(rows, linesOf(rest));
    const texts: Text[] = [];
    // Paragraphs are not joined over a row of a table.
    let from = 0;
    for (const row of [...rows, { text: '', y: Infinity }]) {
      let to = from;
      while (to < lines.length && lines[to].y <= row.y + 1) to++;
      if (to > from) texts.push(...paragraphsOf(lines.slice(from, to)));
      from = to;
      if (row.text) texts.push(row);
    }
    let next = 0;
    for (const t of texts) {
      while (next < comments.length && comments[next].y <= t.y - 1) out.push(comments[next++].text);
      out.push(t.text);
    }
    out.push(...comments.slice(next).map((c) => c.text));
  }
  return out;
}
