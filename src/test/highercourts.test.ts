import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCourtBank } from '../bankgroups.js';
import { actKey, monthsBefore, rankActs, type CitedAct } from '../index/highercourts.js';
import { TopHits } from '../search/tophits.js';

const act = (title: string, date: string, cases: number): CitedAct => ({ bank: undefined as never, id: cases, title, date, cases });

test('editions of one act and its copies have one key', () => {
  const plain = actKey('Постановление Пленума Верховного Суда РФ от 17.03.2004 N 2 "О применении Кодекса"');
  assert.equal(actKey('Постановление Пленума Верховного Суда РФ от 17.03.2004 N 2 (ред. от 09.12.2025)  "О применении Кодекса"'), plain);
  assert.notEqual(actKey('Постановление Пленума Верховного Суда РФ от 17.03.2004 N 3 "О применении Кодекса"'), plain);
});

test('recent acts need two cases, main ones a quarter of them', () => {
  const news = act('Постановление Конституционного Суда РФ N 34-П', '2026-05-26', 13);
  const plenum = act('Пленум N 31', '2022-11-08', 74);
  const general = act('Пленум N 25', '2015-06-23', 14);
  const procedure = act('Пленум N 13 "О применении Арбитражного процессуального кодекса"', '2020-06-30', 60);
  const once = act('Определение', '2026-06-01', 1);
  const r = rankActs([general, news, once, procedure, plenum], 100, monthsBefore('2026-10-03', 18));
  assert.deepEqual([r.recent, r.main], [[news], [plenum]]);
  const bySupreme = { ...once, bySupreme: true };
  assert.deepEqual(rankActs([once, bySupreme], 13, '2025-04-03').recent, [bySupreme]);
  assert.equal(monthsBefore('2026-10-03', 18), '2025-04-03');
  assert.equal(monthsBefore('2026-01-31', 1), '2025-12-31');
});

test('the newest hits are kept apart from the best ones', () => {
  const top = new TopHits({ best: 1, newest: 0, recent: 2 });
  for (let id = 1; id <= 60; id++) top.add({ bank: 'X', id, score: -id, date: id });
  assert.deepEqual(top.list().map((h) => h.id), [1]);
  assert.deepEqual(top.recent().map((h) => h.id), [60, 59]);
});

test('court banks', () => {
  for (const b of ['ARB', 'KSOJ004', 'AMS', 'RAPS017', 'SOCN', 'SIP']) assert.ok(isCourtBank(b), b);
  for (const b of ['LAW', 'PAP', 'PAS', 'QUEST']) assert.ok(!isCourtBank(b), b);
});
