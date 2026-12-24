/** Plain text of an attached office file: DOCX, DOC, PDF, XLSX, XLS, RTF, HTML, Word 2003 XML. One line per paragraph or table row. */
import * as zlib from 'node:zlib';
import { CELL, type Shape, type Sheet, shapeOf, sheetsText, shown } from './sheet.js';
import { counter, type Level, type ListUse } from './doclists.js';
import { isCompoundFile } from './compound.js';
import { doc } from './doc.js';
import { pdf } from './pdf.js';
import { xls } from './xls.js';

const MAX_ENTRY = 64 * 1024 * 1024;

/** One entry of a zip archive by name, or undefined. */
function zipEntries(zip: Buffer): Map<string, () => Buffer> {
  const out = new Map<string, () => Buffer>();
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) return out;
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0 && at + 46 <= zip.length && zip.readUInt32LE(at) === 0x02014b50; n--) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    out.set(name, () => {
      const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const body = zip.subarray(from, from + size);
      return method === 0 ? body : zlib.inflateRawSync(body, { maxOutputLength: MAX_ENTRY });
    });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return out;
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', mdash: '—', ndash: '–' };

function unescape(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? all;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

const strip = (xml: string): string => unescape(xml.replace(/<[^>]+>/g, ''));

/** WordprocessingML, of a DOCX or of a Word 2003 XML document. */
function word(xml: string): string {
  const marked = xml
    // The same text for old readers, text struck out by the authors, codes of fields.
    .replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>|<w:(del|moveFrom)\b[^>]*[^/]>[\s\S]*?<\/w:\1>|<w:instrText\b[\s\S]*?<\/w:instrText>/g, '')
    .replace(/<w:footnoteReference\b[^>]*w:id="(\d+)"[^>]*>/g, '^$1')
    .replace(/<w:(?:tab|ptab)\b[^>]*>/g, '\t')
    .replace(/<w:(?:br|cr)\b[^>]*>/g, '\n')
    // Paragraphs of one cell stay on the row's line.
    .replace(/<w:tc[ >][\s\S]*?<\/w:tc>/g, (cell) => (cell.includes('<w:tbl>') ? cell : cell.replace(/<\/w:p>/g, ' ')))
    .replace(/<\/w:tc>/g, CELL)
    .replace(/<\/w:(?:p|tr)>/g, '\n');
  return strip(marked);
}

