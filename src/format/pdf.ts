/**
 * Text of a PDF: the characters its pages draw, put together into lines by their places. Lines that go on are joined
 * into paragraphs, columns stand apart as cells. A scan has text only when a recognised layer lies under the picture.
 * Files with encryption are not read.
 */
import * as zlib from 'node:zlib';
import { type Area, type Glyph, linesOf, pageText, type Ruler } from './layout.js';

/** A name is a string "/Name"; the text of a string object is kept in a class of its own. */
class Str {
  constructor(readonly bytes: string) {}
}
class Ref {
  constructor(readonly num: number) {}
}
class Op {
  constructor(readonly name: string) {}
}
type Dict = { [key: string]: Value };
interface Stream {
  dict: Dict;
  from: number;
}
type Value = null | boolean | number | string | Str | Ref | Op | Value[] | Dict | undefined;

const MAX_STREAM = 128 * 1024 * 1024;
/** Drawings may hold millions of characters; what was read by then is given. */
const TIME_LIMIT = 20_000;
const MAX_DEPTH = 6;

const WHITE = /[\x00\t\n\f\r ]/;
const DELIMITER = /[\x00\t\n\f\r ()<>[\]{}/%]/;
const ESCAPED: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };

/** Reads the objects of the syntax one after another. */
class Lexer {
  constructor(
    readonly s: string,
    public at = 0,
  ) {}

  private blank(): void {
    for (; this.at < this.s.length; this.at++) {
      const c = this.s[this.at];
      if (c === '%') while (this.at < this.s.length && !/[\r\n]/.test(this.s[this.at])) this.at++;
      else if (!WHITE.test(c)) return;
    }
  }

  /** The next object, an operator as Op, undefined at the end; `refs` = "5 0 R" is a reference. */
  next(refs = true): Value {
    this.blank();
    const { s } = this;
    if (this.at >= s.length) return undefined;
    const c = s[this.at];
    if (c === '/') {
      const from = ++this.at;
      while (this.at < s.length && !DELIMITER.test(s[this.at])) this.at++;
      return `/${s.slice(from, this.at).replace(/#([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))}`;
    }
    if (c === '(') return this.literal();
    if (c === '<' && s[this.at + 1] !== '<') {
      const end = s.indexOf('>', this.at);
      const hex = s.slice(this.at + 1, end < 0 ? s.length : end).replace(/[^0-9a-f]/gi, '');
      this.at = end < 0 ? s.length : end + 1;
      return new Str(Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex').toString('latin1'));
    }
    if (c === '<') {
      this.at += 2;
      const out: Dict = {};
      for (;;) {
        this.blank();
        if (this.at >= s.length) return out;
        if (s.startsWith('>>', this.at)) {
          this.at += 2;
          return out;
        }
        const key = this.next(refs);
        if (typeof key !== 'string') {
          if (key === undefined) return out;
          continue;
        }
        this.blank();
        if (s.startsWith('>>', this.at)) continue;
        out[key.slice(1)] = this.next(refs);
      }
    }
    if (c === '[') {
      this.at++;
      const out: Value[] = [];
      for (;;) {
        this.blank();
        if (this.at >= s.length) return out;
        if (s[this.at] === ']') {
          this.at++;
          return out;
        }
        out.push(this.next(refs));
      }
    }
    if (/[)\]>{}]/.test(c)) {
      this.at++;
      return new Op(c);
    }
    const from = this.at;
    while (this.at < s.length && !DELIMITER.test(s[this.at])) this.at++;
    const word = s.slice(from, this.at);
    if (/^[+-]*\d*\.?\d*(?:-\d*)?$/.test(word) && /\d/.test(word)) {
      if (refs && /^\d+$/.test(word)) {
        const ref = /^\s+\d+\s+R(?![\w])/.exec(s.slice(this.at, this.at + 20));
        if (ref) {
          this.at += ref[0].length;
          return new Ref(Number(word));
        }
      }
      return Number.parseFloat(word.replace(/^[+-]*(?=-)/, '')) || 0;
    }
    return word === 'true' ? true : word === 'false' ? false : word === 'null' ? null : new Op(word);
  }

  private literal(): Str {
    const { s } = this;
    let out = '';
    let depth = 1;
    for (this.at++; this.at < s.length; this.at++) {
      const c = s[this.at];
      if (c === '\\') {
        const octal = /^[0-7]{1,3}/.exec(s.slice(this.at + 1, this.at + 4))?.[0];
        if (octal) {
          out += String.fromCharCode(parseInt(octal, 8) & 255);
          this.at += octal.length;
          continue;
        }
        const next = s[++this.at];
        if (next === '\r' && s[this.at + 1] === '\n') this.at++;
        else if (next !== '\r' && next !== '\n') out += ESCAPED[next] ?? next ?? '';
        continue;
      }
      if (c === '(') depth++;
      if (c === ')' && --depth === 0) {
        this.at++;
        break;
      }
      out += c;
    }
    return new Str(out);
  }
}

