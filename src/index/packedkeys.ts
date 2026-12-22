/**
 * Many short keys in one buffer. Page tables hold a first key per page, and the word indexes of a full Russian
 * installation have millions of pages: one Buffer object per key cost about 100 bytes of heap each.
 */
export class PackedKeys implements Iterable<Buffer> {
  constructor(
    private readonly bytes: Buffer,
    /** Start of key i; key i ends where key i + 1 starts (length + 1 entries). */
    private readonly starts: Uint32Array,
  ) {}

  static pack(keys: readonly Buffer[]): PackedKeys {
    const starts = new Uint32Array(keys.length + 1);
    let total = 0;
    keys.forEach((k, i) => {
      starts[i] = total;
      total += k.length;
    });
    starts[keys.length] = total;
    const bytes = Buffer.allocUnsafe(total);
    keys.forEach((k, i) => k.copy(bytes, starts[i]));
    return new PackedKeys(bytes, starts);
  }

  /** `count` keys, each after its length (u16), from position `at`; undefined unless they end exactly at the end of `buf`. */
  static parse(buf: Buffer, at: number, count: number): PackedKeys | undefined {
    const starts = new Uint32Array(count + 1);
    const bytes = Buffer.allocUnsafeSlow(buf.length - at - count * 2);
    let p = at;
    for (let i = 0; i < count; i++) {
      const len = buf.readUInt16LE(p);
      if (starts[i] + len > bytes.length) return undefined;
      buf.copy(bytes, starts[i], p + 2, p + 2 + len);
      starts[i + 1] = starts[i] + len;
      p += 2 + len;
    }
    return p === buf.length ? new PackedKeys(bytes, starts) : undefined;
  }

  get length(): number {
    return this.starts.length - 1;
  }

  /** Key i, as a view (no copy). */
  at(i: number): Buffer {
    return this.bytes.subarray(this.starts[i], this.starts[i + 1]);
  }

  *[Symbol.iterator](): Iterator<Buffer> {
    for (let i = 0; i < this.length; i++) yield this.at(i);
  }
}
