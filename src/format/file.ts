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

export class DataFile {
  private fd: number | undefined;
  private stamped: { at: number; value: string } | undefined;

  constructor(readonly path: string) {}

  exists(): boolean {
    return fs.existsSync(this.path);
  }

  private open(): number {
    if (this.fd === undefined) this.fd = fs.openSync(this.path, 'r');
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
    let got = 0;
    while (got < len) {
      const n = fs.readSync(this.open(), buf, got, len - got, pos + got);
      if (n === 0) throw new Error(`short read in ${this.path} at ${pos + got}`);
      got += n;
    }
    return buf;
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
    }
  }
}