const isDict = (v: Value): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Str) && !(v instanceof Ref) && !(v instanceof Op);

function ascii85(data: Buffer): Buffer {
  const out: number[] = [];
  let group: number[] = [];
  const push = (): void => {
    const n = group.length;
    if (n < 2) return;
    while (group.length < 5) group.push(84);
    const value = group.reduce((x, d) => x * 85 + d, 0);
    for (let i = 0; i < n - 1; i++) out.push(Math.floor(value / 256 ** (3 - i)) & 255);
    group = [];
  };
  for (const c of data) {
    if (c === 0x7e) break;
    if (c === 0x7a && !group.length) out.push(0, 0, 0, 0);
    else if (c >= 33 && c <= 117 && group.push(c - 33) === 5) push();
  }
  push();
  return Buffer.from(out);
}

/** Undoes the PNG prediction of the rows. */
function unpredicted(data: Buffer, columns: number): Buffer {
  const rows = Math.floor(data.length / (columns + 1));
  const out = Buffer.alloc(rows * columns);
  for (let r = 0; r < rows; r++) {
    const kind = data[r * (columns + 1)];
    for (let i = 0; i < columns; i++) {
      const left = i ? out[r * columns + i - 1] : 0;
      const up = r ? out[(r - 1) * columns + i] : 0;
      const corner = i && r ? out[(r - 1) * columns + i - 1] : 0;
      const p = left + up - corner;
      const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
      const guess = kind === 1 ? left : kind === 2 ? up : kind === 3 ? (left + up) >> 1 : kind === 4 ? (a <= b && a <= c ? left : b <= c ? up : corner) : 0;
      out[r * columns + i] = data[r * (columns + 1) + 1 + i] + guess;
    }
  }
  return out;
}

/** The objects of the file, found by their headings: the tables of places are often damaged and are not needed. */
class Objects {
  private readonly places = new Map<number, number>();
  private readonly packed = new Map<number, { s: string; at: number }>();
  private readonly known = new Map<number, Value | Stream>();
  readonly s: string;

  constructor(private readonly data: Buffer) {
    this.s = data.toString('latin1');
    const starts: number[] = [];
    for (const m of this.s.matchAll(/(?<!\d)(\d{1,10})[ \t\r\n]+\d{1,5}[ \t\r\n]+obj(?![a-z])/g)) {
      this.places.set(Number(m[1]), m.index + m[0].length);
      starts.push(m.index + m[0].length);
    }
    for (const m of this.s.matchAll(/\/ObjStm(?!\w)/g)) {
      let [low, high] = [0, starts.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        if (starts[middle] < m.index) low = middle + 1;
        else high = middle;
      }
      const stream = low ? this.parse(this.s, starts[low - 1]) : undefined;
      if (!this.isStream(stream)) continue;
      try {
        const inside = this.content(stream).toString('latin1');
        const lexer = new Lexer(inside);
        const first = Number(this.get(stream.dict.First));
        const pairs = Array.from({ length: Math.min(Number(this.get(stream.dict.N)) || 0, inside.length) }, () => [Number(lexer.next(false)), Number(lexer.next(false))]);
        for (const [num, at] of pairs) if (!this.places.has(num)) this.packed.set(num, { s: inside, at: first + at });
      } catch {
        // a damaged pack of objects: the others may do
      }
    }
  }

  private parse(s: string, at: number): Value | Stream {
    const lexer = new Lexer(s, at);
    const value = lexer.next();
    if (s === this.s && isDict(value)) {
      const m = /^\s*stream(?:\r\n|\n|\r)/.exec(s.slice(lexer.at, lexer.at + 40));
      if (m) return { dict: value, from: lexer.at + m[0].length };
    }
    return value;
  }

  isStream(v: Value | Stream): v is Stream {
    return typeof v === 'object' && v !== null && 'from' in v && typeof v.from === 'number' && 'dict' in v;
  }

  raw(v: Value): Value | Stream {
    for (let depth = 0; v instanceof Ref && depth < 10; depth++) {
      if (!this.known.has(v.num)) {
        const place = this.places.get(v.num);
        const packed = this.packed.get(v.num);
        this.known.set(v.num, place !== undefined ? this.parse(this.s, place) : packed ? this.parse(packed.s, packed.at) : null);
      }
      const value: Value | Stream = this.known.get(v.num);
      if (this.isStream(value)) return value;
      v = value;
    }
    return v;
  }

  /** The value behind a reference; of a stream its dictionary. */
  get(v: Value): Value {
    const value = this.raw(v);
    return this.isStream(value) ? value.dict : value;
  }

  dict(v: Value): Dict {
    const value = this.get(v);
    return isDict(value) ? value : {};
  }

  list(v: Value): Value[] {
    const value = this.get(v);
    return Array.isArray(value) ? value : [];
  }

