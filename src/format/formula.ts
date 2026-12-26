/**
 * Formulas kept as pictures: Windows metafiles drawn by MathType, which leaves in a comment of the metafile the
 * formula itself in its own format (MTEF, version 5; version 3 of the older Equation Editor). It is written here in one
 * line: "∑_{k=1}^{m} ДП_k/((1+e_i)(1+i)^{q_k}) = 0".
 */

const ESCAPE = 0x0626;
const TEXT_OUT = 0x0a32;
const CREATE_FONT = 0x02fb;
const SELECT_OBJECT = 0x012d;
const DELETE_OBJECT = 0x01f0;
const SIGNATURE = 'AppsMFCC';
/** The same of older versions: the whole formula in one comment, after its length. */
const OLD_SIGNATURE = 'MathTypeUU';
/** Records that make an object of the table objects are selected from. */
const MAKES_OBJECT = new Set([0x02fa, 0x02fc, CREATE_FONT, 0x00f7, 0x0142, 0x01f9, 0x06ff]);

const cp1251 = new TextDecoder('windows-1251');

function* metafile(picture: Buffer): Generator<{ code: number; body: Buffer }> {
  // A placeable header of 22 bytes may stand before the usual one.
  let p = (picture.length > 22 && picture.readUInt32LE(0) === 0x9ac6cdd7 ? 22 : 0) + 18;
  while (p + 6 <= picture.length) {
    const size = picture.readUInt32LE(p) * 2;
    const code = picture.readUInt16LE(p + 4);
    if (size < 6 || p + size > picture.length || code === 0) return;
    yield { code, body: picture.subarray(p + 6, p + size) };
    p += size;
  }
}

/** The formula in the format of MathType, put together from the comments it takes. */
function mtefOf(picture: Buffer): Buffer | undefined {
  const parts: Buffer[] = [];
  let left = 0;
  for (const { code, body } of metafile(picture)) {
    if (code === ESCAPE && body.length > 21 && body.toString('latin1', 4, 14) === OLD_SIGNATURE) return body.subarray(16, 16 + body.readUInt16LE(14));
    if (code !== ESCAPE || body.length < 24 || body.toString('latin1', 4, 12) !== SIGNATURE) continue;
    // signature, u16 version, u32 length of all parts, u32 length of this one, name of the maker ended by 0.
    const [total, here] = [body.readUInt32LE(14), body.readUInt32LE(18)];
    const from = body.indexOf(0, 22) + 1;
    if (!parts.length) left = total;
    parts.push(body.subarray(from, from + here));
    left -= here;
    if (left <= 0) break;
  }
  return parts.length ? Buffer.concat(parts) : undefined;
}

type Node =
  | { kind: 'text'; text: string }
  | { kind: 'line'; items: Node[]; none?: boolean }
  | { kind: 'template'; selector: number; variation: number; parts: Node[] }
  | { kind: 'pile'; rows: Node[] }
  | { kind: 'matrix'; columns: number; cells: Node[] };

class Unread extends Error {}

/** Marks over a letter, by their codes. */
const OVER: Record<number, string> = { 2: '\u0307', 3: '\u0308', 4: '\u20db', 5: "'", 6: "''", 7: "'''", 8: '\u0303', 9: '\u0302', 11: '\u20d7', 16: '\u0338', 17: '\u0304' };
/** Letters of the font Symbol where the code of the letter itself is missing or private. */
const SYMBOL: Record<number, string> = {
  0x2a: '*', 0x2b: '+', 0x2d: '-', 0x3d: '=', 0xa3: '≤', 0xb3: '≥', 0xb1: '±', 0xb4: '×', 0xd7: '·', 0xb7: '·', 0xb8: '÷', 0xb9: '≠', 0xbb: '≈', 0xa5: '∞', 0xb6: '∂', 0xd1: '∇', 0xce: '∈', 0xe5: '∑', 0xd5: '∏', 0xf2: '∫', 0xd6: '√', 0xae: '→', 0xb0: '°', 0xa2: '′', 0xb2: '″', 0xbc: '…',
  0x61: 'α', 0x62: 'β', 0x63: 'χ', 0x64: 'δ', 0x65: 'ε', 0x66: 'φ', 0x67: 'γ', 0x68: 'η', 0x69: 'ι', 0x6a: 'ϕ', 0x6b: 'κ', 0x6c: 'λ', 0x6d: 'μ', 0x6e: 'ν', 0x6f: 'ο', 0x70: 'π', 0x71: 'θ', 0x72: 'ρ', 0x73: 'σ', 0x74: 'τ', 0x75: 'υ', 0x76: 'ϖ', 0x77: 'ω', 0x78: 'ξ', 0x79: 'ψ', 0x7a: 'ζ',
  0x41: 'Α', 0x42: 'Β', 0x43: 'Χ', 0x44: 'Δ', 0x45: 'Ε', 0x46: 'Φ', 0x47: 'Γ', 0x48: 'Η', 0x49: 'Ι', 0x4c: 'Λ', 0x4d: 'Μ', 0x4e: 'Ν', 0x50: 'Π', 0x51: 'Θ', 0x52: 'Ρ', 0x53: 'Σ', 0x54: 'Τ', 0x57: 'Ω', 0x58: 'Ξ', 0x59: 'Ψ', 0x5a: 'Ζ',
};
/** Typefaces of the fixed styles that are the font Symbol, and the one of the spaces. */
const SYMBOL_STYLES = new Set([4, 5, 6]);
const SPACES = 24;

