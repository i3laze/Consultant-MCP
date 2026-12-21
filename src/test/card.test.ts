import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as zlib from 'node:zlib';
import { parseCardFields } from '../format/document.js';

// Pure function: a synthetic card block, no database needed.

/** One record: tag, total length with the 8-byte header, two flag bytes, payload. */
function rec(tag: number, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt16LE(tag, 0);
  head.writeUInt32LE(body.length + 8, 2);
  return Buffer.concat([head, body]);
}

function card(table: number, layout: Buffer, values: Buffer): Buffer {
  const inner = Buffer.concat([rec(0x80ec, rec(table, layout)), rec(241, zlib.deflateSync(values))]);
  return rec(0x80ea, inner);
}

test('card layout with 1-byte field ids', () => {
  const f = parseCardFields(card(0x16c, Buffer.from([9, 5, 4, 2]), Buffer.from('TitleAB')));
  assert.equal(f.get(9)?.toString(), 'Title');
  assert.equal(f.get(4)?.toString(), 'AB');
});

test('card layout with 2-byte field ids (federal court practice, fields above 255)', () => {
  // (id u16, len u8): field 9 of 5 bytes, field 266 of 3 bytes
  const layout = Buffer.from([9, 0, 5, 0x0a, 0x01, 3]);
  const f = parseCardFields(card(0x36c, layout, Buffer.from('Title123')));
  assert.equal(f.get(9)?.toString(), 'Title');
  assert.equal(f.get(266)?.toString(), '123');
});