function docx(data: Buffer): string | null {
  const zip = zipEntries(data);
  const part = (name: string): string => zip.get(`word/${name}.xml`)?.().toString('utf8') ?? '';
  const xml = part('document');
  if (!xml) return null;
  const notes = [...part('footnotes').matchAll(/<w:footnote\b([^>]*)>([\s\S]*?)<\/w:footnote>/g)]
    .filter((m) => !/w:type="/.test(m[1]))
    .map((m) => `[footnote ${/w:id="(\d+)"/.exec(m[1])?.[1]}: ${word(m[2]).replace(/\s+/g, ' ').trim()}]`);
  return [word(numbered(xml, part('numbering'), part('styles'))), ...notes].join('\n');
}

/** Kinds of numbers by the numbers the old format has for them. */
const KINDS: Record<string, number> = { decimal: 0, upperRoman: 1, lowerRoman: 2, upperLetter: 3, lowerLetter: 4, decimalZero: 22, bullet: 23, russianLower: 58, russianUpper: 59, none: 255 };

/** The automatic numbers of the points put before their text. */
function numbered(xml: string, numbering: string, styles: string): string {
  if (!numbering) return xml;
  const value = (s: string, tag: string): string | undefined => new RegExp(`<w:${tag}\\b[^>]*w:val="([^"]*)"`).exec(s)?.[1];
  const levelsOf = (s: string): Map<number, Level> =>
    new Map(
      [...s.matchAll(/<w:lvl\b[^>]*w:ilvl="(\d)"[^>]*>([\s\S]*?)<\/w:lvl>/g)].map((m) => [
        Number(m[1]),
        { start: Number(value(m[2], 'start') ?? 1), kind: KINDS[value(m[2], 'numFmt') ?? 'decimal'] ?? 0, text: unescape(value(m[2], 'lvlText') ?? '').replace(/%(\d)/g, (_, n: string) => String.fromCharCode(Number(n) - 1)) },
      ]),
    );
  const lists = new Map([...numbering.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)].map((m) => [Number(m[1]), levelsOf(m[2])]));
  const uses = new Map<number, ListUse>();
  for (const [, key, body] of numbering.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    const id = Number(value(body, 'abstractNumId'));
    const own = levelsOf(body);
    const starts = new Map([...body.matchAll(/<w:lvlOverride\b[^>]*w:ilvl="(\d)"[^>]*>\s*<w:startOverride\b[^>]*w:val="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])]));
    uses.set(Number(key), { key: Number(key), id, starts, of: (i) => own.get(i) ?? lists.get(id)?.get(i) });
  }
  const styled = new Map([...styles.matchAll(/<w:style\b[^>]*w:styleId="([^"]*)"[^>]*>([\s\S]*?)<\/w:style>/g)].map((m) => [m[1], m[2]]));
  /** The list and the level a paragraph has itself or by its style. */
  const listOf = (properties: string): { list?: number; level?: number } => {
    const out: { list?: number; level?: number } = {};
    let text: string | undefined = properties;
    for (let depth = 0; text !== undefined && depth < 10 && (out.list === undefined || out.level === undefined); depth++) {
      const own: string = /<w:numPr>[\s\S]*?<\/w:numPr>/.exec(text)?.[0] ?? '';
      const [list, level] = [value(own, 'numId'), value(own, 'ilvl')];
      if (list !== undefined) out.list ??= Number(list);
      if (level !== undefined) out.level ??= Number(level);
      text = styled.get(value(text, depth ? 'basedOn' : 'pStyle') ?? '');
    }
    return out;
  };
  const next = counter();
  return xml.replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>|<w:pPr>([\s\S]*?)<\/w:pPr>/g, (whole, properties?: string) => {
    if (properties === undefined) return '';
    const { list, level } = listOf(properties.replace(/<w:pPrChange\b[\s\S]*$/, ''));
    const use = list ? uses.get(list) : undefined;
    const number = use ? next(use, level ?? 0) : '';
    return number ? `${whole}<w:t>${number} </w:t>` : whole;
  });
}

function xlsx(data: Buffer): string | null {
  const zip = zipEntries(data);
  if (!zip.has('xl/workbook.xml')) return null;
  const text = (xml: string): string => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1])).join('');
  const shared = [...(zip.get('xl/sharedStrings.xml')?.().toString('utf8') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => text(m[1]));
  const sheets = [...zip.keys()]
    .map((name) => /^xl\/worksheets\/sheet(\d+)\.xml$/.exec(name))
    .filter((m) => m !== null)
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  // Dates and percents are plain numbers: only the style of the cell tells them.
  const styles = zip.get('xl/styles.xml')?.().toString('utf8') ?? '';
  const formats = new Map([...styles.matchAll(/<numFmt\b[^>]*>/g)].map((m) => [Number(/numFmtId="(\d+)"/.exec(m[0])?.[1]), unescape(/formatCode="([^"]*)"/.exec(m[0])?.[1] ?? '')]));
  const shapes: Shape[] = [...(/<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? '').matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(/numFmtId="(\d+)"/.exec(m[0])?.[1] ?? 0);
    return shapeOf(id, formats.get(id));
  });
  const book = zip.get('xl/workbook.xml')!().toString('utf8');
  const from1904 = /<workbookPr\b[^>]*date1904="(?:1|true)"/.test(book);
  const targets = new Map([...(zip.get('xl/_rels/workbook.xml.rels')?.().toString('utf8') ?? '').matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/\bId="([^"]*)"/.exec(m[0])?.[1], /sheet(\d+)\.xml"/.exec(m[0])?.[1]]));
  /** Names of the sheets by the numbers of their files, in the order of the book. */
  const named = new Map([...book.matchAll(/<sheet\b[^>]*>/g)].map((m) => [targets.get(/\br:id="([^"]*)"/.exec(m[0])?.[1]) ?? '', unescape(/\bname="([^"]*)"/.exec(m[0])?.[1] ?? '') + (/state="(?:very)?hidden"/i.test(m[0]) ? ' (скрытый лист)' : '')]));
  const order = [...named.keys()];
  sheets.sort((a, b) => order.indexOf(a[1]) - order.indexOf(b[1]));
  const read: Sheet[] = [];
  for (const sheet of sheets) {
    const rows: Sheet['rows'] = new Map();
    read.push({ name: named.get(sheet[1]) || sheet[1], rows });
    for (const row of zip.get(sheet[0])!().toString('utf8').matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: [number, string][] = [];
      let column = -1;
      for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const letters = /\br="([A-Z]+)/.exec(c[1])?.[1];
        column = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : column + 1;
        if (!c[2]) continue;
        const value = /<v>([\s\S]*?)<\/v>/.exec(c[2])?.[1];
        const type = /\bt="(\w+)"/.exec(c[1])?.[1];
        const number = (type === undefined || type === 'n') && value?.trim() ? Number(value) : NaN;
        const cell =
          type === 's' ? shared[Number(value)] : type === 'inlineStr' ? text(c[2]) : Number.isFinite(number) ? shown(number, shapes[Number(/\bs="(\d+)"/.exec(c[1])?.[1] ?? 0)], from1904) : value === undefined ? '' : unescape(value);
        if (cell?.trim()) cells.push([column, cell.replace(/\s+/g, ' ').trim()]);
      }
      if (cells.length) rows.set(rows.size, cells);
    }
  }
  return sheetsText(read);
}

