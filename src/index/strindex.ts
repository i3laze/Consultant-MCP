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
    const stamp = `${this.file.stamp()}@${this.start}`;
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
        if (key) {
          offsets.push(p);
          lengths.push(len);
          firstKeys.push(key);
        }
      }
      p += len;
    }
    this.table = { stamp, offsets: Float64Array.from(offsets), lengths: Uint32Array.from(lengths), firstKeys: PackedKeys.pack(firstKeys) };
    saveTable(this.file.path, this.cacheTag, stamp, this.table);
    return this.table;
  }

  /**
   * Runs of pages in ascending order of first key. A section may hold several such runs one after another
   * (BELAW's numbers: 24 pages, then 10 more starting again from the least keys), each searched on its own.
   */
  private runs(t: Table): [number, number][] {
    if (this.runsOf === t) return this.runList;
    const out: [number, number][] = [];
    let from = 0;
    for (let n = 1; n <= t.firstKeys.length; n++) {
      if (n === t.firstKeys.length || Buffer.compare(t.firstKeys.at(n), t.firstKeys.at(n - 1)) < 0) {
        out.push([from, n]);
        from = n;
      }
    }
    this.runsOf = t;
    this.runList = out;
    return out;
  }

  private runsOf: Table | undefined;
  private runList: [number, number][] = [];

  /** Entries whose key lies in [low, high] (byte order), in no particular order. */
  *range(low: Buffer, high: Buffer): Generator<{ key: Buffer; ids: number[] }> {
    const t = this.pages();
    for (const [from, to] of this.runs(t)) yield* this.rangeInRun(t, from, to, low, high);
  }

  private *rangeInRun(t: Table, from: number, to: number, low: Buffer, high: Buffer): Generator<{ key: Buffer; ids: number[] }> {
    let lo = from;
    let hi = to;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (Buffer.compare(t.firstKeys.at(mid), low) < 0) lo = mid + 1;
      else hi = mid;
    }
    for (let n = lo; n < to; n++) {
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
      const i = readList(buf, 18 + HEADER, []);
      if (buf[i] !== 0) return undefined;
      const stop = buf.indexOf(0, i + 1);
      if (stop > i) return Buffer.from(buf.subarray(i + 1, stop));
    } catch {
      // the first id list runs past the bytes read: read the page whole
    }
    if (size === len) return undefined;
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
