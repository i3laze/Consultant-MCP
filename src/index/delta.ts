import { DataFile } from '../format/file.js';
import { PackedKeys } from './packedkeys.js';
import { HEADER } from '../format/records.js';
import { PAGE, readSections } from './sections.js';
import { loadBlob, saveBlob } from './tablecache.js';
import { entries, positionCounts, positions, readList, type PageLayout } from './pages.js';

/**
 * Delta index (RX file) written by database updates next to the main NX file.
 *
 * The main index is never rewritten by an update. Instead the RX file carries,
 * for every document that an update added or changed, the complete new
 * posting data of that document. A document present in the delta therefore
 * supersedes everything the main index says about it (see `documents`).
 *
 * A section of an RX file holds two runs of 0x8140 pages:
 *
 *  1. Posting pages, in ascending order of their first key. Small records
 *     0x144 (pairs; absent when the page has none), 0x145, 0x190 (twice the
 *     number of keys on the page), 0x146, 0x147 (positions area length),
 *     0x148, then the data record 0x141 = [positions area][key map][entries].
 *     Positions and entries are exactly those of a main-index page
 *     (pages.ts), but the entries list EVERY key of the merged dictionary;
 *     keys without delta postings have an empty id list.
 *     The key map tells where the page's keys live in the main index, as a
 *     run of opcodes covering all keys of the page:
 *       01 start:u16 block:u16            one key, entry `start` of main-index block
 *       02 count:u16 start:u16 block:u16  `count` keys from entry `start`
 *       03                                one key the main index does not have
 *       04 count:u16                      `count` such keys
 *     (a block is one first-key chain of main-index pages). The map is only
 *     skipped here.
 *  2. Dictionary pages (0x145 and 0x141 only): the same keys with empty id
 *     lists and nothing else. Not needed for lookups.
 *
 * As in the main index, keys descend inside a page and a key whose postings
 * do not fit on one page continues on the following pages.
 */

/** Present in every indexed document, so its posting is the list of documents in the delta. */
const EVERY_DOCUMENT = Buffer.from([0x2f, 0x6a]);

/** Bytes that cover the small records and the header of the data record. */
const PAGE_HEAD = 96;
/** First read of an entry area when only its first key is needed. */
const PROBE = 2048;

const T_PAIRS = 0x144;
const T_KEYS = 0x190;
const T_POSITIONS = 0x147;
const T_DATA = 0x141;

interface PageTable {
  stamp: string;
  offsets: Float64Array;
  lengths: Uint32Array;
  /** Offset of the first entry (past the key map), relative to the page. */
  entriesAt: Uint32Array;
  pairs: Uint32Array;
  /** First key of every page = the page's greatest key. */
  firstKeys: PackedKeys;
  dictionaryPages: number;
  buildMs: number;
  documents?: Uint32Array;
}

export interface DeltaPosting {
  /** Ascending document ids. */
  ids: number[];
  /** Word positions per document, parallel to `ids`; present only when requested. */
  positions?: number[][];
  pagesRead: number;
}

interface Head {
  pairs: number;
  /** Twice the number of keys; -1 on dictionary pages. */
  keys2: number;
  /** Offset of the data record's payload, relative to the page. */
  data: number;
  positions: number;
}

function readHead(head: Buffer): Head | undefined {
  const out: Head = { pairs: 0, keys2: -1, data: 0, positions: 0 };
  let p = HEADER;
  while (p + HEADER <= head.length) {
    const tag = head.readUInt16LE(p);
    const len = head.readUInt32LE(p + 2);
    if (tag === T_DATA) {
      out.data = p + HEADER;
      return out;
    }
    if (len < HEADER + 2) return undefined;
    const value = head.readUInt16LE(p + HEADER);
    if (tag === T_PAIRS) out.pairs = value;
    else if (tag === T_KEYS) out.keys2 = value;
    else if (tag === T_POSITIONS) out.positions = value;
    p += len;
  }
  return undefined;
}

