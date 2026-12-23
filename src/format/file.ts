import * as fs from 'node:fs';

/**
 * Read-only random access to one database file.
 *
 * The descriptor is opened lazily and kept. `stamp` (size + mtime) lets callers
 * notice that the database was updated underneath a long-lived process.
 */
/**
 * How long a file's stamp is trusted before the file is looked at again. A search reads thousands of
 * cards and pages and asked the file system for the stamp each time (a fifth of a title search);
 * an update of the database is now noticed within this time instead of at once.
 */
export const STAMP_TTL_MS = 1500;

/** Files with an open descriptor. */
const opened = new Set<DataFile>();

/** Closes every file; each is opened again by its next read. */
export function closeFiles(): void {
  for (const f of [...opened]) f.close();
}

export class DataFile {
  private fd: number | undefined;
  private stamped: { at: number; value: string } | undefined;

  constructor(readonly path: string) {}

  exists(): boolean {
    return fs.existsSync(this.path);
  }

  private open(): number {
    if (this.fd === undefined) {
      this.fd = fs.openSync(this.path, 'r');
      opened.add(this);
    }
    return this.fd;
  }

  get size(): number {
    return fs.fstatSync(this.open()).size;
  }

  stamp(): string {
    const now = performance.now();
    if (this.stamped && now - this.stamped.at < STAMP_TTL_MS) return this.stamped.value;
    const st = fs.statSync(this.path);
    const value = `${st.size}:${st.mtimeMs}`;
    this.stamped = { at: now, value };
    return value;
  }

  read(pos: number, len: number): Buffer {
    const buf = Buffer.allocUnsafe(len);
    this.readInto(buf, pos, len);
    return buf;
  }

  /** Reads `len` bytes at `pos` to the start of `buf`. */
  readInto(buf: Buffer, pos: number, len: number): void {
    let got = 0;
    while (got < len) {
      const n = fs.readSync(this.open(), buf, got, len - got, pos + got);
      if (n === 0) throw new Error(`short read in ${this.path} at ${pos + got}`);
      got += n;
    }
  }

  /** Like read(), but clamps to the end of the file instead of throwing. */
  readUpTo(pos: number, len: number): Buffer {
    const size = this.size;
    if (pos >= size) return Buffer.alloc(0);
    return this.read(pos, Math.min(len, size - pos));
  }

  close(): void {
    if (this.fd !== undefined) {
      fs.closeSync(this.fd);
      this.fd = undefined;
      opened.delete(this);
    }
  }
}

/**
 * Reads a file from one end to the other in large pieces. A walk over the pages of an index with small reads waits
 * for the disk at every page: about 100 MB/s on an SSD that reads 1 GB/s this way.
 */
export class SequentialReader {
  private buf = Buffer.alloc(0);
  private start = 0;
  private have = 0;
  private readonly size: number;

  /** `end`: where the walk will stop, so that a small area does not take a whole piece. */
  constructor(
    private readonly file: DataFile,
    private readonly end: number,
    private readonly piece = 4 * 1024 * 1024,
  ) {
    this.size = file.size;
  }

  /** The bytes at `pos` (fewer at the end of the file). The buffer is overwritten by later calls: copy what is kept. */
  at(pos: number, len: number): Buffer {
    const wanted = Math.max(0, Math.min(len, this.size - pos));
    if (pos < this.start || pos + wanted > this.start + this.have) {
      const count = Math.min(this.size - pos, Math.max(wanted, Math.min(this.piece, this.end - pos)));
      if (this.buf.length < count) this.buf = Buffer.allocUnsafeSlow(count);
      this.file.readInto(this.buf, pos, count);
      this.start = pos;
      this.have = count;
    }
    return this.buf.subarray(pos - this.start, pos - this.start + wanted);
  }
}
