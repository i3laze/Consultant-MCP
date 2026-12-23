/** Text of an old Excel workbook (.xls, Excel 5 to 2003): one line per row. The file is a compound file whose stream "Workbook" is a list of records. */

import { type Sheet, shapeOf, sheetsText, shown } from './sheet.js';

const CFB = 'd0cf11e0a1b11ae1';
/** A row of a sheet is numbered with two bytes, so more cells than this is a damaged file. */
const MAX_CELLS = 5_000_000;

export const isCompoundFile = (data: Buffer): boolean => data.length > 512 && data.toString('hex', 0, 8) === CFB;

/** Streams of a compound file by name. */
function streams(data: Buffer): Map<string, () => Buffer> {
  const size = 1 << data.readUInt16LE(30);
  const miniSize = 1 << data.readUInt16LE(32);
  if (size < 512 || size > 4096 || miniSize > size) throw new Error('not a compound file');
  const cutoff = data.readUInt32LE(56);
  const sector = (n: number): Buffer => data.subarray((n + 1) * size, (n + 2) * size);
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) fatSectors.push(data.readUInt32LE(76 + i * 4));
  for (let next = data.readUInt32LE(68), n = data.readUInt32LE(72); n > 0 && next < 0xfffffffa; n--) {
    const s = sector(next);
    if (s.length < size) break;
    for (let i = 0; i < size - 4; i += 4) fatSectors.push(s.readUInt32LE(i));
    next = s.readUInt32LE(size - 4);
  }
  const fat = Buffer.concat(fatSectors.filter((n) => n < 0xfffffffa).map(sector));
  const chain = (table: Buffer, first: number, part: (n: number) => Buffer): Buffer => {
    const parts: Buffer[] = [];
    // No chain is longer than the table: a longer one goes in a circle.
    for (let n = first, left = table.length / 4; n < 0xfffffffa && left > 0; left--) {
      parts.push(part(n));
      n = n * 4 + 4 <= table.length ? table.readUInt32LE(n * 4) : 0xfffffffe;
    }
    return Buffer.concat(parts);
  };
  const directory = chain(fat, data.readUInt32LE(48), sector);
  const miniFat = chain(fat, data.readUInt32LE(60), sector);
  const out = new Map<string, () => Buffer>();
  let mini: Buffer | undefined;
  const root = directory.length >= 128 ? directory.readUInt32LE(116) : 0xfffffffe;
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    if (directory[at + 66] !== 2) continue;
    const name = directory.toString('utf16le', at, at + Math.max(0, Math.min(64, directory.readUInt16LE(at + 64)) - 2));
    const first = directory.readUInt32LE(at + 116);
    const length = directory.readUInt32LE(at + 120);
    if (out.has(name)) continue;
    out.set(name, () => {
      if (length >= cutoff) return chain(fat, first, sector).subarray(0, length);
      const whole = (mini ??= chain(fat, root, sector));
      return chain(miniFat, first, (n) => whole.subarray(n * miniSize, (n + 1) * miniSize)).subarray(0, length);
    });
  }
  return out;
}

const CP1251 = new TextDecoder('windows-1251');

/** Reads through a record and the CONTINUE records after it. */
class Parts {
  private part = 0;
  private at = 0;
  constructor(private readonly parts: Buffer[]) {}
  get ended(): boolean {
    this.settle();
    return this.part >= this.parts.length;
  }
  private settle(): void {
    while (this.part < this.parts.length && this.at >= this.parts[this.part].length) {
      this.part++;
      this.at = 0;
    }
  }
  u8(): number {
    this.settle();
    return this.parts[this.part]?.[this.at++] ?? 0;
  }
  u16(): number {
    return this.u8() | (this.u8() << 8);
  }
  u32(): number {
    return this.u16() + this.u16() * 65536;
  }
  skip(n: number): void {
    while (n > 0 && !this.ended) {
      const step = Math.min(n, this.parts[this.part].length - this.at);
      this.at += step;
      n -= step;
    }
  }
  /** Characters of a string: a part that begins inside of them starts with their width anew. */
  chars(count: number, wide: boolean): string {
    let out = '';
    while (count > 0) {
      if (this.at >= (this.parts[this.part]?.length ?? 0)) {
        this.settle();
        if (this.part >= this.parts.length) break;
        wide = (this.u8() & 1) === 1;
      }
      const body = this.parts[this.part];
      const n = Math.min(count, Math.floor((body.length - this.at) / (wide ? 2 : 1)));
      if (n <= 0) {
        this.at = body.length;
        continue;
      }
      out += body.toString(wide ? 'utf16le' : 'latin1', this.at, this.at + n * (wide ? 2 : 1));
      this.at += n * (wide ? 2 : 1);
      count -= n;
    }
    return out;
  }
  /** A string with its flags, formatting runs and phonetic data. */
  text(count: number): string {
    const flags = this.u8();
    const runs = flags & 8 ? this.u16() : 0;
    const extra = flags & 4 ? this.u32() : 0;
    const out = this.chars(count, (flags & 1) === 1);
    this.skip(runs * 4 + extra);
    return out;
  }
}

interface Rec {
  id: number;
  body: Buffer;
  /** Where the next record starts. */
  next: number;
}

function record(book: Buffer, at: number): Rec | undefined {
  if (at + 4 > book.length) return undefined;
  const next = at + 4 + book.readUInt16LE(at + 2);
  return next > book.length ? undefined : { id: book.readUInt16LE(at), body: book.subarray(at + 4, next), next };
}