/** Reads the records of MTEF one after another. */
class Reader {
  private at = 0;
  private readonly version: number;

  constructor(private readonly data: Buffer) {
    this.version = data[0];
    if (this.version === 5) {
      this.at = 5;
      this.name(); // the application
      this.at++; // whether the formula stands in a line of text
    } else if (this.version === 3) this.at = 5;
    else throw new Unread(`version ${this.version}`);
  }

  private byte(): number {
    if (this.at >= this.data.length) throw new Unread('the end');
    return this.data[this.at++];
  }

  private word(): number {
    const low = this.byte();
    return low | (this.byte() << 8);
  }

  /** A number of one byte, or of three that begin with 255. */
  private count(): number {
    const n = this.byte();
    return n === 255 ? this.word() : n;
  }

  private name(): void {
    while (this.byte()) /* up to the zero */;
  }

  /** The shift of an object from its place. */
  private nudge(options: number): void {
    if (!(options & 8)) return;
    const [x, y] = [this.byte(), this.byte()];
    if (x === 128 && y === 128) this.at += 4;
  }

  /** Sizes and spaces of the settings: figures of half a byte, each number ended by 15. */
  private numbers(): void {
    let left = this.byte();
    let half: number | undefined;
    while (left) {
      let nibble: number;
      if (half === undefined) {
        const b = this.byte();
        nibble = b >> 4;
        half = b & 15;
      } else {
        nibble = half;
        half = undefined;
      }
      if (nibble === 15) left--;
    }
  }

  private ruler(): void {
    this.at += this.byte() * 3;
  }

  /** Records up to the end of the list they stand in. */
  list(): Node[] {
    const out: Node[] = [];
    for (;;) {
      if (this.at >= this.data.length) return out;
      const node = this.next();
      if (node === null) return out;
      if (node) out.push(node);
    }
  }

  /** null = the end of a list, undefined = a record that says nothing of the text. */
  private next(): Node | null | undefined {
    const first = this.byte();
    const old = this.version === 3;
    const tag = old ? first & 15 : first;
    if (tag === 0) return null;
    const options = old ? first >> 4 : tag <= 6 ? this.byte() : 0;
    if (tag <= 6) this.nudge(options);
    switch (tag) {
      case 1: {
        if (options & 4) this.word();
        if (options & 2) this.skipRuler();
        return options & 1 ? { kind: 'line', items: [], none: true } : { kind: 'line', items: this.list() };
      }
      case 2:
        return this.letter(options);
      case 3: {
        const selector = this.byte();
        let variation = this.byte();
        if (!old && variation & 128) variation = (variation & 127) | (this.byte() << 7);
        this.byte();
        return { kind: 'template', selector: old ? (OLD_TEMPLATES[selector] ?? -1) : selector, variation, parts: this.list() };
      }
      case 4: {
        this.at += 2;
        if (options & 2) this.skipRuler();
        return { kind: 'pile', rows: this.list() };
      }
      case 5: {
        this.at += 3;
        const [rows, columns] = [this.byte(), this.byte()];
        // Two bits for every line between the rows and the columns.
        this.at += Math.ceil((rows + 1) / 4) + Math.ceil((columns + 1) / 4);
        return { kind: 'matrix', columns, cells: this.list() };
      }
      case 6:
        this.byte();
        return undefined;
      case 7:
        this.ruler();
        return undefined;
      case 8:
        if (old) {
          // A font: its typeface, style and name.
          this.at += 2;
          this.name();
        } else {
          this.count();
          this.byte();
        }
        return undefined;
      case 9: {
        const size = this.byte();
        if (size === 101) this.word();
        else if (size === 100) this.at += 3;
        else this.byte();
        return undefined;
      }
      case 10:
      case 11:
      case 12:
      case 13:
      case 14:
        return undefined;
      case 15:
        this.count();
        return undefined;
      case 16: {
        const kind = this.byte();
        this.at += kind & 1 ? 8 : 6;
        if (kind & 4) this.name();
        return undefined;
      }
      case 17:
        this.count();
        this.name();
        return undefined;
      case 18: {
        this.byte();
        this.numbers();
        this.numbers();
        for (let n = this.byte(); n > 0; n--) if (this.byte()) this.byte();
        return undefined;
      }
      case 19:
        this.name();
        return undefined;
      default:
        if (tag < 100) throw new Unread(`record ${tag}`);
        this.at += this.count();
        return undefined;
    }
  }

