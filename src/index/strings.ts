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
  const section = readSections(file).find((s) => s.field === field);
  if (!section) return [];
  const buf = file.read(section.start, section.end - section.start);
  const out: { value: string; ids: number[] }[] = [];
  let p = 0;
  while (p < buf.length) {
    const len = buf.readUInt32LE(p + 2);
    const end = p + len;
    if (buf.readUInt16LE(p) !== PAGE || len < 26 || end > buf.length) {
      throw new Error(`${file.path}: field ${field} is not a string section`);
    }
    // A section may end with a page of another layout (per-word postings of the same values); it is not needed here.
    if (buf.readUInt16LE(p + 18) !== 0x141) {
      p = end;
      continue;
    }
    let i = p + 18 + HEADER;
    let key = Buffer.alloc(0);
    while (i < end) {
      const ids: number[] = [];
      i = readList(buf, i, ids);
      const prefix = buf[i++];
      const stop = buf.indexOf(0, i);
      if (stop < 0 || stop >= end || prefix > key.length) throw new Error(`${file.path}: field ${field} has a damaged key`);
      key = Buffer.concat([key.subarray(0, prefix), buf.subarray(i, stop)]);
      i = stop + 1;
      out.push({ value: decodeValue(key), ids });
    }
    p = end;
  }
  return out;
}

const RUSSIAN = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ';

/** Decode a requisite key to text, preserving letter case. */
export function decodeValue(key: Buffer): string {
  let s = '';
  for (const b of key) {
    if (b < 0x42) s += String.fromCharCode(b);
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