function html(data: Buffer): string {
  const head = data.toString('latin1', 0, 2048);
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ?? 'windows-1251';
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder('windows-1251');
  }
  const marked = decoder
    .decode(data)
    .replace(/<!--[\s\S]*?-->|<(script|style|head)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<\/t[dh]>/gi, CELL)
    .replace(/<t[dh]\b/gi, ' $&')
    .replace(/<br\b[^>]*>|<\/(?:p|div|tr|li|h\d|table)>/gi, '\n');
  return strip(marked);
}

/** Groups that hold no text of the document. */
const RTF_SKIP = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'themedata', 'datastore', 'latentstyles', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'fldinst', 'header', 'footer', 'headerl', 'headerr', 'headerf', 'footerl', 'footerr', 'footerf', 'xmlnstbl']);
const RTF_TEXT: Record<string, string> = { par: '\n', line: '\n', row: '\n', sect: '\n', page: '\n', cell: CELL, nestcell: CELL, nestrow: '\n', tab: '\t', emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•' };

function rtf(data: Buffer): string {
  const s = data.toString('latin1');
  const cp1251 = new TextDecoder('windows-1251');
  const out: string[] = [];
  let bytes: number[] = [];
  const flush = (): void => {
    if (bytes.length) out.push(cp1251.decode(Uint8Array.from(bytes)));
    bytes = [];
  };
  /** `note`: where in `out` the footnote begins that the group is in. */
  type State = { skip: boolean; uc: number; note?: number };
  const stack: State[] = [];
  let state: State = { skip: false, uc: 1 };
  const notes: string[] = [];
  const endNote = (from: number): void => {
    flush();
    const text = out.splice(from).join('').replace(/\s+/g, ' ').trim();
    if (!text) return;
    // Its number may be typed both before the note and in it.
    const typed = /^\d{1,3}(?=\D)/.exec(text)?.[0];
    const before = out[out.length - 1] ?? '';
    const both = typed !== undefined && before.endsWith(typed);
    const number = both ? typed : String(notes.length + 1);
    if (both) out[out.length - 1] = before.slice(0, -typed.length);
    out.push(`^${number}`);
    notes.push(`[footnote ${number}: ${both ? text.slice(typed.length).trim() : text}]`);
  };
  // Characters after \uN that repeat it for old readers.
  let drop = 0;
  const token = /\\([a-z]+)(-?\d+)? ?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n]+)/gi;
  for (let m = token.exec(s); m; m = token.exec(s)) {
    if (m[5] === '{') {
      stack.push({ ...state });
      drop = 0;
    } else if (m[5] === '}') {
      const { note } = state;
      state = stack.pop() ?? state;
      drop = 0;
      if (note !== undefined && state.note === undefined) endNote(note);
    } else if (m[1]) {
      const word = m[1];
      if (word === 'bin') token.lastIndex += Math.max(0, Number(m[2] ?? 0));
      else if (RTF_SKIP.has(word)) state.skip = true;
      else if (word === 'footnote' && !state.skip) {
        flush();
        state.note ??= out.length;
      } else if (word === 'uc') state.uc = Number(m[2] ?? 1);
      else if (word === 'u' && !state.skip) {
        flush();
        out.push(String.fromCharCode(Number(m[2]) & 0xffff));
        drop = state.uc;
      } else if (RTF_TEXT[word] && !state.skip) {
        flush();
        out.push(RTF_TEXT[word]);
      }
    } else if (state.skip) continue;
    else if (m[3]) {
      if (drop) drop--;
      else bytes.push(parseInt(m[3], 16));
    } else if (m[4]) {
      if (m[4] === '*') state.skip = true;
      else if (m[4] === '~') bytes.push(0x20);
      else if ('\\{}'.includes(m[4])) bytes.push(m[4].charCodeAt(0));
    } else if (m[6]) {
      const text = m[6].slice(drop);
      drop = Math.max(0, drop - m[6].length);
      for (let i = 0; i < text.length; i++) bytes.push(text.charCodeAt(i));
    }
  }
  flush();
  return [out.join(''), ...notes].join('\n');
}