const CONTINUE = 0x3c;
/** The record with those that continue it. */
function continued(book: Buffer, rec: Rec): Parts {
  const parts = [rec.body];
  for (let r = record(book, rec.next); r?.id === CONTINUE; r = record(book, r.next)) parts.push(r.body);
  return new Parts(parts);
}

/** A number packed into four bytes. */
function rk(n: number): number {
  let value: number;
  if (n & 2) value = n >> 2;
  else {
    const b = Buffer.alloc(8);
    b.writeInt32LE(n & ~3, 4);
    value = b.readDoubleLE(0);
  }
  return n & 1 ? value / 100 : value;
}

/** Text of the workbook, or null when it is none, is protected by a password, damaged or older than Excel 5. */
export function xls(data: Buffer): string | null {
  try {
    return workbook(data);
  } catch {
    return null;
  }
}

function workbook(data: Buffer): string | null {
  let book: Buffer | undefined;
  if (isCompoundFile(data)) {
    const found = streams(data);
    book = (found.get('Workbook') ?? found.get('WORKBOOK') ?? found.get('Book') ?? found.get('BOOK'))?.();
  } else book = data;
  const first = book && record(book, 0);
  if (!book || first?.id !== 0x809 || first.body.length < 4) return null;
  const unicode = first.body.readUInt16LE(0) === 0x600;
  if (!unicode && first.body.readUInt16LE(0) !== 0x500) return null;

  const strings: string[] = [];
  const formats = new Map<number, string>();
  const formatIds: number[] = [];
  const sheets: { name: string; at: number; hidden: boolean }[] = [];
  let from1904 = false;
  const string8 = (body: Buffer, at: number, length: number): string => (unicode ? new Parts([body.subarray(at)]).text(length) : CP1251.decode(body.subarray(at, at + length)));
  for (let r = record(book, first.next); r && r.id !== 0x0a; r = record(book, r.next)) {
    const b = r.body;
    if (r.id === 0x2f) return null;
    if (r.id === 0x22 && b.length >= 2) from1904 = b[0] === 1;
    else if (r.id === 0x85 && b.length >= 8) {
      if (b[5] === 0) sheets.push({ at: b.readUInt32LE(0), hidden: (b[4] & 3) !== 0, name: string8(b, 7, b[6]) });
    } else if (r.id === 0x41e && b.length >= 4) formats.set(b.readUInt16LE(0), unicode ? string8(b, 4, b.readUInt16LE(2)) : string8(b, 3, b[2]));
    else if (r.id === 0xe0 && b.length >= 4) formatIds.push(b.readUInt16LE(2));
    else if (r.id === 0xfc) {
      const parts = continued(book, r);
      parts.u32();
      for (let n = parts.u32(); n > 0 && !parts.ended; n--) strings.push(parts.text(parts.u16()));
    }
  }
  const shapes = formatIds.map((id) => shapeOf(id, formats.get(id)));

  const read: Sheet[] = [];
  let cells = 0;
  for (const sheet of sheets) {
    const rows: Sheet['rows'] = new Map();
    read.push({ name: `${sheet.name}${sheet.hidden ? ' (скрытый лист)' : ''}`, rows });
    const put = (row: number, column: number, text: string | undefined): void => {
      const clean = text?.replace(/\s+/g, ' ').trim();
      if (!clean || ++cells > MAX_CELLS) return;
      const line = rows.get(row);
      if (line) line.push([column, clean]);
      else rows.set(row, [[column, clean]]);
    };
    // The text a formula gave follows the formula.
    let formula: [number, number] | undefined;
    const start = record(book, sheet.at);
    if (start?.id !== 0x809) continue;
    let depth = 1;
    for (let r = record(book, start.next); r && depth > 0; r = record(book, r.next)) {
      const b = r.body;
      // A chart inside of the sheet is a list of its own.
      if (r.id === 0x809) depth++;
      else if (r.id === 0x0a) depth--;
      if (depth !== 1 || b.length < 2) continue;
      if (r.id === 0x207) {
        if (formula) put(...formula, unicode ? ((p) => p.text(p.u16()))(continued(book, r)) : string8(b, 2, b.readUInt16LE(0)));
        formula = undefined;
        continue;
      }
      if (b.length < 8) continue;
      const row = b.readUInt16LE(0);
      const column = b.readUInt16LE(2);
      const shape = shapes[b.readUInt16LE(4)];
      if (r.id === 0xfd && b.length >= 10) put(row, column, strings[b.readUInt32LE(6)]);
      else if (r.id === 0x203 && b.length >= 14) put(row, column, shown(b.readDoubleLE(6), shape, from1904));
      else if (r.id === 0x27e && b.length >= 10) put(row, column, shown(rk(b.readInt32LE(6)), shape, from1904));
      else if (r.id === 0xbd) {
        for (let at = 4, c = column; at + 6 <= b.length - 2; at += 6, c++) put(row, c, shown(rk(b.readInt32LE(at + 2)), shapes[b.readUInt16LE(at)], from1904));
      } else if (r.id === 0x204 || r.id === 0xd6) put(row, column, string8(b, 8, b.readUInt16LE(6)));
      else if (r.id === 0x205) {
        if (b[7] === 0) put(row, column, b[6] ? 'ИСТИНА' : 'ЛОЖЬ');
      } else if (r.id === 0x06 && b.length >= 14) {
        formula = undefined;
        if (b.readUInt16LE(12) !== 0xffff) put(row, column, shown(b.readDoubleLE(6), shape, from1904));
        else if (b[6] === 0) formula = [row, column];
        else if (b[6] === 1) put(row, column, b[8] ? 'ИСТИНА' : 'ЛОЖЬ');
      }
    }
  }
  return sheetsText(read);
}
