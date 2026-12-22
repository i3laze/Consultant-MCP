import { DataFile } from '../format/file.js';
import { PackedKeys } from './packedkeys.js';
import { HEADER } from '../format/records.js';
import { PAGE, readSections, type Section } from './sections.js';
import { loadBlob, loadTable, saveBlob, saveTable } from './tablecache.js';
import { entries, layout, positions, readList, skipList, type Entry, type PageLayout } from './pages.js';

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
    const section = readSections(this.file).find((s) => s.field === this.field);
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
    const found = new Map<number, number[] | null>();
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
          if (!pos) found.set(id, null);
          else {
            const prev = found.get(id);
            found.set(id, prev ? mergeSorted(prev, pos[k]) : pos[k]);
          }
        }
      }
    }
    const ids = [...found.keys()].sort((a, b) => a - b);
    return withPositions ? { ids, positions: ids.map((id) => found.get(id)!), pagesRead } : { ids, pagesRead };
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
   * key's pages, then kept in memory and in the cache folder until the index file changes. It lets a key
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
    const stored = loadBlob(this.file.path, tag, t.stamp);
    d = stored ? decodeDirectory(stored) : undefined;
    if (!d) {
      d = this.buildDirectory(t, key);
      saveBlob(this.file.path, tag, t.stamp, encodeDirectory(d));
    }
    this.dirs.set(name, d);
    return d;
  }

  private buildDirectory(t: PageTable, key: Buffer): ListDirectory {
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
      let lo = 0;
      let hi = d.ids.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (d.ids[mid] < id) lo = mid + 1;
        else hi = mid;
      }
      let list: number[] | undefined;
      for (let k = lo; k < d.ids.length && d.ids[k] === id; k++) {
        const part: number[] = [];
        readList(this.file.read(d.offsets[k], d.lengths[k]), 0, part);
        list = list ? mergeSorted(list, part) : part;
      }
      if (list) out.set(id, list);
    }
    return out;
  }

  close(): void {
    this.file.close();
    this.table = undefined;
    this.dirs.clear();
  }
}

export interface ListDirectory {
  ids: Uint32Array;
  offsets: Float64Array;
  lengths: Uint32Array;
}

function encodeDirectory(d: ListDirectory): Buffer {
  const n = d.ids.length;
  const buf = Buffer.alloc(4 + n * 16);
  buf.writeUInt32LE(n, 0);
  Buffer.from(d.ids.buffer, d.ids.byteOffset, n * 4).copy(buf, 4);
  Buffer.from(d.offsets.buffer, d.offsets.byteOffset, n * 8).copy(buf, 4 + n * 4);
  Buffer.from(d.lengths.buffer, d.lengths.byteOffset, n * 4).copy(buf, 4 + n * 12);
  return buf;
}

function decodeDirectory(buf: Buffer): ListDirectory | undefined {
  if (buf.length < 4) return undefined;
  const n = buf.readUInt32LE(0);
  if (buf.length !== 4 + n * 16) return undefined;
  // Copy into fresh, aligned arrays: the file buffer's offset need not be a multiple of 8.
  const take = (at: number, bytes: number): ArrayBuffer => buf.buffer.slice(buf.byteOffset + at, buf.byteOffset + at + bytes) as ArrayBuffer;
  return {
    ids: new Uint32Array(take(4, n * 4)),
    offsets: new Float64Array(take(4 + n * 4, n * 8)),
    lengths: new Uint32Array(take(4 + n * 12, n * 4)),
  };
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