  /** Decoded content; throws for a kind of packing that text never has. */
  content(stream: Stream): Buffer {
    const length = this.get(stream.dict.Length);
    let end = typeof length === 'number' ? stream.from + length : -1;
    if (end < 0 || end > this.data.length || !/^\s*endstream/.test(this.s.slice(end, end + 20))) {
      end = this.s.indexOf('endstream', stream.from);
      if (end < 0) end = this.data.length;
    }
    let out = this.data.subarray(stream.from, end);
    const filter = this.get(stream.dict.Filter);
    const filters = Array.isArray(filter) ? filter.map((f) => this.get(f)) : filter ? [filter] : [];
    const parms = this.get(stream.dict.DecodeParms);
    filters.forEach((name, i) => {
      if (name === '/FlateDecode' || name === '/Fl') {
        out = zlib.inflateSync(out, { maxOutputLength: MAX_STREAM, finishFlush: zlib.constants.Z_SYNC_FLUSH });
        const how = this.dict(Array.isArray(parms) ? parms[i] : parms);
        if (Number(this.get(how.Predictor)) >= 10) out = unpredicted(out, Number(this.get(how.Columns)) || 1);
      } else if (name === '/ASCII85Decode' || name === '/A85') out = ascii85(out);
      else if (name === '/ASCIIHexDecode' || name === '/AHx') out = Buffer.from(out.toString('latin1').replace(/>[\s\S]*$/, '').replace(/[^0-9a-f]/gi, ''), 'hex');
      else throw new Error(`packed as ${String(name)}`);
    });
    return out;
  }

