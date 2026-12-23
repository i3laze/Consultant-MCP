/** Text of an old Word document (.doc, Word 97 to 2003). The file is a compound file: the stream "WordDocument" holds the text in pieces, "0Table" or "1Table" the list of them. */
import { streams } from './compound.js';
import { CELL } from './sheet.js';

const CP1251 = new TextDecoder('windows-1251');
const MAGIC = 0xa5ec;
/** First version of the format with a table stream: Word 97. */
const WORD_97 = 101;
const ENCRYPTED = 0x0100;
const TABLE_1 = 0x0200;
/** Property "this paragraph ends a row of a table", switched on. */
const ROW_END = Buffer.from([0x17, 0x24, 1]);
const PAGE = 512;

interface Piece {
  from: number;
  to: number;
  /** Place of its first character in the stream. */
  at: number;
  wide: boolean;
}

/** Places in the stream after which a row of a table ends. */
function rowEnds(main: Buffer, table: Buffer): Set<number> {
  const out = new Set<number>();
  const at = main.readUInt32LE(0x102);
  const count = Math.floor((main.readUInt32LE(0x106) - 4) / 8);
  for (let i = 0; i < count; i++) {
    const from = table.readUInt32LE(at + (count + 1) * 4 + i * 4) * PAGE;
    const page = main.subarray(from, from + PAGE);
    if (page.length < PAGE) continue;
    const runs = page[PAGE - 1];
    for (let r = 0; r < runs; r++) {
      const offset = page[(runs + 1) * 4 + r * 13] * 2;
      if (!offset) continue;
      const [start, size] = page[offset] ? [offset + 1, page[offset] * 2 - 1] : [offset + 2, page[offset + 1] * 2];
      if (page.subarray(start + 2, start + size).includes(ROW_END)) out.add(page.readUInt32LE((r + 1) * 4));
    }
  }
  return out;
}

/** One line per paragraph or table row, or null for a file that is not read (a password, an older format, damage). */
export function doc(data: Buffer): string | null {
  try {
    const files = streams(data);
    const main = files.get('WordDocument')?.();
    if (!main || main.readUInt16LE(0) !== MAGIC || main.readUInt16LE(2) < WORD_97) return null;
    const flags = main.readUInt16LE(10);
    const table = files.get(flags & TABLE_1 ? '1Table' : '0Table')?.();
    if (flags & ENCRYPTED || !table) return null;
    const length = main.readUInt32LE(0x4c);
    let at = main.readUInt32LE(0x1a2);
    // Properties of paragraphs come before the list of pieces.
    while (table[at] === 1) at += 3 + table.readUInt16LE(at + 1);
    if (table[at] !== 2) return null;
    const count = Math.floor((table.readUInt32LE(at + 1) - 4) / 12);
    at += 5;
    const pieces: Piece[] = [];
    for (let i = 0; i < count; i++) {
      const place = table.readUInt32LE(at + (count + 1) * 4 + i * 8 + 2);
      const narrow = (place & 0x40000000) !== 0;
      pieces.push({ from: table.readUInt32LE(at + i * 4), to: table.readUInt32LE(at + i * 4 + 4), at: narrow ? (place & 0x3fffffff) >>> 1 : place, wide: !narrow });
    }
    const ends = rowEnds(main, table);
    let out = '';
    // Of a field only the result is text: \x13 instruction \x14 result \x15.
    const fields: boolean[] = [];
    for (const p of pieces) {
      const step = p.wide ? 2 : 1;
      const count = Math.max(0, Math.min(p.to, length) - p.from);
      const bytes = main.subarray(p.at, p.at + count * step);
      const text = p.wide ? bytes.toString('utf16le') : CP1251.decode(bytes);
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '\x13') fields.push(true);
        else if (c === '\x14') fields[fields.length - 1] = false;
        else if (c === '\x15') fields.pop();
        else if (fields.includes(true)) continue;
        else if (c === '\x07') out += ends.has(p.at + (i + 1) * step) ? '\n' : CELL;
        else if (c === '\r' || c === '\x0b' || c === '\x0c') out += '\n';
        else if (c === '\x1e') out += '-';
        else if (c >= ' ' || c === '\t') out += c;
      }
    }
    return out;
  } catch {
    return null;
  }
}
