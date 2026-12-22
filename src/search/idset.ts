/**
 * A set of document ids as a bit array: one bit per id up to the greatest, instead of ~40 bytes per id in a Set.
 * A court bank has millions of documents, and every bank keeps several such sets (hidden, superseded, not in force).
 */
export class IdSet implements Iterable<number> {
  private bits: Uint8Array;
  private count = 0;

  constructor(capacity = 0) {
    this.bits = new Uint8Array((capacity >> 3) + 1);
  }

  static of(ids: Iterable<number>): IdSet {
    const s = new IdSet();
    for (const id of ids) s.add(id);
    return s;
  }

  /** The bits, for a cache file. */
  bytes(): Uint8Array {
    return this.bits;
  }

  /** Bits saved by bytes(), with the size the set had. */
  static fromBytes(bits: Uint8Array, count: number): IdSet {
    const s = new IdSet();
    s.bits = bits;
    s.count = count;
    return s;
  }

  get size(): number {
    return this.count;
  }

  add(id: number): void {
    const byte = id >> 3;
    if (byte >= this.bits.length) {
      const grown = new Uint8Array(Math.max(byte + 1, this.bits.length * 2));
      grown.set(this.bits);
      this.bits = grown;
    }
    const mask = 1 << (id & 7);
    if (!(this.bits[byte] & mask)) {
      this.bits[byte] |= mask;
      this.count++;
    }
  }

  delete(id: number): void {
    if (!this.has(id)) return;
    this.bits[id >> 3] &= ~(1 << (id & 7));
    this.count--;
  }

  has(id: number): boolean {
    const byte = id >> 3;
    return id >= 0 && byte < this.bits.length && (this.bits[byte] & (1 << (id & 7))) !== 0;
  }

  *[Symbol.iterator](): Iterator<number> {
    const bits = this.bits;
    for (let byte = 0; byte < bits.length; byte++) {
      const b = bits[byte];
      if (!b) continue;
      for (let k = 0; k < 8; k++) if (b & (1 << k)) yield (byte << 3) | k;
    }
  }
}

/** What a filter of documents needs: IdSet and Set both fit. */
export interface IdFilter extends Iterable<number> {
  readonly size: number;
  has(id: number): boolean;
}
