import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DataFile, SequentialReader } from '../format/file.js';

test('reading in large pieces gives the same bytes as reading each part', () => {
  const name = path.join(os.tmpdir(), `consultant-file-${process.pid}.bin`);
  const data = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 251));
  fs.writeFileSync(name, data);
  const file = new DataFile(name);
  try {
    // A piece shorter than some of the parts asked for, and an area that ends before the file does.
    const reader = new SequentialReader(file, 4000, 64);
    for (let at = 0, k = 0; at < 4000; at += 1 + (k++ % 90)) {
      assert.deepEqual(reader.at(at, 30), data.subarray(at, at + 30));
      assert.deepEqual(reader.at(at, 100), data.subarray(at, at + 100));
    }
    assert.deepEqual(reader.at(4990, 96), data.subarray(4990));
    assert.equal(reader.at(6000, 96).length, 0);
  } finally {
    file.close();
    fs.rmSync(name);
  }
});
