import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { bankName, describeBanks } from '../banknames.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const available = Base.resolveBaseDir(ROOT) !== undefined;

test('banks are named by code, numbered ones by their number', () => {
  assert.equal(bankName('RAPS013'), '13 арбитражный апелляционный суд');
  assert.equal(bankName('KSOJ002'), '2 кассационный суд общей юрисдикции');
  assert.match(bankName('SOCN')!, /регионов, 2 кассационный округ/);
  assert.equal(bankName('NOSUCH'), undefined);
});

test('the list names every bank once; runs show only what is installed', () => {
  const codes = ['LAW', 'ACN', 'RAPS001', 'RAPS002', 'RAPS003', 'RAPS011', 'KSOJ004', 'KSOJF', 'NOSUCH'];
  const d = describeBanks(codes.map((code) => ({ code, title: bankName(code) })));
  assert.deepEqual(Object.keys(d), ['Законодательство', 'Суды', 'Другие банки']);
  assert.match(d['Суды'], /RAPS001–003, 011 арбитражные апелляционные суды/);
  assert.match(d['Суды'], /KSOJ004 4 кассационный суд/);
  assert.match(d['Суды'], /KSOJF Кассационный военный суд/);
  assert.equal(d['Другие банки'], 'NOSUCH');
});

test('every bank of the installed database has a name', { skip: !available }, () => {
  assert.deepEqual(new Base(ROOT).installedBanks().map((b) => b.name).filter((n) => !bankName(n)), []);
});
