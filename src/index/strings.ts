import { DataFile } from '../format/file.js';
import { HEADER } from '../format/records.js';
import { PAGE, readSections } from './sections.js';
import { readList } from './pages.js';

/**
 * Sections of the requisites index (NX1) keyed by a whole string value:
 * document number, kind, issuing authority, and so on.
 *
 * Page body: one small record, then the data record 0x141 with entries
 * [delta-coded id list][shared prefix length][key suffix][0].
 *
 * Key bytes: digits 0x42..0x4b; Latin from 0x4c and Russian from 0x80 in
 * steps of 2, where an odd byte is the lower-case letter; anything below
 * 0x42 is plain ASCII punctuation.
 */
export function readStringSection(file: DataFile, field: number): { value: string; ids: number[] }[] {
  return [...stringEntries(file, field)];
}

/**
 * The entries of a string section one by one, read a page at a time: a field with a value per document
 * (numbers of court cases) has millions of them, too many to hold.
 */
export function* stringEntries(file: DataFile, field: number): Generator<{ value: string; ids: number[] }> {
  const section = readSections(file).find((s) => s.field === field);
  if (!section) return;
  let p = section.start;
  while (p < section.end) {
    const head = file.readUpTo(p, 26);
    const len = head.length === 26 ? head.readUInt32LE(2) : 0;
    const end = p + len;
    // 0x813b blocks between pages carry the rest of the id list of a value with very many documents (court
    // banks: ARB, MARB, SOCN); the value and its first ids are on the page before. Skipped: the rest is lost.
    if (head.length === 26 && head.readUInt16LE(0) === OVERFLOW && len >= 26 && end <= section.end) {
      p = end;
      continue;
    }
    if (head.length < 26 || head.readUInt16LE(0) !== PAGE || len < 26 || end > section.end) {
      throw new Error(`${file.path}: field ${field} is not a string section`);
    }
    // A section may end with a page of another layout (per-word postings of the same values); it is not needed here.
    if (head.readUInt16LE(18) !== 0x141) {
      p = end;
      continue;
    }
    const buf = file.read(p, len);
    let i = 18 + HEADER;
    let key = Buffer.alloc(0);
    while (i < len) {
      const ids: number[] = [];
      i = readList(buf, i, ids);
      const prefix = buf[i++];
      const stop = buf.indexOf(0, i);
      if (stop < 0 || stop >= len || prefix > key.length) throw new Error(`${file.path}: field ${field} has a damaged key`);
      key = Buffer.concat([key.subarray(0, prefix), buf.subarray(i, stop)]);
      i = stop + 1;
      yield { value: decodeValue(key), ids };
    }
    p = end;
  }
}

/** A block continuing a page's last id list (see stringEntries). */
const OVERFLOW = 0x813b;

const RUSSIAN = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ';

/**
 * Punctuation some banks store in the byte range freed by moving digits to 0x42..0x4b. Read from document cards:
 * LAW "04-1-02/592@" ends in 0x36, KSOJ001 "7У-10459/2020(77-2361/2020)" has 0x37 and 0x39, BELAW "05-1-08\12840"
 * has 0x38, LAW "ISO/IEC 17025:2017" has 0x30. Other banks keep the same characters as plain ASCII.
 */
const MARKERS: Record<number, string> = { 0x30: ':', 0x36: '@', 0x37: '(', 0x38: '\\', 0x39: ')' };
const MARKER_OF: Record<string, number> = Object.fromEntries(Object.entries(MARKERS).map(([b, ch]) => [ch, Number(b)]));

/** At most this many spellings of a value are looked up one by one. */
const MAX_VARIANTS = 64;

/**
 * Keys of every spelling of a value - letter case, Ё for Е, punctuation as ASCII or as a marker byte - to look
 * each up exactly; undefined when there are too many or a character cannot be stored in a key.
 * Numbers have few letters: "А40-1000/2020" has 2 spellings.
 */
export function caseVariants(value: string): Buffer[] | undefined {
  let spellings: number[][] = [[]];
  for (const ch of value.toUpperCase()) {
    const options = byteOptions(ch);
    if (!options) return undefined;
    spellings = spellings.flatMap((s) => options.map((o) => [...s, o]));
    if (spellings.length > MAX_VARIANTS) return undefined;
  }
  return spellings.map((s) => Buffer.from(s));
}

/** Bytes a key may hold for one (upper-case) character. */
function byteOptions(ch: string): number[] | undefined {
  const code = ch.charCodeAt(0);
  if (ch >= '0' && ch <= '9') return [0x42 + code - 48];
  if (ch >= 'A' && ch <= 'Z') return [0x4c + 2 * (code - 65), 0x4d + 2 * (code - 65)];
  const r = RUSSIAN.indexOf(ch);
  if (r >= 0) {
    const options = [0x80 + 2 * r, 0x81 + 2 * r];
    return ch === 'Е' ? [...options, ...byteOptions('Ё')!] : options;
  }
  const marker = MARKER_OF[ch];
  if (code < 0x42) return marker === undefined ? [code] : [code, marker];
  return marker === undefined ? undefined : [marker];
}

/** Decode a requisite key to text, preserving letter case. */
export function decodeValue(key: Buffer): string {
  let s = '';
  for (const b of key) {
    if (MARKERS[b]) s += MARKERS[b];
    else if (b < 0x42) s += String.fromCharCode(b);
    else if (b <= 0x4b) s += String(b - 0x42);
    else if (b < 0x80) {
      const ch = String.fromCharCode(65 + ((b - 0x4c) >> 1));
      s += b & 1 ? ch.toLowerCase() : ch;
    } else {
      const ch = RUSSIAN[(b - 0x80) >> 1] ?? '?';
      s += b & 1 ? ch.toLowerCase() : ch;
    }
  }
  return s;
}
