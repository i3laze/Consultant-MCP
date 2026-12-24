import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bankGroup, GROUP_NAMES } from '../bankgroups.js';

const BANKS = ['LAW', 'ARB', 'ACN', 'AMS', 'RAPS001', 'RAPS021', 'MARB', 'KSOJ001', 'KSOJF', 'SOCN', 'SOAS', 'SIP', 'SPB', 'PSR'];
const of = (name: string): string[] => BANKS.filter((b) => bankGroup(name)!.test(b));

test('a group of courts brings its banks only', () => {
  assert.deepEqual(of('Кассация'), ['ACN', 'AMS', 'KSOJ001', 'KSOJF', 'SIP']);
  assert.deepEqual(of('арбитражная  кассация'), ['ACN', 'AMS', 'SIP']);
  assert.deepEqual(of('кассация общей юрисдикции'), ['KSOJ001', 'KSOJF']);
  assert.deepEqual(of('апелляция'), ['RAPS001', 'RAPS021', 'MARB', 'SOCN', 'SOAS']);
  assert.deepEqual(of('арбитражная апелляция'), ['RAPS001', 'RAPS021', 'MARB']);
  assert.deepEqual(of('апелляция сою'), ['MARB', 'SOCN', 'SOAS']);
  assert.deepEqual(of('суды общей юрисдикции'), ['MARB', 'KSOJ001', 'KSOJF', 'SOCN', 'SOAS']);
  assert.deepEqual(of('высшие суды'), ['ARB']);
  assert.ok(bankGroup('проводки')!.test('KOR') && bankGroup('последние изменения')!.test('IPNK') && bankGroup('консультации')!.test('QUEST'));
  assert.equal(bankGroup('LAW'), undefined);
  for (const n of GROUP_NAMES) assert.ok(bankGroup(n));
});
