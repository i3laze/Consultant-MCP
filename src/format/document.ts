import * as zlib from 'node:zlib';
import { records, HEADER } from './records.js';

const MAX_STREAM = 64 * 1024 * 1024;
const ZLIB_MAGIC = 0x78;

export const DOC_BLOCK = 0x80ea;

export function inflate(body: Buffer): Buffer {
  return zlib.inflateSync(body, { maxOutputLength: MAX_STREAM });
}

/**
 * Card (DT1) block: record 0x80ec lists (field id, length) pairs in tables
 * 0x16c (1-byte lengths), 0x16d (2-byte) and 0x16e (3-byte, fields over 64 KB), or 0x36c..0x36e with
 * 2-byte field ids; record 241 is one zlib
 * stream with the field values concatenated in the same order.
 */
export function parseCardFields(block: Buffer): Map<number, Buffer> {
  // A block can hold several (layout, stream) pairs; the k-th layout describes the k-th record 241.
  const layouts: Buffer[] = [];
  const streams: Buffer[] = [];
  for (const r of records(block, HEADER)) {
    if (r.tag === 0x80ec) layouts.push(r.body);
    else if (r.tag === 241) streams.push(r.body);
  }
  const fields = new Map<number, Buffer>();
  for (let k = 0; k < layouts.length; k++) {
    const described: [number, number][] = [];
    for (const table of records(layouts[k])) {
      // Low byte 0x6c..0x6e: 1-, 2- or 3-byte lengths. High byte 1: 1-byte field ids; 3: 2-byte ids
      // (federal court practice, whose cards have field ids above 255).
      const lo = table.tag & 0xff;
      const hi = table.tag >> 8;
      if (lo < 0x6c || lo > 0x6e || (hi !== 1 && hi !== 3)) continue;
      const idBytes = hi === 1 ? 1 : 2;
      const lenBytes = lo - 0x6b;
      const step = idBytes + lenBytes;
      for (let p = 0; p + step <= table.body.length; p += step) {
        described.push([table.body.readUIntLE(p, idBytes), table.body.readUIntLE(p + idBytes, lenBytes)]);
      }
    }
    const stream = streams[k];
    if (described.length === 0 || !stream || stream[0] !== ZLIB_MAGIC) continue;
    const data = inflate(stream);
    let at = 0;
    for (const [id, len] of described) {
      if (!fields.has(id)) fields.set(id, data.subarray(at, at + len));
      at += len;
    }
    if (at !== data.length) throw new Error(`card layout mismatch: ${at} of ${data.length} bytes described`);
  }
  return fields;
}

/**
 * Text (DT2) block: each record 241 holds records 373, each a zlib stream of
 * CP866 text. Returns the raw decompressed streams in order.
 */
export function textStreams(block: Buffer): Buffer[] {
  return textPieces(block).map((p) => inflate(p));
}

/** The pictures kept with a text, each to be unpacked when it is wanted. */
export function picturesOf(block: Buffer): (() => Buffer)[] {
  const out: (() => Buffer)[] = [];
  for (const part of records(block, HEADER)) {
    if (part.tag !== 241 || part.body.length < HEADER || part.body.readUInt16LE(0) !== 381) continue;
    for (const piece of records(part.body)) {
      if (piece.tag !== 381) continue;
      out.push(() => {
        for (const r of records(piece.body)) if (r.tag === 0x180) return r.body[0] === ZLIB_MAGIC ? inflate(r.body) : r.body;
        return Buffer.alloc(0);
      });
    }
  }
  return out;
}

/** The still compressed streams of a text block, in order: inflate them one by one to read a document lazily. */
export function textPieces(block: Buffer): Buffer[] {
  const out: Buffer[] = [];
  for (const part of records(block, HEADER)) {
    if (part.tag !== 241 || part.body.length === 0 || part.body[0] === ZLIB_MAGIC) continue;
    for (const piece of records(part.body)) {
      if (piece.tag === 373 && piece.body[0] === ZLIB_MAGIC) out.push(piece.body);
    }
  }
  return out;
}