/**
 * Length of the key map that starts at `at` and covers `keys` keys.
 * Returns -1 when `buf` ends inside the map.
 */
function keyMapEnd(buf: Buffer, at: number, keys: number): number {
  let i = at;
  let covered = 0;
  while (covered < keys) {
    if (i + 3 > buf.length) return -1;
    const op = buf[i];
    if (op === 1) {
      covered += 1;
      i += 5;
    } else if (op === 2) {
      covered += buf.readUInt16LE(i + 1);
      i += 7;
    } else if (op === 3) {
      covered += 1;
      i += 1;
    } else if (op === 4) {
      covered += buf.readUInt16LE(i + 1);
      i += 3;
    } else throw new RangeError(`unknown key map opcode ${op}`);
  }
  if (covered !== keys) throw new RangeError('key map does not match the key count');
  return i > buf.length ? -1 : i;
}

export class DeltaIndex {
  private table: PageTable | undefined;

  constructor(
    readonly file: DataFile,
    readonly field = 134,
  ) {}

  static open(path: string, field = 134): DeltaIndex {
    return new DeltaIndex(new DataFile(path), field);
  }

  /** Number of posting pages. */
  get pageCount(): number {
    return this.pages().offsets.length;
  }

  get dictionaryPageCount(): number {
    return this.pages().dictionaryPages;
  }

  get buildMs(): number {
    return this.pages().buildMs;
  }

  /** Page table: built once, rebuilt when the file's size or mtime changes. */
  private pages(): PageTable {
    const stamp = this.file.stamp();
    if (this.table?.stamp === stamp) return this.table;
    this.file.close();
    const t0 = performance.now();
    const stored = loadBlob(this.file.path, `delta${this.field}`, stamp);
    const restored = stored && restoreTable(stored);
    if (restored) {
      this.table = { stamp, ...restored, buildMs: Math.round(performance.now() - t0) };
      return this.table;
    }
    const section = readSections(this.file).find((s) => s.field === this.field);
    if (!section) throw new Error(`${this.file.path}: no section for field ${this.field}`);

    const offsets: number[] = [];
    const lengths: number[] = [];
    const entriesAt: number[] = [];
    const pairs: number[] = [];
    const firstKeys: Buffer[] = [];
    const scratch: number[] = [];
    let dictionaryPages = 0;
    let at = section.start;
    while (at < section.end) {
      const head = this.file.read(at, Math.min(PAGE_HEAD, section.end - at));
      const len = head.readUInt32LE(2);
      const h = head.readUInt16LE(0) === PAGE && len >= 26 && at + len <= section.end ? readHead(head) : undefined;
      if (!h) throw new Error(`${this.file.path}: unexpected page at ${at}`);
      if (h.keys2 < 0) {
        dictionaryPages++;
        at += len;
        continue;
      }
      if (dictionaryPages) throw new Error(`${this.file.path}: posting page after the dictionary at ${at}`);
      const mapAt = h.data + h.positions;
      let size = Math.min(PROBE, len - mapAt);
      for (;;) {
        const tail = this.file.read(at + mapAt, size);
        const whole = size === len - mapAt;
        let i = keyMapEnd(tail, 0, h.keys2 >> 1);
        let stop = -1;
        if (i >= 0) {
          const first = i;
          try {
            scratch.length = 0;
            i = readList(tail, i, scratch);
            stop = i < tail.length ? tail.indexOf(0, i + 1) : -1;
          } catch (e) {
            if (whole) throw e;
          }
          if (stop >= 0) {
            if (tail[i] !== 0) throw new Error(`${this.file.path}: first key of page at ${at} has a prefix`);
            offsets.push(at);
            lengths.push(len);
            entriesAt.push(mapAt + first);
            pairs.push(h.pairs);
            firstKeys.push(Buffer.from(tail.subarray(i + 1, stop)));
            break;
          }
        }
        if (whole) throw new Error(`${this.file.path}: damaged page at ${at}`);
        size = len - mapAt;
      }
      at += len;
    }
    this.table = {
      stamp,
      offsets: Float64Array.from(offsets),
      lengths: Uint32Array.from(lengths),
      entriesAt: Uint32Array.from(entriesAt),
      pairs: Uint32Array.from(pairs),
      firstKeys: PackedKeys.pack(firstKeys),
      dictionaryPages,
      buildMs: Math.round(performance.now() - t0),
    };
    saveBlob(this.file.path, `delta${this.field}`, stamp, storeTable(this.table));
    return this.table;
  }

