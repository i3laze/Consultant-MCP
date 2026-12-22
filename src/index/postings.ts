import { DataFile } from '../format/file.js';
import { PackedKeys } from './packedkeys.js';
import { HEADER } from '../format/records.js';
import { PAGE, readSections, type Section } from './sections.js';
import { loadTable, openBlob, saveBlob, saveTable, type BlobFile } from './tablecache.js';
import { entries, layout, positionCounts, positions, readList, skipList, type Entry, type PageLayout } from './pages.js';

/** Bytes that cover the fixed records preceding the data record of a posting page. */
const PAGE_HEAD = 96;

interface PageTable {
  stamp: string;
  offsets: Float64Array;
  lengths: Uint32Array;
  /** First key of every page. Keys inside a page descend, so this is the page's greatest key. */
  firstKeys: PackedKeys;
  buildMs: number;
}

export interface Posting {
  /** Ascending document ids. */
  ids: number[];
  /** Word positions per document, parallel to `ids`; present only when requested. */
  positions?: number[][];
  pagesRead: number;
}

/**
 * One inverted-index section (e.g. field 134 of an NX2 file): key -> documents [-> positions].
 *
 * Pages are stored in ascending order of their first key, so a table of
 * (offset, first key) per page is enough to binary-search a key. A key with
 * more postings than fit on one page continues on the following pages, each
 * starting with the same key. The table is built on first use by reading the
 * head and the entry area of each page (not the positions, which are the bulk
 * of the file) and is rebuilt when the file changes.
 */
export class PostingIndex {
  private table: PageTable | undefined;
  private section: Section | undefined;
  private readonly dirs = new Map<string, ListDirectory>();
  private dirStamp = '';

  constructor(
    readonly file: DataFile,
    readonly field: number,
    /** Where the pages lie when they are only a part of a section; `field` then just names the table in the cache. */
    private readonly area?: Section,
  ) {}

  static open(path: string, field: number): PostingIndex {
    return new PostingIndex(new DataFile(path), field);
  }

  get pageCount(): number {
    return this.pages().offsets.length;
  }

  get buildMs(): number {
    return this.pages().buildMs;
  }

  private pages(): PageTable {
    const stamp = this.file.stamp();
    if (this.table?.stamp === stamp) return this.table;
    this.file.close();
    const t0 = performance.now();
    const stored = loadTable(this.file.path, this.field, stamp);
    if (stored) {
      this.table = { stamp, ...stored, buildMs: Math.round(performance.now() - t0) };
      return this.table;
    }
    const section = this.area ?? readSections(this.file).find((s) => s.field === this.field);
    if (!section) throw new Error(`${this.file.path}: no section for field ${this.field}`);
    this.section = section;

    const offsets: number[] = [];
    const lengths: number[] = [];
    const firstKeys: Buffer[] = [];
    const scratch: number[] = [];
    let at = section.start;
    while (at < section.end) {
      const head = this.file.readUpTo(at, PAGE_HEAD);
      const len = head.readUInt32LE(2);
      if (head.readUInt16LE(0) !== PAGE || len < 26 || at + len > section.end) {
        throw new Error(`${this.file.path}: unexpected page at ${at}`);
      }
      const entriesAt = entryAreaOffset(head);
      if (entriesAt === undefined) {
        // Some sections end with pages that list keys with empty document lists
        // (record 0x145 directly followed by the data record). They add nothing to a lookup.
        if (head.readUInt16LE(8) === 0x145 && head.readUInt16LE(18) === 0x141) {
          at += len;
          continue;
        }
        throw new Error(`${this.file.path}: page at ${at} is not a posting page`);
      }
      const tail = this.file.read(at + entriesAt, len - entriesAt);
      scratch.length = 0;
      let i = readList(tail, 0, scratch);
      if (tail[i++] !== 0) throw new Error(`${this.file.path}: first key of page at ${at} has a prefix`);
      const stop = tail.indexOf(0, i);
      offsets.push(at);
      lengths.push(len);
      firstKeys.push(Buffer.from(tail.subarray(i, stop)));
      at += len;
    }
    this.table = {
      stamp,
      offsets: Float64Array.from(offsets),
      lengths: Uint32Array.from(lengths),
      firstKeys: PackedKeys.pack(firstKeys),
      buildMs: Math.round(performance.now() - t0),
    };
    saveTable(this.file.path, this.field, stamp, this.table);
    return this.table;
  }

