import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorityForms } from '../search/requisites.js';

const has = (asked: string, recorded: string): boolean => authorityForms(asked).some((f) => recorded.toUpperCase().includes(f));

test('authorities by the names people use', () => {
  assert.ok(has('Правительство Московской области', 'Правительство Московской обл.'));
  assert.ok(has('ЦБ РФ', 'Банк России / Центральный банк Российской Федерации'));
  assert.ok(has('Центробанк', 'Банк России'));
  assert.ok(has('Мосгордума', 'Московская городская Дума'));
  assert.ok(has('Минфин РФ', 'Минфин России / Министерство финансов Российской Федерации'));
  assert.ok(has('Правительство города Москвы', 'Правительство Москвы'));
  assert.ok(has('Конституционный Суд', 'Конституционный Суд РФ'));
});

test('an alias stands for the whole name only', () => {
  assert.ok(!has('Правительство Московской области', 'Правительство Ленинградской обл.'));
  assert.ok(!has('Минфин', 'Минюст России'));
});
