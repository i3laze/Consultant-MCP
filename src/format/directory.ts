import { isMainThread } from 'node:worker_threads';
import * as zlib from 'node:zlib';
import { DataFile } from './file.js';
import { dig, findAll, HEADER } from './records.js';
import { loadBlob, saveBlob } from '../index/tablecache.js';

/** Size of the fixed file header that precedes the first document block in a DT file. */
const DT_HEADER = 10210;
const MAX_DIRECTORY = 256 * 1024 * 1024;
/** Unpacked parts of tables kept at once, across every bank: 64 KB each. */
const CACHED_STREAMS = isMainThread ? 256 : 64;
/** Tables up to this size together (most banks) stay unpacked in memory: a lookup then reads nothing. */
const KEEP_UNPACKED = 4 * 1024 * 1024;

/**
 * The id -> (offset, size) table stored at the tail of a DT file.
 *
 * Header record 0x80d3 / 0x8219 / 0x821a / 0x21c holds a 64-bit pointer to
 * record 0x821d. That record carries two 0x822a children: block sizes
 * (uint32 per id) and block offsets (uint64 per id). Each is a run of zlib
 * streams back to back, 64 KB unpacked each; the final stream is a terminator and is dropped.
 *
 * Unpacked, the tables of a full Russian installation take about 1 GB (MARB alone 75 MB). Small tables are kept
 * unpacked; of big ones only where each stream lies in the file and which ids exist, and a lookup reads and
 * unpacks the one 64 KB stream that holds the id.
 */
export class Directory {
  private constructor(
    private readonly file: DataFile,
    private readonly sizes: Table,
    private readonly offsets: Table,
    /** Bit per id slot: the slot has a block. */
    private readonly present: Uint8Array,
    private readonly total: number,
    readonly capacity: number,
    /** Offset where the directory itself starts; document blocks end before it. */
    readonly tail: number,
  ) {}

  static load(file: DataFile): Directory {
    const stamp = file.stamp();
    const stored = loadBlob(file.path, 'dir', stamp);
    const restored = stored && restore(file, stored);
    if (restored) return restored;
    const d = Directory.scan(file);
    saveBlob(file.path, 'dir', stamp, d.store());
    return d;
  }

  /** Unpacks the whole table once to learn its layout: seconds for a full Russian installation. */
  private static scan(file: DataFile): Directory {
    const header = file.readUpTo(0, DT_HEADER);
    const ptr = Number(dig(header, 0x80d3, 0x8219, 0x821a, 0x21c).readBigUInt64LE(0));
    const head = file.read(ptr, HEADER);
    const len = head.readUInt32LE(2);
    if (head.readUInt16LE(0) !== 0x821d || len < HEADER || len > MAX_DIRECTORY) {
      throw new Error(`${file.path}: directory record not found at ${ptr}`);
    }
    const whole = file.read(ptr + HEADER, len - HEADER);
    const parts = findAll(whole, 0x822a);
    if (parts.length < 2) throw new Error(`${file.path}: directory is incomplete`);
    const at = (b: Buffer): number => ptr + HEADER + (b.byteOffset - whole.byteOffset);
    const sizesRaw = scanStreams(dig(parts[0].body, 0x22e), at);
    const offsetsRaw = scanStreams(dig(parts[1].body, 0x22e), at);
    if (offsetsRaw.length !== sizesRaw.length * 2) {
      throw new Error(`${file.path}: directory tables disagree (${sizesRaw.length} / ${offsetsRaw.length})`);
    }
    const capacity = sizesRaw.length / 4 - 1;
    const present = new Uint8Array((capacity >> 3) + 1);
    let total = 0;
    for (let id = 1; id <= capacity; id++) {
      if (sizesRaw.buf.readUInt32LE(id * 4) && offsetsRaw.buf.readBigUInt64LE(id * 8)) {
        present[id >> 3] |= 1 << (id & 7);
        total++;
      }
    }
    if (sizesRaw.length + offsetsRaw.length <= KEEP_UNPACKED) {
      sizesRaw.table.small = offsetsRaw.table.small = true;
      sizesRaw.table.whole = sizesRaw.buf;
      offsetsRaw.table.whole = offsetsRaw.buf;
    }
    return new Directory(file, sizesRaw.table, offsetsRaw.table, present, total, capacity, ptr);
  }

  has(id: number): boolean {
    return Number.isInteger(id) && id >= 1 && id <= this.capacity && (this.present[id >> 3] & (1 << (id & 7))) !== 0;
  }

  locate(id: number): { offset: number; size: number } | undefined {
    if (!this.has(id)) return undefined;
    const offset = Number(this.entry(this.offsets, id * 8, 8).readBigUInt64LE(0));
    const size = this.entry(this.sizes, id * 4, 4).readUInt32LE(0);
    if (!offset || !size) return undefined;
    return { offset, size };
  }

  *ids(): Generator<number> {
    for (let id = 1; id <= this.capacity; id++) if (this.has(id)) yield id;
  }

