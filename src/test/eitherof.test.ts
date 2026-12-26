import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anyOf, wanted } from '../search/numbers.js';

test('either of several substrings', () => {
  const either = anyOf([wanted('моральный вред'), wanted('морального вреда')]);
  assert.ok(either.test('компенсация морального вреда') && either.test('моральный вред') && !either.test('вред'));
  assert.deepEqual(either.forms('компенсация морального вреда'), []);
});
