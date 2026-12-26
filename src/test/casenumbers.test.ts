import assert from 'node:assert/strict';
import { test } from 'node:test';
import { besidesCase, caseNumbers } from '../search/casenumbers.js';

test('numbers of cases are found among the words', () => {
  assert.deepEqual(caseNumbers('чем закончилось дело А40-66262/2020'), ['А40-66262/2020']);
  assert.deepEqual(caseNumbers('305-ЭС19-16942(2) субсидиарная ответственность'), ['305-ЭС19-16942(2)']);
  assert.deepEqual(caseNumbers('определение 88-26577/2022 неустойка'), ['88-26577/2022']);
  // The state of a global expression does not carry over to the next call.
  assert.deepEqual(caseNumbers('А40-66262/2020'), caseNumbers('А40-66262/2020'));
});

test('contracts, bills and laws are no cases', () => {
  for (const s of ['договор N 33-1234/2022 неустойка', 'законопроект 818636-8', '44-ФЗ', 'СП 2.4.3648-20', 'ставка 5-10 процентов']) assert.deepEqual(caseNumbers(s), [], s);
});

test('the words without the number are left', () => {
  assert.equal(besidesCase('определение 88-26577/2022 неустойка по кредиту'), 'неустойка кредиту');
  assert.equal(besidesCase('чем кончилось дело N А40-66262/2020'), '');
});