  private skipRuler(): void {
    if (this.byte() !== 7) throw new Unread('a ruler');
    this.ruler();
  }

  private letter(options: number): Node | undefined {
    const typeface = this.byte() - 128;
    const old = this.version === 3;
    let code = 0;
    let place: number | undefined;
    if (old) code = this.word();
    else {
      if (!(options & 32)) code = this.word();
      if (options & 4) place = this.byte();
      if (options & 16) place = this.word();
    }
    let marks = '';
    if (options & (old ? 2 : 1)) {
      for (let tag = this.byte(); tag; tag = this.byte()) {
        if ((old ? tag & 15 : tag) !== 6) throw new Unread('a mark over a letter');
        const more = old ? tag >> 4 : this.byte();
        this.nudge(more);
        marks += OVER[this.byte()] ?? '';
      }
    }
    return { kind: 'text', text: letterOf(code, place, typeface) + marks };
  }
}

/** Templates of version 3 by the numbers of version 5. */
const OLD_TEMPLATES: Record<number, number> = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 3, 9: 3, 10: 3, 11: 9, 12: 9, 13: 10, 14: 11, 15: 27, 16: 12, 17: 13, 18: 14, 19: 14, 20: 14, 21: 15, 22: 15, 23: 15, 24: 24, 25: 24, 29: 16, 30: 16, 31: 17, 32: 17, 33: 18, 34: 18, 35: 19, 36: 19, 37: 20, 38: 20, 39: 23 };

function letterOf(code: number, place: number | undefined, typeface: number): string {
  if (typeface === SPACES || (code >= 0xef00 && code < 0xf000)) return code === 0xef02 || code === 0xef04 || code === 0xef05 ? ' ' : '';
  // A Cyrillic letter typed in a Western font has the code of a letter with an accent.
  if (code >= 0xc0 && code <= 0xff && code !== 0xd7 && code !== 0xf7) return SYMBOL_STYLES.has(typeface) ? (SYMBOL[code] ?? '') || missing(code) : cp1251.decode(Uint8Array.of(code));
  if (code >= 0xf000 && code <= 0xf0ff) return SYMBOL[code & 255] ?? missing(code);
  if (!code) return place === undefined ? '' : SYMBOL_STYLES.has(typeface) ? (SYMBOL[place] ?? missing(place)) : cp1251.decode(Uint8Array.of(place & 255));
  if (code < 32 || (code >= 0xe000 && code < 0xf900)) return missing(code);
  if (code === 0x2212 || code === 0x2013) return '-';
  if (code === 0x22c5) return '·';
  return String.fromCharCode(code);
}

function missing(code: number): never {
  throw new Unread(`letter ${code.toString(16)}`);
}

const FENCES: Record<number, [string, string]> = { 0: ['⟨', '⟩'], 1: ['(', ')'], 2: ['{', '}'], 3: ['[', ']'], 4: ['|', '|'], 5: ['‖', '‖'], 6: ['⌊', '⌋'], 7: ['⌈', '⌉'], 8: ['[', ']'], 9: ['[', ']'] };
const BIG: Record<number, string> = { 15: '∫', 16: '∑', 17: '∏', 18: '∐', 19: '∪', 20: '∩', 21: '∫', 22: '∑' };
const [ROOT, FRACTION, UNDER_BAR, OVER_BAR, ARROW, LIMIT, SUB, SUP, SUB_SUP] = [10, 11, 12, 13, 14, 23, 27, 28, 29];
const OVER_LINE: Record<number, string> = { [UNDER_BAR]: '\u0332', [OVER_BAR]: '\u0304', 31: '\u20d7', 32: '\u0303', 33: '\u0302', 34: '\u0311' };
const BRACES_OVER = new Set([24, 25]);

