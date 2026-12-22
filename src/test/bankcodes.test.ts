import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { bankSubjects } from '../index/bankcodes.js';
import { findRubrics } from '../index/rubricator.js';
import { indexOf } from '../search/bankindex.js';
import { requisiteFilter } from '../search/requisites.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const base = Base.resolveBaseDir(ROOT) === undefined ? undefined : new Base(ROOT);

test('every code in use has a name in the dictionary found for its field', { skip: !base }, () => {
  const fields: Record<string, number[]> = { PAS: [267, 268], KOR: [29, 62, 61], MED: [29, 61], INT: [29, 61], PPS: [29, 49] };
  for (const [name, expected] of Object.entries(fields)) {
    const bank = base!.bank(name);
    if (!bank) continue;
    const subjects = bankSubjects(bank);
    assert.deepEqual(subjects.map((s) => s.field).filter((f) => f !== 61), expected.filter((f) => f !== 61), name);
    for (const { field, rubrics } of subjects) {
      for (const code of indexOf(bank).codeCounts([field]).keys()) assert.ok(rubrics.has(code), `${name} ${field} ${code}`);
    }
  }
});

test('codes of the own dictionary of a bank join those of the common classifier', { skip: !base?.bank('PAS') }, () => {
  const pas = base!.bank('PAS')!;
  const { rubrics } = bankSubjects(pas).find((s) => s.field === 268)!;
  const codes = findRubrics(rubrics, 'антидемпинговые меры').map((r) => r.code);
  assert.equal(codes.length, 1);
  const own = [{ fields: [268], codes }];
  const ids = requisiteFilter(pas, { codes: [{ fields: [73], codes: [], own: { PAS: own } }] })!;
  assert.ok(ids.size > 100);
  assert.equal(requisiteFilter(pas, { codes: [{ fields: [73], codes: [], own: { KOR: own } }] })!.size, 0);
  for (const id of [...ids].slice(0, 5)) {
    const v = pas.cardFields(id).get(268)!;
    assert.ok(Array.from({ length: v.length / 2 }, (_, k) => v.readUInt16LE(k * 2)).includes(codes[0]), `card ${id}`);
  }
});