  /** Index of the first page whose first key is >= key (may equal pageCount). */
  private lowerBound(t: PageTable, key: Buffer): number {
    let lo = 0;
    let hi = t.firstKeys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (Buffer.compare(t.firstKeys.at(mid), key) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private readPage(t: PageTable, n: number): { page: Buffer; lay: PageLayout } {
    const page = this.file.read(t.offsets[n], t.lengths[n]);
    const lay = layout(page);
    if (!lay) throw new Error(`${this.file.path}: page ${n} is not a posting page`);
    return { page, lay };
  }

  /** Documents (and optionally word positions) for an exact key. With `want`, only those documents are returned. */
  lookup(key: Buffer, withPositions = false, want?: (id: number) => boolean): Posting {
    const t = this.pages();
    const first = this.lowerBound(t, key);
    const found = new Map<number, number[]>();
    const plain: number[] = [];
    let pagesRead = 0;
    // The key lives either on the pages that start with it, or as a later entry
    // on a page (or chain of pages) that starts with the next greater key.
    for (let n = first; n < t.firstKeys.length; n++) {
      if (n > first && Buffer.compare(t.firstKeys.at(n), t.firstKeys.at(first)) !== 0) break;
      const { page, lay } = this.readPage(t, n);
      pagesRead++;
      for (const e of entries(page, lay)) {
        const c = Buffer.compare(e.key, key);
        if (c < 0) break;
        if (c > 0) continue;
        const pos = withPositions ? positions(page, lay, e, want) : undefined;
        for (let k = 0; k < e.ids.length; k++) {
          const id = e.ids[k];
          if (want && !want(id)) continue;
          if (!pos) plain.push(id);
          else {
            const prev = found.get(id);
            found.set(id, prev ? mergeSorted(prev, pos[k]) : pos[k]);
          }
        }
      }
    }
    const ids = withPositions ? [...found.keys()].sort((a, b) => a - b) : sortedUnique(plain);
    return withPositions ? { ids, positions: ids.map((id) => found.get(id)!), pagesRead } : { ids, pagesRead };
  }

  /** Calls `into` with the number of positions of `key` in each wanted document (in parts when it is split over entries). */
  tally(key: Buffer, want: (id: number) => boolean, into: (id: number, count: number) => void): void {
    const t = this.pages();
    const first = this.lowerBound(t, key);
    for (let n = first; n < t.firstKeys.length; n++) {
      if (n > first && Buffer.compare(t.firstKeys.at(n), t.firstKeys.at(first)) !== 0) break;
      const { page, lay } = this.readPage(t, n);
      for (const e of entries(page, lay)) {
        const c = Buffer.compare(e.key, key);
        if (c < 0) break;
        if (c > 0 || e.ids.length === 0) continue;
        const counts = positionCounts(page, lay, e, want);
        for (let k = 0; k < e.ids.length; k++) if (counts[k]) into(e.ids[k], counts[k]);
      }
    }
  }

  /**
   * Keys starting with `prefix`, with the number of documents each occurs in.
   * Stops after `limit` distinct keys.
   */
  keysWithPrefix(prefix: Buffer, limit = 500): { key: Buffer; documents: number }[] {
    const t = this.pages();
    const counts = new Map<string, number>();
    const upper = Buffer.concat([prefix, Buffer.from([0xff])]);
    for (let n = this.lowerBound(t, prefix); n < t.firstKeys.length; n++) {
      const { page, lay } = this.readPage(t, n);
      for (const e of entries(page, lay)) {
        if (e.key.subarray(0, prefix.length).equals(prefix)) {
          const k = e.key.toString('latin1');
          counts.set(k, (counts.get(k) ?? 0) + e.ids.length);
        }
      }
      if (Buffer.compare(t.firstKeys.at(n), upper) > 0) break;
      if (counts.size > limit * 4) break;
    }
    return [...counts]
      .map(([k, documents]) => ({ key: Buffer.from(k, 'latin1'), documents }))
      .sort((a, b) => Buffer.compare(a.key, b.key))
      .slice(0, limit);
  }

  /**
   * Where the position list of every document lies for one key: ascending ids (a document split over several
   * entries appears several times, in file order), file offsets and byte lengths. Built once by walking the
   * key's pages, then kept in the cache folder until the index file changes and read from there. It lets a key
   * held by most documents (the paragraph starts "/n") be read for a few documents only.
   */
  directory(key: Buffer): ListDirectory {
    const t = this.pages();
    if (this.dirStamp !== t.stamp) {
      this.dirs.clear();
      this.dirStamp = t.stamp;
    }
    const name = key.toString('hex');
    let d = this.dirs.get(name);
    if (d) return d;
    const tag = `${this.field}.${name}`;
    d = StoredDirectory.open(this.file.path, tag, t.stamp);
    if (!d) {
      const built = this.buildDirectory(t, key);
      saveBlob(this.file.path, tag, t.stamp, encodeDirectory(built));
      d = StoredDirectory.open(this.file.path, tag, t.stamp) ?? new MemoryDirectory(built);
    }
    this.dirs.set(name, d);
    return d;
  }

  private buildDirectory(t: PageTable, key: Buffer): DirectoryTable {
    const ids: number[] = [];
    const offs: number[] = [];
    const lens: number[] = [];
    const first = this.lowerBound(t, key);
    for (let n = first; n < t.firstKeys.length; n++) {
      if (n > first && Buffer.compare(t.firstKeys.at(n), t.firstKeys.at(first)) !== 0) break;
      const { page, lay } = this.readPage(t, n);
      for (const e of entries(page, lay)) {
        const c = Buffer.compare(e.key, key);
        if (c < 0) break;
        if (c > 0) continue;
        let i = lay.positionsStart;
        for (let k = 0; k < e.firstPair; k++) i = skipList(page, i);
        // Lists are stored in reverse order of the ids.
        const last = e.ids.length - 1;
        for (let k = 0; k <= last; k++) {
          const start = i;
          i = skipList(page, i);
          ids.push(e.ids[last - k]);
          offs.push(t.offsets[n] + start);
          lens.push(i - start);
        }
      }
    }
    const order = ids.map((_, k) => k).sort((a, b) => ids[a] - ids[b] || a - b);
    return {
      ids: Uint32Array.from(order, (k) => ids[k]),
      offsets: Float64Array.from(order, (k) => offs[k]),
      lengths: Uint32Array.from(order, (k) => lens[k]),
    };
  }

  /** Positions of `key` in the given documents only, read through directory(). Documents without the key are absent. */
  positionsFor(key: Buffer, ids: Iterable<number>): Map<number, number[]> {
    const d = this.directory(key);
    const out = new Map<number, number[]>();
    for (const id of ids) {
      let list: number[] | undefined;
      for (const { offset, length } of d.rows(id)) {
        const part: number[] = [];
        readList(this.file.read(offset, length), 0, part);
        list = list ? mergeSorted(list, part) : part;
      }
      if (list) out.set(id, list);
    }
    // Left open, the cache file could not be replaced by another copy of the server after an update.
    d.close?.();
    return out;
  }

  close(): void {
    this.file.close();
    this.table = undefined;
    this.dirs.clear();
  }
}

/** Where the position lists of one key lie, by document. */
export interface ListDirectory {
  readonly length: number;
  rows(id: number): { offset: number; length: number }[];
  close?(): void;
}

interface DirectoryTable {
  /** Ascending. */
  ids: Uint32Array;
  offsets: Float64Array;
  lengths: Uint32Array;
}

/** Index of the first element >= id. */
function firstAtLeast(ids: Uint32Array, id: number): number {
  let lo = 0;
  let hi = ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ids[mid] < id) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The directory held in memory: only when the cache folder cannot be written. */
class MemoryDirectory implements ListDirectory {
  constructor(private readonly t: DirectoryTable) {}

  get length(): number {
    return this.t.ids.length;
  }

  rows(id: number): { offset: number; length: number }[] {
    const out: { offset: number; length: number }[] = [];
    for (let k = firstAtLeast(this.t.ids, id); this.t.ids[k] === id; k++) out.push({ offset: this.t.offsets[k], length: this.t.lengths[k] });
    return out;
  }
}

/** Rows between two ids of a StoredDirectory kept in memory. */
const DIRECTORY_STEP = 1024;

/**
 * The directory read from its cache file (see encodeDirectory): 16 bytes per document, 350 MB over a full Russian
 * installation, of which memory holds every 1024th id. A lookup reads one run of 1024 rows, 16 KB.
 */
class StoredDirectory implements ListDirectory {
  /** The run of rows read last: documents are asked for mostly in ascending order. */
  private run: { from: number; ids: Uint32Array; offsets?: Buffer; lengths?: Buffer } | undefined;

  private constructor(
    private readonly blob: BlobFile,
    readonly length: number,
    private readonly sparse: Uint32Array,
  ) {}

  static open(indexPath: string, tag: string, stamp: string): StoredDirectory | undefined {
    const blob = openBlob(indexPath, tag, stamp);
    if (!blob) return undefined;
    try {
      const n = blob.length >= 4 ? blob.read(0, 4).readUInt32LE(0) : -1;
      if (blob.length !== 4 + n * 16) return undefined;
      const sparse = new Uint32Array(Math.ceil(n / DIRECTORY_STEP));
      // The ids are read a megabyte at a time: quicker than one read per kept id.
      const chunk = 256 * DIRECTORY_STEP;
      for (let from = 0; from < n; from += chunk) {
        const ids = blob.read(4 + from * 4, Math.min(chunk, n - from) * 4);
        for (let k = 0; k * 4 < ids.length; k += DIRECTORY_STEP) sparse[(from + k) / DIRECTORY_STEP] = ids.readUInt32LE(k * 4);
      }
      return new StoredDirectory(blob, n, sparse);
    } catch {
      return undefined;
    } finally {
      blob.close();
    }
  }

  rows(id: number): { offset: number; length: number }[] {
    const out: { offset: number; length: number }[] = [];
    // A document may have several rows, the first of them before the sparse id equal to it.
    let block = Math.max(0, firstAtLeast(this.sparse, id) - 1);
    for (; block < this.sparse.length && this.sparse[block] <= id; block++) {
      const from = block * DIRECTORY_STEP;
      const ids = this.idsFrom(from);
      for (let k = firstAtLeast(ids, id); ids[k] === id; k++) {
        const run = this.run!;
        run.offsets ??= this.blob.read(4 + this.length * 4 + from * 8, ids.length * 8);
        run.lengths ??= this.blob.read(4 + this.length * 12 + from * 4, ids.length * 4);
        out.push({ offset: run.offsets.readDoubleLE(k * 8), length: run.lengths.readUInt32LE(k * 4) });
      }
    }
    return out;
  }

  close(): void {
    this.blob.close();
  }

  private idsFrom(from: number): Uint32Array {
    if (this.run?.from !== from) {
      const count = Math.min(DIRECTORY_STEP, this.length - from);
      this.run = { from, ids: new Uint32Array(Uint8Array.from(this.blob.read(4 + from * 4, count * 4)).buffer) };
    }
    return this.run.ids;
  }
}

function encodeDirectory(d: DirectoryTable): Buffer {
  const n = d.ids.length;
  const buf = Buffer.alloc(4 + n * 16);
  buf.writeUInt32LE(n, 0);
  Buffer.from(d.ids.buffer, d.ids.byteOffset, n * 4).copy(buf, 4);
  Buffer.from(d.offsets.buffer, d.offsets.byteOffset, n * 8).copy(buf, 4 + n * 4);
  Buffer.from(d.lengths.buffer, d.lengths.byteOffset, n * 4).copy(buf, 4 + n * 12);
  return buf;
}

/** Ascending distinct ids. */
export function sortedUnique(list: number[]): number[] {
  const a = Uint32Array.from(list).sort();
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (i === 0 || a[i] !== a[i - 1]) out.push(a[i]);
  return out;
}

/** From the first bytes of a page: where its entry area starts, relative to the page. */
function entryAreaOffset(head: Buffer): number | undefined {
  let p = HEADER;
  let positionsLen = -1;
  while (p + HEADER <= head.length) {
    const tag = head.readUInt16LE(p);
    const len = head.readUInt32LE(p + 2);
    if (tag === 0x141) return positionsLen < 0 ? undefined : p + HEADER + positionsLen;
    if (tag === 0x147) positionsLen = head.readUInt16LE(p + HEADER);
    if (len < HEADER) return undefined;
    p += len;
  }
  return undefined;
}

function mergeSorted(a: number[], b: number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] < b[j]) out.push(a[i++]);
    else if (a[i] > b[j]) out.push(b[j++]);
    else {
      out.push(a[i++]);
      j++;
    }
  }
  while (i < a.length) out.push(a[i++]);
  while (j < b.length) out.push(b[j++]);
  return out;
}

export type { Entry };