const isText = (n: Node | undefined): n is Extract<Node, { kind: 'text' }> => n?.kind === 'text';
/** One letter, number or word needs no brackets. */
const isSimple = (s: string): boolean => /^(?:\d[\d.,]*|[\p{L}\p{M}']+(?:[_^](?:\{[^{}]*\}|[\p{L}\d]))*)$/u.test(s);
const inBrackets = (s: string): string => (isSimple(s) || /^\([^()]*\)$/.test(s) ? s : `(${s})`);
const script = (sign: string, s: string): string => (!s ? '' : /^[\p{L}\d]$/u.test(s) ? `${sign}${s}` : `${sign}{${s}}`);

function written(nodes: readonly Node[]): string {
  let out = '';
  for (const n of nodes) {
    const part = one(n);
    // "a/b" goes on with a letter: "a/b × c" would read as a/(b c) without a sign between.
    if (/[\p{L}\d)}]$/u.test(out) && n.kind === 'template' && n.selector === FRACTION) out += '·';
    // "e_k i", not "e_ki".
    else if (/^[\p{L}\d]/u.test(part)) out = out.replace(/([_^])([\p{L}\d])$/u, '$1{$2}');
    out += part;
  }
  return out;
}

function one(n: Node): string {
  if (n.kind === 'text') return n.text;
  if (n.kind === 'line') return written(n.items);
  if (n.kind === 'pile') return n.rows.map(one).filter((r) => r.trim()).join('; ');
  if (n.kind === 'matrix') {
    const cells = n.cells.map(one);
    const rows: string[] = [];
    for (let i = 0; i < cells.length; i += Math.max(1, n.columns)) rows.push(cells.slice(i, i + n.columns).join(', '));
    return `[${rows.join('; ')}]`;
  }
  const slots = n.parts.filter((p) => p.kind !== 'text').map(one);
  const signs = n.parts.filter(isText).map((p) => p.text);
  const [a = '', b = '', c = ''] = slots;
  if (FENCES[n.selector]) {
    const [left, right] = FENCES[n.selector];
    // Which of the two sides there are: bit 0 and bit 1.
    const sides = n.selector === 9 ? 3 : n.variation & 3 || 3;
    const own = signs.length === 2 ? signs : [sides & 1 ? signs[0] ?? left : '', sides & 2 ? signs.at(-1) ?? right : ''];
    return `${own[0]}${a}${own[1]}`;
  }
  if (n.selector === ROOT) return b ? `√[${b}](${a})` : `√(${a})`;
  if (n.selector === FRACTION) return `${inBrackets(a)}/${inBrackets(b)}`;
  if (n.selector === SUB) return script('_', a || b);
  if (n.selector === SUP) return script('^', b || a);
  if (n.selector === SUB_SUP) return `${script('_', a)}${script('^', b)}`;
  if (BIG[n.selector]) return `${signs[0] ?? BIG[n.selector]}${script('_', b)}${script('^', c)} ${a}`;
  if (n.selector === LIMIT) return `${a}${script('_', b)}${script('^', c)}`;
  if (OVER_LINE[n.selector]) return a.length === 1 ? `${a}${OVER_LINE[n.selector]}` : n.selector === OVER_BAR ? `overline(${a})` : a;
  if (BRACES_OVER.has(n.selector)) return b ? `${a} {${b}}` : a;
  if (n.selector === ARROW) return `${signs[0] ?? '→'}${a || b ? ` (${[a, b].filter(Boolean).join('; ')})` : ''}`;
  if (n.selector === 36 || n.selector === 37) return a;
  throw new Unread(`template ${n.selector}`);
}

const letters = (s: string): string[] => [...s.normalize('NFD')].filter((c) => /[\p{L}\d]/u.test(c));

/** The letters and figures the metafile draws, the font Symbol left out; undefined when it draws no text. */
export function drawnLetters(picture: Buffer): string[] {
  const objects: (boolean | undefined)[] = [];
  let symbol = false;
  let out = '';
  for (const { code, body } of metafile(picture)) {
    if (MAKES_OBJECT.has(code)) {
      const free = objects.findIndex((o) => o === undefined);
      objects[free < 0 ? objects.length : free] = code === CREATE_FONT && (body[13] === 2 || /^(?:symbol|mt extra|euclid|wingdings)/i.test(body.toString('latin1', 18)));
    } else if (code === SELECT_OBJECT) symbol = objects[body.readUInt16LE(0)] ?? false;
    else if (code === DELETE_OBJECT) objects[body.readUInt16LE(0)] = undefined;
    else if (code === TEXT_OUT && !symbol) out += cp1251.decode(body.subarray(8, 8 + body.readInt16LE(4)));
  }
  return letters(out);
}

/** The formula of the picture in one line, or nothing when it is no formula of MathType or not wholly read. */
export function formulaOf(picture: Buffer, tell = false): string | undefined {
  try {
    const data = mtefOf(picture);
    if (!data) return undefined;
    const text = written(new Reader(data).list()).replace(/\s+/g, ' ').replace(/ ([,;.)])/g, '$1').trim();
    return text || undefined;
  } catch (e) {
    if (!tell && (e instanceof Unread || e instanceof RangeError)) return undefined;
    throw e;
  }
}