  /** Dictionaries of the pages in their order. */
  pages(): Dict[] {
    const out: Dict[] = [];
    const seen = new Set<number>();
    const walk = (node: Value, above: Dict): void => {
      if (node instanceof Ref) {
        if (seen.has(node.num)) return;
        seen.add(node.num);
      }
      const page = this.dict(node);
      const resources = { Resources: page.Resources ?? above.Resources, MediaBox: page.MediaBox ?? above.MediaBox, CropBox: page.CropBox ?? above.CropBox };
      if (Array.isArray(this.get(page.Kids))) for (const kid of this.list(page.Kids)) walk(kid, resources);
      else if (page.Contents !== undefined) out.push({ ...page, ...resources });
    };
    const roots = [...this.s.matchAll(/\/Root\s+(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
    for (const num of [...new Set(roots.reverse())]) {
      walk(this.dict(new Ref(num)).Pages, {});
      if (out.length) return out;
    }
    for (const num of [...this.places.keys(), ...this.packed.keys()].sort((a, b) => a - b)) if (this.get(this.dict(new Ref(num)).Type) === '/Page') walk(new Ref(num), {});
    return out;
  }
}

const CP1251 = new TextDecoder('windows-1251');
const PLAIN = Array.from({ length: 256 }, (_, i) => CP1251.decode(Uint8Array.of(i)));

/** Names of glyphs that are no letters themselves. */
const GLYPHS: Record<string, string> = {
  space: ' ', nbspace: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'", parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-', minus: '-', period: '.', slash: '/',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[', backslash: '\\', bracketright: ']',
  underscore: '_', quoteleft: '‘', quoteright: '’', quotedblleft: '“', quotedblright: '”', quotedblbase: '„', guillemotleft: '«', guillemotright: '»', endash: '–', emdash: '—', bullet: '•', degree: '°', section: '§', ellipsis: '…', fi: 'fi', fl: 'fl', multiply: '×', afii61352: '№',
};

function ofGlyph(name: string): string | undefined {
  if (GLYPHS[name] !== undefined) return GLYPHS[name];
  if (/^[A-Za-z]$/.test(name)) return name;
  const uni = /^(?:uni|u)([0-9A-F]{4,6})(?:\.|$)/.exec(name)?.[1];
  if (uni) return String.fromCodePoint(Math.min(0x10ffff, parseInt(uni, 16)));
  // afii10017..10049 = А..Я with Ё after Е, afii10065..10097 the same in small letters.
  const n = Number(/^afii(100\d\d)$/.exec(name)?.[1] ?? 0);
  const [from, base, yo] = n >= 10065 && n <= 10097 ? [10065, 0x430, 'ё'] : [10017, 0x410, 'Ё'];
  if (n < from || n > from + 32) return undefined;
  return n === from + 6 ? yo : String.fromCharCode(base + n - from - (n > from + 6 ? 1 : 0));
}

interface Font {
  /** Bytes of one code. */
  wide: boolean;
  text(code: number): string;
  /** Width of a character in thousandths of its size. */
  width(code: number): number;
}

/** Codes and characters of a /ToUnicode table. */
function unicodeTable(s: string): { codes: Map<number, string>; oneByte: boolean } {
  const codes = new Map<number, string>();
  const utf16 = (v: Str): string => {
    const b = Buffer.from(v.bytes, 'latin1');
    return b.length < 2 ? v.bytes : Buffer.from(b.subarray(0, b.length & ~1)).swap16().toString('utf16le');
  };
  const number = (v: Str): number => [...v.bytes].reduce((n, c) => n * 256 + c.charCodeAt(0), 0);
  const lexer = new Lexer(s);
  let stack: Value[] = [];
  let oneByte = false;
  for (let v = lexer.next(false); v !== undefined; v = lexer.next(false)) {
    if (!(v instanceof Op)) {
      stack.push(v);
      continue;
    }
    if (v.name === 'endcodespacerange') oneByte = stack.some((x) => x instanceof Str && x.bytes.length === 1);
    if (v.name === 'endbfchar') {
      for (let i = 0; i + 1 < stack.length; i += 2) {
        const [from, to] = [stack[i], stack[i + 1]];
        if (from instanceof Str && to instanceof Str) codes.set(number(from), utf16(to));
      }
    }
    if (v.name === 'endbfrange') {
      for (let i = 0; i + 2 < stack.length; i += 3) {
        const [from, last, to] = [stack[i], stack[i + 1], stack[i + 2]];
        if (!(from instanceof Str) || !(last instanceof Str)) continue;
        const start = number(from);
        const count = Math.min(65536, number(last) - start + 1);
        for (let k = 0; k < count; k++) {
          if (Array.isArray(to)) {
            const one = to[k];
            if (one instanceof Str) codes.set(start + k, utf16(one));
          } else if (to instanceof Str) {
            const text = utf16(to);
            codes.set(start + k, text.slice(0, -1) + String.fromCharCode(text.charCodeAt(text.length - 1) + k));
          }
        }
      }
    }
    stack = [];
  }
  return { codes, oneByte };
}

/** Fonts whose characters are bars. */
const BARCODE = /barcode|ean-?\d|code[ _-]?(?:39|93|128)|2of5|pdf417|c39hr/i;

function fontOf(objects: Objects, dict: Dict): Font {
  const name = String(objects.get(dict.BaseFont) ?? '');
  const font = readFont(objects, dict);
  return BARCODE.test(name) ? { ...font, text: () => '' } : font;
}

function readFont(objects: Objects, dict: Dict): Font {
  let table: ReturnType<typeof unicodeTable> | undefined;
  const map = objects.raw(dict.ToUnicode);
  if (objects.isStream(map)) {
    try {
      table = unicodeTable(objects.content(map).toString('latin1'));
    } catch {
      // the encoding of the font has to do
    }
  }
  const widths = new Map<number, number>();
  if (objects.get(dict.Subtype) === '/Type0') {
    const below = objects.dict(objects.list(dict.DescendantFonts)[0]);
    const list = objects.list(below.W).map((v) => objects.get(v));
    for (let i = 0; i < list.length; ) {
      const first = Number(list[i]);
      const next = list[i + 1];
      if (Array.isArray(next)) {
        next.forEach((w, k) => widths.set(first + k, Number(objects.get(w))));
        i += 2;
      } else {
        for (let c = first; c <= Math.min(Number(next), first + 65535); c++) widths.set(c, Number(list[i + 2]));
        i += 3;
      }
    }
    const usual = objects.get(below.DW);
    return { wide: !table?.oneByte, text: (c) => table?.codes.get(c) ?? '', width: (c) => widths.get(c) ?? (typeof usual === 'number' ? usual : 1000) };
  }
  const first = Number(objects.get(dict.FirstChar)) || 0;
  // The characters of a font drawn by hand are measured in its own units.
  const unit = objects.get(dict.Subtype) === '/Type3' ? Math.abs(Number(objects.get(objects.list(dict.FontMatrix)[0]))) * 1000 || 1 : 1;
  objects.list(dict.Widths).forEach((w, i) => widths.set(first + i, Number(objects.get(w)) * unit));
  const names = new Map<number, string>();
  let code = 0;
  for (const v of objects.list(objects.dict(dict.Encoding).Differences).map((x) => objects.get(x))) {
    if (typeof v === 'number') code = v;
    else if (typeof v === 'string') names.set(code++, v.slice(1));
  }
  const missing = Number(objects.get(objects.dict(dict.FontDescriptor).MissingWidth)) || 500;
  const plain = (c: number): string => {
    const name = names.get(c);
    return (name === undefined ? undefined : ofGlyph(name)) ?? (c < 32 ? '' : PLAIN[c]);
  };
  return { wide: false, text: (c) => table?.codes.get(c) ?? plain(c), width: (c) => widths.get(c) ?? missing };
}

type Matrix = [number, number, number, number, number, number];
const UNMOVED: Matrix = [1, 0, 0, 1, 0, 0];
const times = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];

/** What a page draws. */
interface Drawn {
  /** By the direction of the text in quarters of a turn. */
  glyphs: Map<number, Glyph[]>;
  /** Straight lines along the axes of the page: x or y, from, to. */
  rules: { upright: boolean; at: number; from: number; to: number }[];
  /** Curves and pictures: a page made of them has text that is not read. */
  curves: number;
  images: number;
  /** Area of the largest picture. */
  picture: number;
}

/** Ticks and boxes of the symbol fonts. */
const MARKS: Record<string, string> = { '\uf052': '☑', '\uf053': '☒', '\uf06f': '☐', '\uf0a3': '☐', '\uf0a8': '☐', '\uf0fb': '☒', '\uf0fc': '☑', '\uf0fd': '☒', '\uf0fe': '☑' };
const TURNS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
/** A filled box thinner than this is a line. */
const THIN = 2.5;

function glyphsOf(objects: Objects, page: Dict, fonts: Map<Value, Font>, late: () => boolean): Drawn {
  const out = new Map<number, Glyph[]>();
  const drawn: Drawn = { glyphs: out, rules: [], curves: 0, images: 0, picture: 0 };
  const draw = (content: string, resources: Dict, start: Matrix, depth: number): void => {
    const lexer = new Lexer(content);
    const usable = objects.dict(resources.Font);
    let stack: Value[] = [];
    let state = { ctm: start, font: undefined as Font | undefined, size: 0, char: 0, word: 0, scale: 1, lead: 0, rise: 0 };
    const saved: (typeof state)[] = [];
    let path: Drawn['rules'] = [];
    let pen: [number, number] | undefined;
    let begun: [number, number] | undefined;
    const point = (x: number, y: number): [number, number] => [x * state.ctm[0] + y * state.ctm[2] + state.ctm[4], x * state.ctm[1] + y * state.ctm[3] + state.ctm[5]];
    const rule = ([x1, y1]: [number, number], [x2, y2]: [number, number]): void => {
      if (Math.abs(x1 - x2) < 0.5 && Math.abs(y1 - y2) > 0.5) path.push({ upright: true, at: (x1 + x2) / 2, from: Math.min(y1, y2), to: Math.max(y1, y2) });
      else if (Math.abs(y1 - y2) < 0.5 && Math.abs(x1 - x2) > 0.5) path.push({ upright: false, at: (y1 + y2) / 2, from: Math.min(x1, x2), to: Math.max(x1, x2) });
    };
    const box = (x: number, y: number, w: number, h: number): void => {
      const [a, b, c, d] = [point(x, y), point(x + w, y), point(x + w, y + h), point(x, y + h)];
      const [wide, high] = [Math.max(Math.abs(b[0] - a[0]), Math.abs(d[0] - a[0])), Math.max(Math.abs(b[1] - a[1]), Math.abs(d[1] - a[1]))];
      if (wide < THIN && high < THIN) return;
      const middle: [number, number] = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
      if (high < THIN) rule([middle[0] - wide / 2, middle[1]], [middle[0] + wide / 2, middle[1]]);
      else if (wide < THIN) rule([middle[0], middle[1] - high / 2], [middle[0], middle[1] + high / 2]);
      else for (const [p, q] of [[a, b], [b, c], [c, d], [d, a]]) rule(p, q);
    };
    let line = UNMOVED;
    let text = UNMOVED;
    const n = (back: number): number => {
      const v = stack[stack.length - back];
      return typeof v === 'number' ? v : 0;
    };
    const matrix = (): Matrix => [n(6), n(5), n(4), n(3), n(2), n(1)];
    const move = (x: number, y: number): void => {
      line = times([1, 0, 0, 1, x, y], line);
      text = line;
    };
    const show = (s: Str): void => {
      const { font, size, char, word, scale, rise } = state;
      if (!font) return;
      for (let i = 0; i < s.bytes.length; i += font.wide ? 2 : 1) {
        const code = font.wide ? s.bytes.charCodeAt(i) * 256 + (s.bytes.charCodeAt(i + 1) || 0) : s.bytes.charCodeAt(i);
        const step = ((font.width(code) / 1000) * size + char + (!font.wide && code === 32 ? word : 0)) * scale;
        const at = times(text, state.ctm);
        const along = Math.hypot(at[0], at[1]);
        const letters = font.text(code).replace(/[\uf052\uf053\uf06f\uf0a3\uf0a8\uf0fb-\uf0fe]/g, (c) => MARKS[c]).replace(/[\x00-\x1f\u00ad\ufeff\ufffd\ue000-\uf8ff]/g, '');
        if (letters && along) {
          const turn = ((Math.round(Math.atan2(at[1] * size, at[0] * size) / (Math.PI / 2)) % 4) + 4) % 4;
          const [cos, sin] = TURNS[turn];
          const [px, py] = [at[4] + rise * at[2], at[5] + rise * at[3]];
          const x = px * cos + py * sin;
          const width = Math.abs(((font.width(code) / 1000) * size * scale) * along);
          const list = out.get(turn);
          const glyph = { text: letters, x, end: x + width, y: px * sin - py * cos, size: Math.abs(size) * Math.hypot(at[2], at[3]) || 1 };
          if (list) list.push(glyph);
          else out.set(turn, [glyph]);
        }
        text = times([1, 0, 0, 1, step, 0], text);
      }
    };
    for (let v = lexer.next(false), count = 0; v !== undefined; v = lexer.next(false)) {
      if (!(v instanceof Op)) {
        stack.push(v);
        continue;
      }
      if (++count % 1000 === 0 && late()) return;
      switch (v.name) {
        case 'q':
          saved.push({ ...state });
          break;
        case 'Q':
          state = saved.pop() ?? state;
          break;
        case 'cm':
          state.ctm = times(matrix(), state.ctm);
          break;
        case 'm':
          pen = begun = point(n(2), n(1));
          break;
        case 'l': {
          const to = point(n(2), n(1));
          if (pen) rule(pen, to);
          pen = to;
          break;
        }
        case 'h':
          if (pen && begun) rule(pen, begun);
          pen = begun;
          break;
        case 'c':
        case 'v':
        case 'y':
          drawn.curves++;
          pen = point(n(2), n(1));
          break;
        case 're':
          box(n(4), n(3), n(2), n(1));
          break;
        case 'S':
        case 's':
        case 'f':
        case 'F':
        case 'f*':
        case 'B':
        case 'B*':
        case 'b':
        case 'b*':
          if (drawn.rules.length < 20_000) drawn.rules.push(...path);
          path = [];
          pen = undefined;
          break;
        case 'n':
          path = [];
          pen = undefined;
          break;
        case 'BT':
          line = text = UNMOVED;
          break;
        case 'Tf': {
          const key = usable[String(stack[stack.length - 2] ?? '').slice(1)];
          const known = key instanceof Ref ? key.num : key;
          let font = fonts.get(known);
          if (!font && key !== undefined) fonts.set(known, (font = fontOf(objects, objects.dict(key))));
          [state.font, state.size] = [font, n(1)];
          break;
        }
        case 'Tc':
          state.char = n(1);
          break;
        case 'Tw':
          state.word = n(1);
          break;
        case 'Tz':
          state.scale = n(1) / 100;
          break;
        case 'TL':
          state.lead = n(1);
          break;
        case 'Ts':
          state.rise = n(1);
          break;
        case 'Td':
          move(n(2), n(1));
          break;
        case 'TD':
          state.lead = -n(1);
          move(n(2), n(1));
          break;
        case 'Tm':
          line = text = matrix();
          break;
        case 'T*':
          move(0, -state.lead);
          break;
        case '"':
        case "'":
        case 'Tj': {
          if (v.name === '"') [state.word, state.char] = [n(3), n(2)];
          if (v.name !== 'Tj') move(0, -state.lead);
          const s = stack[stack.length - 1];
          if (s instanceof Str) show(s);
          break;
        }
        case 'TJ': {
          const list = stack[stack.length - 1];
          for (const part of Array.isArray(list) ? list : []) {
            if (part instanceof Str) show(part);
            else if (typeof part === 'number') text = times([1, 0, 0, 1, (-part / 1000) * state.size * state.scale, 0], text);
          }
          break;
        }
        case 'ID': {
          const end = /\sEI(?=\s|$)/g;
          end.lastIndex = lexer.at;
          lexer.at = end.exec(content) ? end.lastIndex : content.length;
          break;
        }
        case 'Do': {
          const form = objects.raw(objects.dict(resources.XObject)[String(stack[stack.length - 1] ?? '').slice(1)]);
          if (objects.isStream(form) && objects.get(form.dict.Subtype) === '/Image') {
            drawn.images++;
            drawn.picture = Math.max(drawn.picture, Math.abs(state.ctm[0] * state.ctm[3] - state.ctm[1] * state.ctm[2]));
          }
          if (depth >= MAX_DEPTH || !objects.isStream(form) || objects.get(form.dict.Subtype) !== '/Form') break;
          const m = objects.list(form.dict.Matrix).map((x) => Number(objects.get(x)));
          try {
            draw(objects.content(form).toString('latin1'), form.dict.Resources === undefined ? resources : objects.dict(form.dict.Resources), m.length === 6 ? times(m as Matrix, state.ctm) : state.ctm, depth + 1);
          } catch {
            // a damaged part of the page
          }
          break;
        }
      }
      stack = [];
    }
  };
  const contents = objects.raw(page.Contents);
  const parts = objects.isStream(contents) ? [contents] : Array.isArray(contents) ? contents.map((c) => objects.raw(c)) : [];
  const whole = parts.flatMap((p) => {
    try {
      return objects.isStream(p) ? [objects.content(p).toString('latin1')] : [];
    } catch {
      return [];
    }
  });
  draw(whole.join('\n'), objects.dict(page.Resources), UNMOVED, 0);
  return drawn;
}

/** A string for people: UTF-16 with its mark, or one byte a character. */
function phrase(v: Value): string {
  if (typeof v === 'string') return v.slice(1);
  if (!(v instanceof Str)) return '';
  const b = Buffer.from(v.bytes, 'latin1');
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(2, b.length & ~1)).swap16().toString('utf16le');
  if (b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le', 2);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.toString('utf8', 3);
  return CP1251.decode(b);
}

const HIDDEN = 2;

/** What is filled in on the page: values of its form fields and notes typed over it, each at its place. */
function filledIn(objects: Objects, page: Dict): Map<number, Glyph[]> {
  const out = new Map<number, Glyph[]>();
  for (const ref of objects.list(page.Annots)) {
    const note = objects.dict(ref);
    const kind = objects.get(note.Subtype);
    if ((kind !== '/Widget' && kind !== '/FreeText') || Number(objects.get(note.F)) & HIDDEN) continue;
    // A field may be described by those above it.
    const of = (key: string): Value => {
      let field = note;
      for (let depth = 0; depth < 10; depth++) {
        const value = objects.get(field[key]);
        if (value !== undefined && value !== null) return value;
        field = objects.dict(field.Parent);
      }
      return undefined;
    };
    let text = '';
    if (kind === '/FreeText') text = phrase(objects.get(note.Contents));
    else if (of('FT') === '/Btn') {
      const state = objects.get(note.AS);
      text = typeof state === 'string' && state !== '/Off' ? '[x]' : '';
    } else if (of('FT') === '/Tx' || of('FT') === '/Ch') {
      const value = of('V');
      text = Array.isArray(value) ? value.map((v) => phrase(objects.get(v))).join(', ') : phrase(value);
    }
    const lines = text.split(/\r\n|\r|\n/).map((l) => l.replace(/\s+/g, ' ').trim());
    const sides = objects.list(note.Rect).map((v) => Number(objects.get(v)));
    if (!lines.some(Boolean) || sides.length < 4) continue;
    const turn = ((Math.round(Number(objects.get(objects.dict(note.MK).R) ?? 0) / 90) % 4) + 4) % 4 || 0;
    const [cos, sin] = TURNS[turn];
    const [xs, ys] = [[sides[0], sides[2]], [sides[1], sides[3]]];
    const along = xs.flatMap((x) => ys.map((y) => x * cos + y * sin)).sort((a, b) => a - b);
    const down = xs.flatMap((x) => ys.map((y) => x * sin - y * cos)).sort((a, b) => a - b);
    const [left, right, top, bottom] = [along[0], along[3], down[0], down[3]];
    const asked = Number(/([\d.]+)\s+Tf/.exec(phrase(of('DA')))?.[1] ?? 0);
    const step = (bottom - top) / lines.length;
    const size = Math.max(4, Math.min(asked || 9, step * 0.9));
    const list = out.get(turn) ?? [];
    out.set(turn, list);
    lines.forEach((l, i) => {
      if (l) list.push({ text: l, x: left, end: Math.min(right, left + Math.max(size, l.length * size * 0.55)), y: top + step * (i + 0.5) + size * 0.35, size });
    });
  }
  return out;
}

/** The visible part of the page as the text of this direction sees it. */
function areaOf(objects: Objects, page: Dict, turn: number): Area | undefined {
  const box = objects.list(page.CropBox ?? page.MediaBox).map((v) => Number(objects.get(v)));
  if (box.length < 4 || !box.every(Number.isFinite)) return undefined;
  const [cos, sin] = TURNS[turn];
  const corners = [box[0], box[2]].flatMap((x) => [box[1], box[3]].map((y) => [x * cos + y * sin, x * sin - y * cos]));
  const [xs, ys] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

function rulersOf(rules: Drawn['rules'], turn: number): Ruler[] {
  const [cos, sin] = TURNS[turn];
  return rules.map((r) => {
    const along = (turn % 2 === 0) !== r.upright;
    // The place of an upright line is its x, of the other its y.
    const at = along ? (turn % 2 === 0 ? -r.at * cos : r.at * sin) : turn % 2 === 0 ? r.at * cos : r.at * sin;
    const turned = along ? (turn % 2 === 0 ? cos : sin) : turn % 2 === 0 ? -cos : sin;
    const ends = [r.from * turned, r.to * turned].sort((a, b) => a - b);
    return { along, at, from: ends[0], to: ends[1] };
  });
}

/** Share of words like "npeACTaBmleTCS'l", and how many words tell. */
const GARBLED = 0.12;
const WORDS_THAT_TELL = 20;

/** Whether a Russian page was recognised as a Latin one: capitals and figures stand inside of its words, Cyrillic letters are few. */
function isGarbled(text: string): boolean {
  const words = text.match(/[\p{L}\d'<>~]{4,}/gu) ?? [];
  const cyrillic = text.match(/[а-яё]/gi)?.length ?? 0;
  const latin = text.match(/[a-z]/gi)?.length ?? 0;
  if (words.length < WORDS_THAT_TELL || cyrillic > latin) return false;
  return words.filter((w) => /[a-z][A-Z\d<>~]|[A-Z][a-z]+[A-Z]|\d[a-z]/.test(w)).length / words.length > GARBLED;
}

/** The mark of the program on every page. */
const STAMP = /Подготовлено с использованием системы КонсультантПлюс/g;
/** A page with fewer letters and a picture is a picture; with so many curves its letters are drawn. */
const FEW_LETTERS = 250;
const DRAWN_CURVES = 1500;
const TYPED_LINES = 3;
/** A comment put beside the form. */
const COMMENTED = /^(?:(?:Юридический|Налоговый|Финансовый|Бухгалтерский) )?(?:Риск|Рекомендация|Примечание|Комментарий|Внимание):/i;

/** "1-4, 7" */
function ranges(numbers: number[]): string {
  const out: [number, number][] = [];
  for (const n of numbers) {
    const last = out[out.length - 1];
    if (last && last[1] === n - 1) last[1] = n;
    else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(', ');
}

/** Text of the file; "" when its pages hold pictures only or were recognised badly, null when it cannot be read (encrypted, damaged). */
export function pdf(data: Buffer): string | null {
  try {
    const objects = new Objects(data);
    if (/\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(objects.s)) return null;
    const started = performance.now();
    const late = (): boolean => performance.now() - started > TIME_LIMIT;
    const fonts = new Map<Value, Font>();
    const pages = objects.pages();
    if (!pages.length) return null;
    const notes: string[] = [];
    /** Text of the pages, and what is filled in on them alone: all there is when the page itself was recognised badly. */
    const whole: string[][] = [];
    const filled: string[][] = [];
    const drawnText: string[] = [];
    const pictures: number[] = [];
    /** Pages of a form printed as a picture, with the values typed over it. */
    const nameless: number[] = [];
    for (const [i, page] of pages.entries()) {
      if (late()) {
        notes.push(`[pages ${i + 1}-${pages.length} were not read: the file is too large]`);
        break;
      }
      try {
        const drawn = glyphsOf(objects, page, fonts, late);
        const values = filledIn(objects, page);
        const text: string[] = [];
        for (const turn of new Set([...drawn.glyphs.keys(), ...values.keys()])) {
          const glyphs = drawn.glyphs.get(turn) ?? [];
          if (values.has(turn)) drawnText.push(...linesOf(glyphs).map((l) => l.text));
          text.push(...pageText([...glyphs, ...(values.get(turn) ?? [])], rulersOf(drawn.rules, turn), areaOf(objects, page, turn)));
        }
        const own = text.map((l) => l.replace(STAMP, '').trim()).filter(Boolean);
        const letters = own.join('').length;
        // Many figures on the picture of a page were typed into a form.
        const figures = own.filter((l) => /\d/.test(l) && !/\p{L}/u.test(l));
        const typedOver = drawn.images > 0 && letters < FEW_LETTERS && figures.length >= TYPED_LINES;
        if (typedOver) nameless.push(i + 1);
        else if (drawn.curves > DRAWN_CURVES || (letters < FEW_LETTERS && (drawn.images > 0 || drawn.curves > DRAWN_CURVES / 5))) pictures.push(i + 1);
        else {
          const area = areaOf(objects, page, 0);
          const typed = own.filter((l) => !COMMENTED.test(l)).join('');
          if (area && drawn.picture > ((area.right - area.left) * (area.bottom - area.top)) / 2 && (typed.match(/\p{L}/gu)?.length ?? 0) < FEW_LETTERS) nameless.push(i + 1);
        }
        whole.push(own);
        filled.push([...values.values()].flatMap((v) => linesOf(v).map((l) => l.text)));
      } catch {
        notes.push(`[page ${i + 1} is damaged and was not read]`);
        whole.push([]);
        filled.push([]);
      }
    }
    const paged = (texts: string[][]): string[] => texts.flatMap((t, i) => (t.length && pages.length > 1 ? [`[page ${i + 1}]`, ...t] : t));
    const garbled = isGarbled((drawnText.length ? drawnText : whole.flat()).join('\n'));
    const text = paged(garbled ? filled : whole);
    if (!text.length) return notes.join('\n');
    if (garbled) notes.push('[The printed text of this form is a picture; below is only what is filled in, in the order of the page.]');
    else if (pictures.length) notes.push(`[Page${pictures.length > 1 ? 's' : ''} ${ranges(pictures)}: drawings or a scan whose text is not here; give the user the link to the file.]`);
    if (!garbled && nameless.length) notes.push(`[Page${nameless.length > 1 ? 's' : ''} ${ranges(nameless)}: the printed form is a picture. Only the values typed over it are here, without the names of their lines: do not guess them, give the user the link to the file.]`);
    return [...notes, ...text].join('\n');
  } catch {
    return null;
  }
}