  /** Index of the first page whose first key is >= key. */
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

  /** Read page n; without positions only its entry area is read. */
  private readPage(t: PageTable, n: number, whole: boolean): { page: Buffer; lay: PageLayout } {
    const skip = whole ? 0 : t.entriesAt[n];
    const page = this.file.read(t.offsets[n] + skip, t.lengths[n] - skip);
    // The positions area ends where the key map starts; its start is recovered from the head.
    let positionsStart = 0;
    if (whole) {
      const h = readHead(page.subarray(0, PAGE_HEAD));
      if (!h) throw new Error(`${this.file.path}: page ${n} changed under the table`);
      positionsStart = h.data;
    }
    return { page, lay: { pairs: t.pairs[n], positionsStart, entriesStart: t.entriesAt[n] - skip, end: page.length } };
  }

  /**
   * Documents (and optionally word positions) the delta holds for an exact key.
   * For a document listed in `documents()` this is its complete posting for the key.
   */
  lookup(key: Buffer, withPositions = false, want?: (id: number) => boolean): DeltaPosting {
    const t = this.pages();
    const first = this.lowerBound(t, key);
    const found = new Map<number, number[] | null>();
    let pagesRead = 0;
    for (let n = first; n < t.firstKeys.length; n++) {
      if (n > first && Buffer.compare(t.firstKeys.at(n), t.firstKeys.at(first)) !== 0) break;
      const { page, lay } = this.readPage(t, n, withPositions);
      pagesRead++;
      for (const e of entries(page, lay)) {
        const c = Buffer.compare(e.key, key);
        if (c < 0) break;
        if (c > 0 || e.ids.length === 0) continue;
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
   * Ascending ids of every document the delta indexes (added or changed by an update).
   * The main index's postings for these ids are superseded and must be dropped
   * before the delta's postings are added. Cached with the page table.
   */
  documents(): Uint32Array {
    const t = this.pages();
    t.documents ??= Uint32Array.from(this.lookup(EVERY_DOCUMENT).ids);
    return t.documents;
  }

  /** True when the main index's data for this document is superseded by the delta. */
  supersedes(id: number): boolean {
    const d = this.documents();
    let lo = 0;
    let hi = d.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (d[mid] < id) lo = mid + 1;
      else hi = mid;
    }
    return lo < d.length && d[lo] === id;
  }

  /**
   * Combine a main-index posting with the delta's posting for the same key:
   * main entries of superseded documents are removed, then the delta's are added.
   */
  overlay(main: { ids: number[]; positions?: number[][] }, key: Buffer, want?: (id: number) => boolean): { ids: number[]; positions?: number[][] } {
    const withPositions = main.positions !== undefined;
    const delta = this.lookup(key, withPositions, want);
    const dropped = this.documents();
    const ids: number[] = [];
    const pos: number[][] = [];
    let i = 0;
    let j = 0;
    let d = 0;
    while (i < main.ids.length || j < delta.ids.length) {
      const a = i < main.ids.length ? main.ids[i] : Infinity;
      const b = j < delta.ids.length ? delta.ids[j] : Infinity;
      if (b <= a) {
        ids.push(b);
        if (withPositions) pos.push(delta.positions![j]);
        j++;
        if (a === b) i++;
        continue;
      }
      while (d < dropped.length && dropped[d] < a) d++;
      if (d === dropped.length || dropped[d] !== a) {
        ids.push(a);
        if (withPositions) pos.push(main.positions![i]);
      }
      i++;
    }
    return withPositions ? { ids, positions: pos } : { ids };
  }

  /** PostingIndex.tally of the main index with this delta laid over it. */
  tallyOver(
    main: { tally(key: Buffer, want: (id: number) => boolean, into: (id: number, count: number) => void): void },
    key: Buffer,
    want: (id: number) => boolean,
    into: (id: number, count: number) => void,
  ): void {
    const t = this.pages();
    const first = this.lowerBound(t, key);
    const here = new Set<number>();
    for (let n = first; n < t.firstKeys.length; n++) {
      if (n > first && Buffer.compare(t.firstKeys.at(n), t.firstKeys.at(first)) !== 0) break;
      const { page, lay } = this.readPage(t, n, true);
      for (const e of entries(page, lay)) {
        const c = Buffer.compare(e.key, key);
        if (c < 0) break;
        if (c > 0 || e.ids.length === 0) continue;
        const counts = positionCounts(page, lay, e, want);
        for (let k = 0; k < e.ids.length; k++) {
          if (!counts[k]) continue;
          here.add(e.ids[k]);
          into(e.ids[k], counts[k]);
        }
      }
    }
    main.tally(key, (id) => want(id) && !here.has(id) && !this.supersedes(id), into);
  }

  /**
   * Keys of the merged dictionary (main index and delta) starting with `prefix`,
   * with the number of delta documents each has (often 0). Stops after `limit` keys.
   */
  keysWithPrefix(prefix: Buffer, limit = 500): { key: Buffer; documents: number }[] {
    const t = this.pages();
    const counts = new Map<string, number>();
    const upper = Buffer.concat([prefix, Buffer.from([0xff])]);
    for (let n = this.lowerBound(t, prefix); n < t.firstKeys.length; n++) {
      const { page, lay } = this.readPage(t, n, false);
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

  close(): void {
    this.file.close();
    this.table = undefined;
  }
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

type Stored = Omit<PageTable, 'stamp' | 'buildMs' | 'documents'>;

/** The page table as bytes for the on-disk cache: building it reads every page of the file (seconds per bank). */
function storeTable(t: Stored): Buffer {
  const n = t.offsets.length;
  let keyBytes = 0;
  for (const k of t.firstKeys) keyBytes += 2 + k.length;
  const buf = Buffer.alloc(8 + n * 20 + keyBytes);
  let p = buf.writeUInt32LE(n, 0);
  p = buf.writeUInt32LE(t.dictionaryPages, p);
  for (let i = 0; i < n; i++) p = buf.writeDoubleLE(t.offsets[i], p);
  for (const a of [t.lengths, t.entriesAt, t.pairs]) for (let i = 0; i < n; i++) p = buf.writeUInt32LE(a[i], p);
  for (const k of t.firstKeys) {
    p = buf.writeUInt16LE(k.length, p);
    p += k.copy(buf, p);
  }
  return buf;
}

function restoreTable(buf: Buffer): Stored | undefined {
  try {
    const n = buf.readUInt32LE(0);
    const dictionaryPages = buf.readUInt32LE(4);
    let p = 8;
    const offsets = new Float64Array(n);
    for (let i = 0; i < n; i++, p += 8) offsets[i] = buf.readDoubleLE(p);
    const u32 = (): Uint32Array => {
      const a = new Uint32Array(n);
      for (let i = 0; i < n; i++, p += 4) a[i] = buf.readUInt32LE(p);
      return a;
    };
    const lengths = u32();
    const entriesAt = u32();
    const pairs = u32();
    const keys: Buffer[] = [];
    for (let i = 0; i < n; i++) {
      const len = buf.readUInt16LE(p);
      keys.push(buf.subarray(p + 2, p + 2 + len));
      p += 2 + len;
    }
    return p === buf.length ? { offsets, lengths, entriesAt, pairs, firstKeys: PackedKeys.pack(keys), dictionaryPages } : undefined;
  } catch {
    return undefined;
  }
}
