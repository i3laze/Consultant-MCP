/**
 * Generic container used by every ConsultantPlus data file.
 *
 * A record is: tag (uint16 LE), total length including this 8-byte header
 * (uint32 LE at +2), two bytes of flags, then the payload. Records nest:
 * a payload is often itself a sequence of records.
 */

export const HEADER = 8;

export interface Rec {
  tag: number;
  /** Offset of the record header inside the buffer it was parsed from. */
  start: number;
  /** Offset one past the record's last byte. */
  end: number;
  /** Payload without the 8-byte header (a view, not a copy). */
  body: Buffer;
}

/** Iterate sibling records laid out back to back in buf[from..to). Stops at the first malformed header. */
export function* records(buf: Buffer, from = 0, to = buf.length): Generator<Rec> {
  let p = from;
  while (p + HEADER <= to) {
    const len = buf.readUInt32LE(p + 2);
    if (len < HEADER || p + len > to) return;
    yield { tag: buf.readUInt16LE(p), start: p, end: p + len, body: buf.subarray(p + HEADER, p + len) };
    p += len;
  }
}

export function find(buf: Buffer, tag: number): Rec | undefined {
  for (const r of records(buf)) if (r.tag === tag) return r;
  return undefined;
}

export function findAll(buf: Buffer, tag: number): Rec[] {
  const out: Rec[] = [];
  for (const r of records(buf)) if (r.tag === tag) out.push(r);
  return out;
}

/** Follow a chain of nested tags, throwing a readable error when one is missing. */
export function dig(buf: Buffer, ...tags: number[]): Buffer {
  let cur = buf;
  for (const tag of tags) {
    const r = find(cur, tag);
    if (!r) throw new Error(`record 0x${tag.toString(16)} not found`);
    cur = r.body;
  }
  return cur;
}
