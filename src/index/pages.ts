import { HEADER } from '../format/records.js';

/**
 * Pages of an inverted-index section (tag 0x8140).
 *
 * A posting page body is a run of small records followed by the data record:
 *   0x144  number of (key, document) pairs on the page
 *   0x145  total key bytes
 *   0x146, 0x148  not needed for reading
 *   0x147  byte length of the positions area
 *   0x141  data = [positions area][entries]
 *
 * An entry is a delta-coded ascending list of document ids followed by the
 * key, front-coded against the previous key: one byte of shared prefix
 * length, the remaining key bytes, a zero terminator.
 *
 * The positions area holds one delta-coded list per (key, document) pair.
 * Entries own their lists in order, but inside an entry the lists run
 * backwards: the last list belongs to the first document id.
 */

const T_COUNT = 0x144;
const T_POSITIONS = 0x147;
const T_DATA = 0x141;

export interface PageLayout {
  /** Number of (key, document) pairs. */
  pairs: number;
  positionsStart: number;
  entriesStart: number;
  end: number;
}

/** Locate the areas of a posting page. Returns undefined for pages of another kind. */
export function layout(page: Buffer): PageLayout | undefined {
  let pairs = -1;
  let positions = -1;
  let p = HEADER;
  while (p + HEADER <= page.length) {
    const tag = page.readUInt16LE(p);
    const len = page.readUInt32LE(p + 2);
    if (len < HEADER || p + len > page.length) return undefined;
    if (tag === T_COUNT) pairs = page.readUInt16LE(p + HEADER);
    else if (tag === T_POSITIONS) positions = page.readUInt16LE(p + HEADER);
    else if (tag === T_DATA) {
      if (pairs < 0 || positions < 0) return undefined;
      const start = p + HEADER;
      return { pairs, positionsStart: start, entriesStart: start + positions, end: p + len };
    }
    p += len;
  }
  return undefined;
}

/**
 * Decode one delta-coded ascending list starting at `at`.
 *
 * Header: uint16, low 15 bits = number of values, top bit = deltas are bytes
 * (otherwise uint16). A zero delta is an escape followed by a code byte h:
 *   h == 1        adds 201 to the high part and reads another code byte
 *   2 <= h <= 55  a run of h consecutive values (each +1)
 *   otherwise     a wide delta: high part (accumulated 201s + (h ? 257 - h : 1)),
 *                 then one more unit (byte or uint16) as the low part
 * Values are appended to `out`; returns the offset just past the list.
 */
export function readList(buf: Buffer, at: number, out: number[]): number {
  const head = buf.readUInt16LE(at);
  const count = head & 0x7fff;
  const bytes = head >> 15 === 1;
  let i = at + 2;
  let value = 0;
  for (let n = 0; n < count; n++) {
    let delta: number;
    if (bytes) delta = buf[i++];
    else {
      delta = buf.readUInt16LE(i);
      i += 2;
    }
    if (delta === 0) {
      let h = buf[i++];
      let high = 0;
      while (h === 1) {
        high += 201;
        h = buf[i++];
      }
      if (h >= 2 && h <= 55) {
        if (n + h > count) throw new RangeError('run overflows list');
        for (let k = 1; k < h; k++) {
          out.push(++value);
          n++;
        }
        delta = 1;
      } else {
        high += h ? 257 - h : 1;
        if (bytes) delta = high * 256 + buf[i++];
        else {
          delta = high * 65536 + buf.readUInt16LE(i);
          i += 2;
        }
      }
    }
    value += delta;
    out.push(value);
  }
  return i;
}

/** Skip a list without materialising it. */
export function skipList(buf: Buffer, at: number): number {
  const head = buf.readUInt16LE(at);
  const count = head & 0x7fff;
  const unit = head >> 15 === 1 ? 1 : 2;
  let i = at + 2;
  for (let n = 0; n < count; n++) {
    const delta = unit === 1 ? buf[i] : buf.readUInt16LE(i);
    i += unit;
    if (delta === 0) {
      let h = buf[i++];
      while (h === 1) h = buf[i++];
      if (h >= 2 && h <= 55) n += h - 1;
      else i += unit;
    }
  }
  return i;
}

export interface Entry {
  /** Raw key bytes (not decoded to text). */
  key: Buffer;
  ids: number[];
  /** Index of this entry's first pair among the page's pairs. */
  firstPair: number;
}

/** Iterate the entries of a posting page in key order. */
export function* entries(page: Buffer, lay: PageLayout): Generator<Entry> {
  let i = lay.entriesStart;
  let key = Buffer.alloc(0);
  let pair = 0;
  while (i < lay.end) {
    const ids: number[] = [];
    i = readList(page, i, ids);
    const prefix = page[i++];
    const stop = page.indexOf(0, i);
    if (stop < 0 || stop >= lay.end || prefix > key.length) throw new RangeError('damaged key');
    key = Buffer.concat([key.subarray(0, prefix), page.subarray(i, stop)]);
    i = stop + 1;
    yield { key, ids, firstPair: pair };
    pair += ids.length;
  }
  if (pair !== lay.pairs) throw new RangeError(`page pair count mismatch: ${pair} / ${lay.pairs}`);
}

/**
 * Word positions for the documents of one entry.
 * Returns one array per id, in the same order as `entry.ids`.
 */
/** How many positions each document of an entry has, parallel to entry.ids (0 where `want` refuses): no list is built. */
export function positionCounts(page: Buffer, lay: PageLayout, entry: Entry, want: (id: number) => boolean): number[] {
  let i = lay.positionsStart;
  for (let n = 0; n < entry.firstPair; n++) i = skipList(page, i);
  const counts: number[] = [];
  const last = entry.ids.length - 1;
  for (let n = 0; n <= last; n++) {
    counts.push(want(entry.ids[last - n]) ? page.readUInt16LE(i) & 0x7fff : 0);
    i = skipList(page, i);
  }
  return counts.reverse();
}

/** Position lists of an entry, parallel to entry.ids. With `want`, the lists of other documents are skipped (left empty). */
export function positions(page: Buffer, lay: PageLayout, entry: Entry, want?: (id: number) => boolean): number[][] {
  let i = lay.positionsStart;
  for (let n = 0; n < entry.firstPair; n++) i = skipList(page, i);
  const lists: number[][] = [];
  const last = entry.ids.length - 1;
  for (let n = 0; n <= last; n++) {
    // Lists are stored in reverse order of the ids.
    if (want && !want(entry.ids[last - n])) {
      i = skipList(page, i);
      lists.push([]);
      continue;
    }
    const list: number[] = [];
    i = readList(page, i, list);
    lists.push(list);
  }
  return lists.reverse();
}
