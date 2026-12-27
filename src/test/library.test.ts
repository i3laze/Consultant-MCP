import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Base, Library } from '../base/base.js';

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

test('the mark of a database changes with the HDT file of a bank and with their number', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'consultant-mark-'));
  try {
    const at = (...p: string[]): string => path.join(tmp, 'BASE', ...p);
    for (const bank of ['LAW', 'ARB']) {
      fs.mkdirSync(at(bank), { recursive: true });
      for (const ext of ['HDT', 'NX1']) fs.writeFileSync(at(bank, `${bank}.${ext}`), '');
      fs.utimesSync(at(bank, `${bank}.HDT`), 1000, 1000);
    }
    fs.writeFileSync(at('BASELIST.CFG'), 'LAW\r\nARB\r\n');
    const base = new Base(tmp);
    const first = base.updateMark();
    fs.utimesSync(at('LAW', 'LAW.NX1'), 5000, 5000);
    assert.equal(base.updateMark(), first);
    fs.utimesSync(at('ARB', 'ARB.HDT'), 2000, 2000);
    const second = base.updateMark();
    assert.notEqual(second, first);
    fs.rmSync(at('LAW', 'LAW.HDT'));
    assert.notEqual(base.updateMark(), second);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
