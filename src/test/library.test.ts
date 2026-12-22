import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Library } from '../base/base.js';

test('a database deleted while the server runs leaves the others working, and returns when it is back', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'consultant-library-'));
  try {
    const roots = ['One', 'Two'].map((n) => path.join(tmp, n));
    const lib = new Library();
    const create = (root: string): void => {
      fs.mkdirSync(path.join(root, 'BASE', 'LAW'), { recursive: true });
      fs.writeFileSync(path.join(root, 'BASE', 'BASELIST.CFG'), 'LAW\r\n');
    };
    for (const root of roots) {
      create(root);
      lib.add(root);
    }
    assert.deepEqual(lib.missing, []);
    fs.rmSync(roots[0], { recursive: true });
    assert.deepEqual(lib.bases.map((b) => b.root), [roots[1]]);
    assert.deepEqual(lib.missing, [roots[0]]);
    assert.equal(lib.findBank('LAW')?.base.root, roots[1]);
    create(roots[0]);
    assert.equal(lib.bases.length, 2);
    assert.deepEqual(lib.missing, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