  count(): number {
    return this.total;
  }

  /** Layout for the on-disk cache: capacity, count, tail, both tables' stream positions, the presence bits. */
  store(): Buffer {
    const tables = [this.sizes, this.offsets];
    const size = 16 + tables.reduce((n, t) => n + 9 + t.starts.length * 8, 0) + this.present.length;
    const buf = Buffer.alloc(size);
    let p = buf.writeUInt32LE(this.capacity, 0);
    p = buf.writeUInt32LE(this.total, p);
    p = buf.writeDoubleLE(this.tail, p);
    for (const t of tables) {
      p = buf.writeUInt32LE(t.unit, p);
      p = buf.writeUInt8(t.small ? 1 : 0, p);
      p = buf.writeUInt32LE(t.starts.length, p);
      for (const x of t.starts) p = buf.writeDoubleLE(x, p);
    }
    Buffer.from(this.present.buffer, this.present.byteOffset, this.present.length).copy(buf, p);
    return buf;
  }

  static fromParts(file: DataFile, sizes: Table, offsets: Table, present: Uint8Array, total: number, capacity: number, tail: number): Directory {
    return new Directory(file, sizes, offsets, present, total, capacity, tail);
  }

  /** `width` bytes at byte `pos` of the unpacked table. */
  private entry(t: Table, pos: number, width: number): Buffer {
    if (t.small && !t.whole) {
      const parts: Buffer[] = [];
      for (let k = 0; k < t.starts.length - 1; k++) parts.push(zlib.inflateSync(this.file.read(t.starts[k], t.starts[k + 1] - t.starts[k])));
      t.whole = Buffer.concat(parts);
    }
    if (t.whole) return t.whole.subarray(pos, pos + width);
    let k = Math.floor(pos / t.unit);
    if (k >= t.starts.length - 1) k = t.starts.length - 2;
    const local = pos - k * t.unit;
    const buf = unpacked(this.file, t, k);
    return buf.subarray(local, local + width);
  }
}

interface Table {
  /** File offsets of the streams, plus the end of the last kept one. */
  starts: number[];
  /** Unpacked size of every stream but the last. */
  unit: number;
  id: number;
  /** Small tables are kept unpacked (in whole, filled on first use). */
  small?: boolean;
  whole?: Buffer;
}

function restore(file: DataFile, buf: Buffer): Directory | undefined {
  try {
    const capacity = buf.readUInt32LE(0);
    const total = buf.readUInt32LE(4);
    const tail = buf.readDoubleLE(8);
    let p = 16;
    const tables: Table[] = [];
    for (let i = 0; i < 2; i++) {
      const unit = buf.readUInt32LE(p);
      const small = buf[p + 4] === 1;
      const n = buf.readUInt32LE(p + 5);
      p += 9;
      const starts: number[] = [];
      for (let k = 0; k < n; k++, p += 8) starts.push(buf.readDoubleLE(p));
      tables.push({ starts, unit, small, id: ++tableIds });
    }
    const present = Uint8Array.from(buf.subarray(p));
    if (present.length !== (capacity >> 3) + 1) return undefined;
    return Directory.fromParts(file, tables[0], tables[1], present, total, capacity, tail);
  } catch {
    return undefined;
  }
}

let tableIds = 0;
const cache = new Map<string, Buffer>();

function unpacked(file: DataFile, t: Table, k: number): Buffer {
  const key = `${t.id}:${k}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const buf = zlib.inflateSync(file.read(t.starts[k], t.starts[k + 1] - t.starts[k]));
  cache.set(key, buf);
  if (cache.size > CACHED_STREAMS) cache.delete(cache.keys().next().value!);
  return buf;
}

/** Unpacks the streams once, to learn where each lies; the unpacked bytes are only used during load. */
function scanStreams(payload: Buffer, at: (b: Buffer) => number): { buf: Buffer; length: number; table: Table } {
  const blocks: Buffer[] = [];
  const starts: number[] = [];
  let p = payload.readUInt32LE(0);
  while (p < payload.length) {
    const r = zlib.inflateSync(payload.subarray(p), { info: true, maxOutputLength: 64 * 1024 * 1024 }) as unknown as {
      buffer: Buffer;
      engine: { bytesWritten: number };
    };
    if (!r.engine.bytesWritten) throw new Error('empty zlib stream in directory');
    starts.push(at(payload.subarray(p)));
    p += r.engine.bytesWritten;
    blocks.push(r.buffer);
  }
  blocks.pop();
  // starts[i + 1] ends stream i; the terminator's start ends the last kept one.
  const unit = blocks[0]?.length ?? 1;
  for (let i = 0; i < blocks.length - 1; i++) {
    if (blocks[i].length !== unit) throw new Error(`directory stream ${i} is ${blocks[i].length} bytes, not ${unit}`);
  }
  const buf = Buffer.concat(blocks);
  return { buf, length: buf.length, table: { starts, unit, id: ++tableIds } };
}