const WORD_STREAM = Buffer.from('WordDocument', 'utf16le');

/** What a file is whose text is not read. */
export function unreadKind(data: Buffer): string {
  const head = data.toString('latin1', 0, 1024);
  if (head.includes('%PDF')) return 'a PDF with a password or damaged';
  if (isCompoundFile(data)) return data.includes(WORD_STREAM) ? 'an old Word document with a password, or older than Word 97' : 'an old Office file, perhaps with a password';
  if (/^(?:\xff\xd8|\x89PNG|GIF8|BM|II\*|MM\0)/.test(head)) return 'a picture';
  return 'of a kind the server does not read';
}

/** Text of the file, recognised by its content (names lie), or null for a kind that is not read (a picture, a file with a password); "" when there is none, as in a scan. */
export function fileText(data: Buffer): string | null {
  const head = data.toString('latin1', 0, 512);
  let text: string | null = null;
  // Rows of a spreadsheet are ready lines: an empty cell at the beginning counts.
  let rows: string | null = null;
  if (head.startsWith('PK')) {
    text = docx(data);
    if (text === null) rows = xlsx(data);
  }
  else if (head.includes('%PDF')) text = pdf(data);
  else if (isCompoundFile(data) && data.includes(WORD_STREAM)) text = doc(data);
  else if (isCompoundFile(data) || head.startsWith('\x09\x08')) rows = xls(data);
  else if (head.startsWith('{\\rt')) text = rtf(data);
  else if (head.startsWith('<?xml') && data.includes('<w:body>')) text = word(/<w:body>[\s\S]*<\/w:body>/.exec(data.toString('utf8'))?.[0] ?? '');
  else if (/<html|<!doctype html|<body|<table/i.test(head)) text = html(data);
  if (text === null) return rows;
  return text
    .split('\n')
    .map((l) => l.replace(/[^\S\n]+/g, ' ').replace(/^[\s|]+|[\s|]+$/g, ''))
    .filter(Boolean)
    .join('\n');
}
