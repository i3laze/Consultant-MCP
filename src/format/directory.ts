import * as zlib from 'node:zlib';
import { DataFile } from './file.js';
import { dig, findAll, HEADER } from './records.js';

/** Size of the fixed file header that precedes the first document block in a DT file. */
const DT_HEADER = 10210;
const MAX_DIRECTORY = 256 * 1024 * 1024;

/**
 * The id -> (offset, size) table stored at the tail of a DT file.
 *
 * Header record 0x80d3 / 0x8219 / 0x821a / 0x21c holds a 64-bit pointer to
 * record 0x821d. That record carries two 0x822a children: block sizes
 * (uint32 per id) and block offsets (uint64 per id). Each is a run of zlib
 * streams back to back; the final stream is a terminator and is dropped.
 */
export class Directory {
  private constructor(
    private readonly sizes: Buffer,
    private readonly offsets: Buffer,
    /** Offset where the directory itself starts; document blocks end before it. */
    readonly tail: number,
  ) {}

  static load(file: DataFile): Directory {
    const header = file.readUpTo(0, DT_HEADER);
    const ptr = Number(dig(header, 0x80d3, 0x8219, 0x821a, 0x21c).readBigUInt64LE(0));
    const head = file.read(ptr, HEADER);
    const len = head.readUInt32LE(2);
    if (head.readUInt16LE(0) !== 0x821d || len < HEADER || len > MAX_DIRECTORY) {
      throw new Error(`${file.path}: directory record not found at ${ptr}`);
    }
    const parts = findAll(file.read(ptr + HEADER, len - HEADER), 0x822a);
    if (parts.length < 2) throw new Error(`${file.path}: directory is incomplete`);
    const sizes = unpackStreams(dig(parts[0].body, 0x22e));
    const offsets = unpackStreams(dig(parts[1].body, 0x22e));
    if (offsets.length !== sizes.length * 2) {
      throw new Error(`${file.path}: directory tables disagree (${sizes.length} / ${offsets.length})`);
    }
    return new Directory(sizes, offsets, ptr);
  }

  /** Highest id slot in the table (slots may be empty). */
  get capacity(): number {
    return this.sizes.length / 4 - 1;
  }

  has(id: number): boolean {
    return this.locate(id) !== undefined;
  }

  locate(id: number): { offset: number; size: number } | undefined {
    if (!Number.isInteger(id) || id < 1 || id > this.capacity) return undefined;
    const offset = Number(this.offsets.readBigUInt64LE(id * 8));
    const size = this.sizes.readUInt32LE(id * 4);
    if (!offset || !size) return undefined;
    return { offset, size };
  }

  *ids(): Generator<number> {
    for (let id = 1; id <= this.capacity; id++) if (this.has(id)) yield id;
  }

  count(): number {
    let n = 0;
    for (let id = 1; id <= this.capacity; id++) if (this.has(id)) n++;
    return n;
  }
}

function unpackStreams(payload: Buffer): Buffer {
  const blocks: Buffer[] = [];
  let p = payload.readUInt32LE(0);
  while (p < payload.length) {
    const r = zlib.inflateSync(payload.subarray(p), { info: true, maxOutputLength: 64 * 1024 * 1024 }) as unknown as {
      buffer: Buffer;
      engine: { bytesWritten: number };
    };
    if (!r.engine.bytesWritten) throw new Error('empty zlib stream in directory');
    p += r.engine.bytesWritten;
    blocks.push(r.buffer);
  }
  blocks.pop();
  return Buffer.concat(blocks);
}
