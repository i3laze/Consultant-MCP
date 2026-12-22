import type { DataFile } from '../format/file.js';
import { PackedKeys } from './packedkeys.js';
import { HEADER } from '../format/records.js';
import { readList } from './pages.js';
import { PAGE } from './sections.js';
import { loadTable, saveTable } from './tablecache.js';

/** A block continuing a page's last id list; see strings.ts. */
const OVERFLOW = 0x813b;
/** Data record of a page whose entries are whole string values. */
const VALUES = 0x141;
/** Up to this many pages the least key of each is read too, to find where the values end. */
const SMALL_SECTION = 64;
/** Bytes read to find a page's first key; a page whose first id list is longer is read whole. */
const FIRST_ENTRY_BYTES = 4096;

interface Table {
  stamp: string;
  offsets: Float64Array;
  lengths: Uint32Array;
  /** First key of every value page: the page's greatest, as keys inside a page descend. */
  firstKeys: PackedKeys;
}

/**
 * A string section ([id list][shared prefix length][key suffix][0] entries on 0x141 pages) looked up by key
 * instead of read through. Pages ascend by their first key and keys descend inside a page, so the pages that can
 * hold a key range are found by binary search over the first keys. The page table is built once (one small read
 * per page) and kept on disk beside the other page tables.
 *
 * After the values, a section of document numbers holds a second list, of parts of numbers ("000698"), whose ids are
 * not document ids (KSOJF: up to 647414 in a bank of 10 000 documents). It starts again from the least keys, which
 * the values never do: the table ends there.
 */
export class StringSection {
  private table: Table | undefined;

  constructor(
    readonly file: DataFile,
    readonly start: number,
    readonly end: number,
    /** Number used to name the page table in the cache: unique per section of this file. */
    readonly cacheTag: number,
  ) {}

  private pages(): Table {
    // "v2" tells these tables from cached ones of another make-up (with the parts of numbers, or with pages missing).
    const stamp = `${this.file.stamp()}@${this.start}v2`;
    if (this.table?.stamp === stamp) return this.table;
    const stored = loadTable(this.file.path, this.cacheTag, stamp);
    if (stored) return (this.table = { stamp, ...stored });
    const offsets: number[] = [];
    const lengths: number[] = [];
    const firstKeys: Buffer[] = [];
    for (let p = this.start; p < this.end; ) {
      const head = this.file.readUpTo(p, 26);
      const len = head.length === 26 ? head.readUInt32LE(2) : 0;
      const tag = head.length === 26 ? head.readUInt16LE(0) : 0;
      if ((tag !== PAGE && tag !== OVERFLOW) || len < 26 || p + len > this.end) {
        throw new Error(`${this.file.path}: unexpected record at ${p} in a string section`);
      }
      if (tag === PAGE && head.readUInt16LE(18) === VALUES) {
        const key = firstKey(this.file, p, len);
        // The list after the values: in the merged dictionary its pages have another layout, with no key to read.
        if (!key || (firstKeys.length && Buffer.compare(key, firstKeys[firstKeys.length - 1]) < 0)) break;
        offsets.push(p);
        lengths.push(len);
        firstKeys.push(key);
      }
      p += len;
    }
    // In a section of a few pages the parts of numbers may start with a page whose greatest key is above the values.
    if (firstKeys.length <= SMALL_SECTION) {
      for (let n = 1; n < firstKeys.length; n++) {
        let least: Buffer | undefined;
        for (const e of pageEntries(this.file.read(offsets[n], lengths[n]))) least = e.key;
        if (least && Buffer.compare(least, firstKeys[n - 1]) < 0) {
          for (const list of [offsets, lengths, firstKeys]) list.length = n;
          break;
        }
      }
    }
    this.table = { stamp, offsets: Float64Array.from(offsets), lengths: Uint32Array.from(lengths), firstKeys: PackedKeys.pack(firstKeys) };
    saveTable(this.file.path, this.cacheTag, stamp, this.table);
    return this.table;
  }

  /** Number of value pages. */
  get pageCount(): number {
    return this.pages().offsets.length;
  }

  /** Entries of value page `n`, greatest key first. */
  page(n: number): { key: Buffer; ids: number[] }[] {
    const t = this.pages();
    return [...pageEntries(this.file.read(t.offsets[n], t.lengths[n]))];
  }

  /** Where the values end and the list of their words begins. */
  valuesEnd(): number {
    const t = this.pages();
    const last = t.offsets.length - 1;
    return last < 0 ? this.start : t.offsets[last] + t.lengths[last];
  }

  /** Entries whose key lies in [low, high] (byte order), in no particular order. */
  *range(low: Buffer, high: Buffer): Generator<{ key: Buffer; ids: number[] }> {
    const t = this.pages();
    let lo = 0;
    let hi = t.firstKeys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (Buffer.compare(t.firstKeys.at(mid), low) < 0) lo = mid + 1;
      else hi = mid;
    }
    for (let n = lo; n < t.firstKeys.length; n++) {
      const buf = this.file.read(t.offsets[n], t.lengths[n]);
      let least: Buffer | undefined;
      for (const e of pageEntries(buf)) {
        least = e.key;
        if (Buffer.compare(e.key, low) >= 0 && Buffer.compare(e.key, high) <= 0) yield e;
      }
      // A value listed in several entries can run on to the next page, where it is the least key (keys descend
      // inside a page). Later pages hold no key below this page's least, so stop once that is above the range.
      if (!least || Buffer.compare(least, high) > 0) break;
    }
  }
}

function firstKey(file: DataFile, at: number, len: number): Buffer | undefined {
  for (const size of [Math.min(len, FIRST_ENTRY_BYTES), len]) {
    const buf = file.read(at, size);
    try {
      // An id list longer than the bytes read ends in an error or past the buffer: then the page is read whole.
      const i = readList(buf, 18 + HEADER, []);
      const stop = i < size && buf[i] === 0 ? buf.indexOf(0, i + 1) : -1;
      if (stop > i) return Buffer.from(buf.subarray(i + 1, stop));
    } catch {
      // read the page whole
    }
  }
  return undefined;
}

/** The entries of one value page, keys rebuilt from their shared prefixes. */
export function* pageEntries(buf: Buffer): Generator<{ key: Buffer; ids: number[] }> {
  let i = 18 + HEADER;
  let key = Buffer.alloc(0);
  while (i < buf.length) {
    const ids: number[] = [];
    i = readList(buf, i, ids);
    const prefix = buf[i++];
    const stop = buf.indexOf(0, i);
    if (stop < 0 || prefix > key.length) throw new Error('damaged key in a string section');
    key = Buffer.concat([key.subarray(0, prefix), buf.subarray(i, stop)]);
    i = stop + 1;
    yield { key, ids };
  }
}
