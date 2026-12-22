import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { DataFile } from '../format/file.js';
import { readPageDirectory } from '../index/pagedirectory.js';
import { entries, layout } from '../index/pages.js';
import { readSections } from '../index/sections.js';

const TEXT_WORDS = 134;
const ROOTS = [process.env.CONSULTANT_TEST_BASE ?? 'D:\\Consultant_Bel', process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant'];
const root = ROOTS.find((r) => Base.resolveBaseDir(r));
/** Small banks: every page of their index is read. */
const banks = root
  ? new Base(root)
      .installedBanks()
      .filter((b) => !b.problem() && b.hasFile('NX2'))
      .sort((a, b) => a.documentCount() - b.documentCount())
      .slice(0, 8)
  : [];

test("the program's page directory agrees with every page of the index", { skip: !banks.length }, () => {
  for (const bank of banks) {
    const file = new DataFile(bank.file('NX2'));
    const section = readSections(file).find((s) => s.field === TEXT_WORDS)!;
    const dir = readPageDirectory(file, section);
    assert.ok(dir, bank.name);
    assert.equal(dir.separators.length, dir.runs.length - 1);
    let at = section.start;
    let run = 0;
    let before: Buffer | undefined;
    for (let n = 0; n < dir.offsets.length; n++) {
      assert.equal(dir.offsets[n], at);
      const page = file.read(at, dir.lengths[n]);
      assert.equal(page.readUInt32LE(2), dir.lengths[n]);
      const keys = [...entries(page, layout(page)!)].map((e) => e.key);
      if (n === dir.runs[run + 1]) run++;
      if (n === dir.runs[run]) {
        // The separator lies above every key before it and not above any key of its page.
        const separator = dir.separators.at(run);
        if (before) assert.ok(Buffer.compare(before, separator) < 0);
        assert.ok(Buffer.compare(separator, keys[keys.length - 1]) <= 0);
      } else {
        assert.deepEqual(keys, [before]);
      }
      before = keys[0];
      at += dir.lengths[n];
    }
    assert.equal(at, section.end);
    assert.equal(readPageDirectory(file, { ...section, pointer: 0 }), undefined);
    file.close();
  }
});
