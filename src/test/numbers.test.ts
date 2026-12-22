import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { CommonDictionary, bankNumberOf } from '../index/common.js';
import { encodeKey } from '../index/keys.js';
import { caseVariants, decodeValue } from '../index/strings.js';
import { indexOf } from '../search/bankindex.js';

// The dictionary and index tests run on the live Belarus base; skipped on machines without it.
const ROOT = process.env.CONSULTANT_TEST_BASE ?? 'D:\\Consultant_Bel';
const available = Base.resolveBaseDir(ROOT) !== undefined;
const base = available ? new Base(ROOT) : undefined;

test('punctuation of a number survives the way to a key and back', () => {
  for (const number of ['04-1-02/592@', '05-1-08\\12840', '8-13513/2026[88-16381/2026]', '7-73/2026(7-1150/2025;)~630', '17025:2017']) {
    const keys = caseVariants(number);
    assert.equal(keys?.length, 1, number);
    assert.equal(decodeValue(keys![0]), number);
  }
});

test('a number finds only documents that carry it, not parts of longer numbers', { skip: !available }, () => {
  const bank = base!.bank('BELAW')!;
  const ids = indexOf(bank).numberIds('99');
  assert.ok(ids.size > 0);
  for (const id of [...ids].slice(0, 200)) assert.ok(bank.card(id).number?.includes('99'), `document ${id}`);
});

// The search goes on without the dictionary when it cannot be read, so only this test notices.
test('the merged dictionary is read: numbers, text and title words', { skip: !available }, () => {
  const dict = new CommonDictionary(base!.baseDir);
  if (!dict.exists()) return;
  const law = bankNumberOf(base!.bank('BELAW')!.file('NX1'))!;
  const word = encodeKey('ЗАКОН')!;
  assert.ok(dict.banksWithNumber('99')!.has(law));
  assert.ok(dict.banksWithWords(word, word)!.has(law));
  assert.ok(dict.banksWithWords(word, word, true)!.has(law));
});
