import * as zlib from 'node:zlib';
import type { DataFile } from '../format/file.js';
import { find, findAll, HEADER } from '../format/records.js';
import { PackedKeys } from './packedkeys.js';
import type { Section } from './sections.js';

/**
 * The page directory the program itself keeps for a section with text keys, in the file tail behind the pages.
 *
 * After the section's 0x149 descriptor:
 *   0x14c   first document of every page that continues the key of the page before it (absent when there is none)
 *   0x813c  one entry per page
 *   0x14a   separators: the least key of every page that does not continue the one before
 *
 * 0x813c and 0x14c hold a record 0x805a with
 *   0x5b    u32 number of entries
 *   0x5c    u16 entry size
 *   0x60    the entries; or
 *   0x61    pairs of 0x62 (sizes) and 0x63 (a zlib stream): the entries in parts
 *
 * An entry of five bytes: u16 number of keys on the page, then of the PREVIOUS page the u16 length and a byte whose
 * bit 1 says that this page continues its last key; the bits above are the high part of the length.
 *
 * Separators are front-coded like the keys of a page: shared prefix length, the rest, a zero byte. A separator is
 * above every key of the pages before and not above any key of its own page, and may be shorter than a real key.
 */
export interface PageDirectory {
  offsets: Float64Array;
  lengths: Uint32Array;
  /** Pages in runs: a page and those that continue its greatest key. First page of every run, then the page count. */
  runs: Uint32Array;
  /** One per run. */
  separators: PackedKeys;
}

const CONTINUES = 2;
const ENTRY = 5;
const MAX_RECORD = 256 * 1024 * 1024;

/** Undefined when the file has none, or it does not add up to the section exactly. */
export function readPageDirectory(file: DataFile, section: Section): PageDirectory | undefined {
  if (!section.pointer) return undefined;
  try {
    let table: Buffer | undefined;
    let keys: Buffer | undefined;
    const size = file.size;
    for (let p = section.pointer, k = 0; p + HEADER <= size && k < 12 && !(table && keys); k++) {
      const head = file.read(p, HEADER);
      const tag = head.readUInt16LE(0);
      const len = head.readUInt32LE(2);
      if ((k > 0 && tag === 0x149) || len < HEADER || len > MAX_RECORD || p + len > size) break;
      if (tag === 0x813c) {
        const read = pageEntries(file.read(p + HEADER, len - HEADER));
        table = read?.width === ENTRY ? read.entries : undefined;
      }
      if (tag === 0x14a) keys = file.read(p + HEADER, len - HEADER);
      p += len;
    }
    return table && keys && decode(table, keys, section);
  } catch {
    return undefined;
  }
}

function decode(table: Buffer, keys: Buffer, section: Section): PageDirectory | undefined {
  const count = table.length / ENTRY;
  if (!count || !Number.isInteger(count)) return undefined;
  const offsets = new Float64Array(count);
  const lengths = new Uint32Array(count);
  const runs: number[] = [0];
  let at = section.start;
  offsets[0] = at;
  for (let k = 1; k < count; k++) {
    const p = k * ENTRY;
    const flags = table[p + 4];
    const len = previousLength(table, p + ENTRY);
    if (len < HEADER) return undefined;
    lengths[k - 1] = len;
    at += len;
    offsets[k] = at;
    if (!(flags & CONTINUES)) runs.push(k);
  }
  // The length of the last page is not recorded: it is what is left of the section.
  if (at + HEADER >= section.end) return undefined;
  lengths[count - 1] = section.end - at;
  const separators = decodeSeparators(keys, runs.length);
  if (!separators) return undefined;
  runs.push(count);
  return { offsets, lengths, runs: Uint32Array.from(runs), separators };
}

function decodeSeparators(buf: Buffer, count: number): PackedKeys | undefined {
  const out: Buffer[] = [];
  let prev = Buffer.alloc(0);
  let p = 0;
  while (p < buf.length) {
    const prefix = buf[p++];
    const stop = buf.indexOf(0, p);
    if (stop < 0 || prefix > prev.length) return undefined;
    const key = Buffer.concat([prev.subarray(0, prefix), buf.subarray(p, stop)]);
    if (out.length && Buffer.compare(prev, key) >= 0) return undefined;
    out.push(key);
    prev = key;
    p = stop + 1;
  }
  return out.length === count ? PackedKeys.pack(out) : undefined;
}

/** Length of the page before, from the last three bytes of the entry that ends at `end`; the low two bits of the third are flags. */
export function previousLength(entries: Buffer, end: number): number {
  return entries.readUInt16LE(end - 3) + ((entries[end - 1] >> 2) << 16);
}

/** The entries of a 0x813c record (its body), unpacked: `count` of `width` bytes each. */
export function pageEntries(body: Buffer): { count: number; width: number; entries: Buffer } | undefined {
  const node = find(body, 0x805a)?.body;
  const count = node && find(node, 0x5b)?.body.readUInt32LE(0);
  const width = node && find(node, 0x5c)?.body.readUInt16LE(0);
  if (!count || !width) return undefined;
  const packed = find(node, 0x61);
  const entries = packed ? Buffer.concat(findAll(packed.body, 0x63).map((r) => zlib.inflateSync(r.body))) : find(node, 0x60)?.body;
  return entries?.length === count * width ? { count, width, entries } : undefined;
}
