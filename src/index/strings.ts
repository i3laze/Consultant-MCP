import { DataFile } from '../format/file.js';
import { PAGE, readSections } from './sections.js';
import { pageEntries } from './strindex.js';

/**
 * Sections of the requisites index (NX1) keyed by a whole string value:
 * document number, kind, issuing authority, and so on.
 *
 * Page body: one small record, then the data record 0x141 with entries
 * [delta-coded id list][shared prefix length][key suffix][0].
 *
 * Key bytes: digits 0x42..0x4b; Latin from 0x4c and Russian from 0x80 in
 * steps of 2, where an odd byte is the lower-case letter; punctuation is
 * below 0x42 (see punctuationByte).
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
  let greatest: Buffer | undefined;
  while (p < section.end) {
    const head = file.readUpTo(p, 26);
    const len = head.length === 26 ? head.readUInt32LE(2) : 0;
    const end = p + len;
    // 0x813b blocks between pages carry the rest of a very long id list (court banks: ARB, MARB, SOCN). All of
    // them are among the parts of numbers after the values, so nothing of the values is lost.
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
    const page = [...pageEntries(file.read(p, len))];
    // Keys that start again from the least: parts of numbers, whose ids are not documents (see StringSection).
    if (greatest && page.some((e) => Buffer.compare(e.key, greatest!) < 0)) return;
    if (page.length) greatest = page[0].key;
    for (const e of page) yield { value: decodeValue(e.key), ids: e.ids };
    p = end;
  }
}

/** A block continuing a page's last id list (see stringEntries). */
const OVERFLOW = 0x813b;

const RUSSIAN = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ';

/**
 * Key byte of a punctuation character, or undefined when keys cannot hold it. Digits and letters are moved up, and
 * the ASCII punctuation above the digits is moved down into the gap: ":".."@" to 0x30..0x36, "[".."`" to 0x37..0x3c,
 * "{".."~" to 0x3d..0x40. Read from cards: "04-1-02/592@" ends in 0x36, "8Г-13513/2026[88-16381/2026]" has 0x37 and
 * 0x39, "05-1-08\12840" has 0x38, "7-73/2026(7-1150/2025;)" has 0x31, "…2025;)~М-630/2025" has 0x40.
 */
function punctuationByte(code: number): number | undefined {
  if (code < 0x30) return code;
  if (code >= 0x3a && code <= 0x40) return code - 0x0a;
  if (code >= 0x5b && code <= 0x60) return code - 0x24;
  if (code >= 0x7b && code <= 0x7e) return code - 0x3e;
  return undefined;
}

function punctuationOf(byte: number): string {
  if (byte < 0x30) return String.fromCharCode(byte);
  return String.fromCharCode(byte + (byte <= 0x36 ? 0x0a : byte <= 0x3c ? 0x24 : 0x3e));
}

/** At most this many spellings of a value are looked up one by one. */
const MAX_VARIANTS = 64;

/**
 * Keys of every spelling of a value - letter case, Ё for Е - to look each up exactly; undefined when
 * there are too many or a character cannot be stored in a key.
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
  const mark = punctuationByte(code);
  return mark === undefined ? undefined : [mark];
}

/** Decode a requisite key to text, preserving letter case. */
export function decodeValue(key: Buffer): string {
  let s = '';
  for (const b of key) {
    if (b < 0x42) s += punctuationOf(b);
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
