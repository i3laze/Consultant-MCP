import * as crypto from 'node:crypto';
import { DataFile } from '../format/file.js';
import { PackedKeys } from './packedkeys.js';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * On-disk cache of page tables. Building a table means touching every page of
 * a multi-gigabyte index; the result is a few megabytes and stays valid until
 * the index file changes (its size + mtime are stored and compared).
 * The cache lives outside the database folder; losing it only costs time.
 */

const MAGIC = 'CMPT2\n';

export interface StoredTable {
  offsets: Float64Array;
  lengths: Uint32Array;
  firstKeys: PackedKeys;
}

export function cacheDir(): string {
  if (process.env.CONSULTANT_MCP_CACHE) return process.env.CONSULTANT_MCP_CACHE;
  const root = process.env.LOCALAPPDATA ?? path.join(os.homedir(), '.cache');
  return path.join(root, 'consultant-mcp', 'cache');
}

function cacheFile(indexPath: string, field: number): string {
  const hash = crypto.createHash('sha1').update(path.resolve(indexPath).toLowerCase()).digest('hex').slice(0, 16);
  return path.join(cacheDir(), `${path.basename(indexPath)}.${field}.${hash}.pages`);
}

export function loadTable(indexPath: string, field: number, stamp: string): StoredTable | undefined {
  try {
    const buf = fs.readFileSync(cacheFile(indexPath, field));
    let p = MAGIC.length;
    if (buf.toString('latin1', 0, p) !== MAGIC) return undefined;
    const stampLen = buf.readUInt16LE(p);
    p += 2;
    if (buf.toString('utf8', p, p + stampLen) !== stamp) return undefined;
    p += stampLen;
    const count = buf.readUInt32LE(p);
    p += 4;
    const offsets = new Float64Array(count);
    for (let i = 0; i < count; i++, p += 8) offsets[i] = buf.readDoubleLE(p);
    const lengths = new Uint32Array(count);
    for (let i = 0; i < count; i++, p += 4) lengths[i] = buf.readUInt32LE(p);
    const firstKeys = PackedKeys.parse(buf, p, count);
    return firstKeys && { offsets, lengths, firstKeys };
  } catch {
    return undefined;
  }
}

/** Whether all tables of a database were built for this state of its files (see markPrepared). */
export function isPrepared(baseDir: string, stamp: string): boolean {
  return loadBlob(baseDir, 'prepared', stamp) !== undefined;
}

export function markPrepared(baseDir: string, stamp: string): void {
  saveBlob(baseDir, 'prepared', stamp, Buffer.alloc(0));
}

const BLOB_MAGIC = 'CMPB1\n';

function blobFile(indexPath: string, tag: string): string {
  const hash = crypto.createHash('sha1').update(path.resolve(indexPath).toLowerCase()).digest('hex').slice(0, 16);
  return path.join(cacheDir(), `${path.basename(indexPath)}.${tag}.${hash}.blob`);
}

/** Any other per-index data derived from an index file, valid while the file's stamp is unchanged. */
export function loadBlob(indexPath: string, tag: string, stamp: string): Buffer | undefined {
  try {
    const buf = fs.readFileSync(blobFile(indexPath, tag));
    let p = BLOB_MAGIC.length;
    if (buf.toString('latin1', 0, p) !== BLOB_MAGIC) return undefined;
    const stampLen = buf.readUInt16LE(p);
    p += 2;
    if (buf.toString('utf8', p, p + stampLen) !== stamp) return undefined;
    return buf.subarray(p + stampLen);
  } catch {
    return undefined;
  }
}

/** A cached blob read piece by piece: positions count from the start of its data. */
export interface BlobFile {
  readonly length: number;
  read(pos: number, len: number): Buffer;
  /** Closes the file; the next read opens it again. */
  close(): void;
}

/** Like loadBlob, but the data stays on disk. */
export function openBlob(indexPath: string, tag: string, stamp: string): BlobFile | undefined {
  try {
    const file = new DataFile(blobFile(indexPath, tag));
    const stampBytes = Buffer.from(stamp, 'utf8');
    const start = BLOB_MAGIC.length + 2 + stampBytes.length;
    const head = file.readUpTo(0, start);
    const valid =
      head.length === start &&
      head.toString('latin1', 0, BLOB_MAGIC.length) === BLOB_MAGIC &&
      head.readUInt16LE(BLOB_MAGIC.length) === stampBytes.length &&
      head.subarray(BLOB_MAGIC.length + 2).equals(stampBytes);
    const length = file.size - start;
    file.close();
    return valid ? { length, read: (pos, len) => file.read(start + pos, len), close: () => file.close() } : undefined;
  } catch {
    return undefined;
  }
}

export function saveBlob(indexPath: string, tag: string, stamp: string, data: Buffer): void {
  try {
    const stampBytes = Buffer.from(stamp, 'utf8');
    const head = Buffer.alloc(BLOB_MAGIC.length + 2);
    head.write(BLOB_MAGIC, 'latin1');
    head.writeUInt16LE(stampBytes.length, BLOB_MAGIC.length);
    const file = blobFile(indexPath, tag);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, Buffer.concat([head, stampBytes, data]));
    fs.renameSync(tmp, file);
  } catch {
    // A cache that cannot be written is only a missed optimisation.
  }
}

export function saveTable(indexPath: string, field: number, stamp: string, t: StoredTable): void {
  try {
    const count = t.offsets.length;
    const stampBytes = Buffer.from(stamp, 'utf8');
    let keyBytes = 0;
    for (const k of t.firstKeys) keyBytes += 2 + k.length;
    const buf = Buffer.alloc(MAGIC.length + 2 + stampBytes.length + 4 + count * 12 + keyBytes);
    let p = buf.write(MAGIC, 'latin1');
    p = buf.writeUInt16LE(stampBytes.length, p);
    p += stampBytes.copy(buf, p);
    p = buf.writeUInt32LE(count, p);
    for (let i = 0; i < count; i++) p = buf.writeDoubleLE(t.offsets[i], p);
    for (let i = 0; i < count; i++) p = buf.writeUInt32LE(t.lengths[i], p);
    for (const k of t.firstKeys) {
      p = buf.writeUInt16LE(k.length, p);
      p += k.copy(buf, p);
    }
    const file = cacheFile(indexPath, field);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, file);
  } catch {
    // A cache that cannot be written is only a missed optimisation.
  }
}
