import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropBegun } from '../search/bankindex.js';
import { IdSet } from '../search/idset.js';
import { packDate } from '../search/requisites.js';
import { courtNames } from '../search/search.js';
import { passages, snippet, snippets } from '../search/snippet.js';

test('matches whose surroundings meet make one passage', () => {
  assert.deepEqual(passages([{ index: 27 }, { index: 63 }, { index: 66 }, { index: 68, through: 69 }], 2, 71), [
    { from: 25, to: 30, matches: [27] },
    { from: 61, to: 71, matches: [63, 66, 68] },
  ]);
  assert.deepEqual(passages([{ index: 0 }, { index: 9 }], 1, 10), [
    { from: 0, to: 2, matches: [0] },
    { from: 8, to: 10, matches: [9] },
  ]);
});

test('an act that waited for its day is in force from that day on', () => {
  const set = IdSet.of([5, 6, 7]);
  const awaiting = { ids: Uint32Array.from([5, 6]), codes: Uint16Array.from([packDate('2026-11-03'), packDate('2027-01-23')]) };
  dropBegun(set, awaiting, '2026-11-02');
  assert.deepEqual([...set], [5, 6, 7]);
  dropBegun(set, awaiting, '2026-11-03');
  dropBegun(set, awaiting, '2026-12-22');
  assert.deepEqual([...set], [6, 7]);
  assert.equal(set.size, 2);
});

test('a supreme court is searched under its full and its short name', () => {
  assert.deepEqual(courtNames('кодекс гражданский'), ['кодекс гражданский']);
  assert.deepEqual(courtNames('пленума высшего арбитражного суда аренды'), ['пленума высшего арбитражного суда аренды', 'пленума ВАС аренды']);
  assert.deepEqual(courtNames('Пленума ВС РФ'), ['Пленума ВС РФ', 'Пленума Верховн* Суд* РФ']);
  assert.ok(courtNames('пленума Верховного Суда Российской Федерации').includes('пленума Верховного Суда РФ'));
  // A word that only begins like the abbreviation is not one.
  assert.deepEqual(courtNames('ВСЕРОССИЙСКИЙ вас'), ['ВСЕРОССИЙСКИЙ вас']);
});

test('the snippet of an amending act skips its publications and goes on to the amendments', () => {
  const list = `(Собрание законодательства Российской Федерации, ${'2002, N 1, ст. 1; '.repeat(20)})`;
  const act = [`Внести в Кодекс ${list} следующие изменения:`, '', '1) в статье 3.5 слова исключить;', 'конец'];
  assert.deepEqual(snippet(act, [['КОДЕКС']]), { paragraph: 0, text: 'Внести в Кодекс (…) следующие изменения: 1) в статье 3.5 слова исключить; конец' });
  // Asked for by its own words, the list is shown.
  assert.match(snippet(act, [['ЗАКОНОДАТЕЛЬСТВА']])!.text, /Собрание законодательства/);
});

test('a snippet is taken where the quoted phrase stands', () => {
  const text = ['Гонорар представителя не возвращен, успех дела от него не зависит.', 'Стороны договорились о гонораре успеха в договоре.'];
  assert.equal(snippets(text, [['ГОНОРАР', 'ГОНОРАРЕ'], ['УСПЕХ', 'УСПЕХА']], 1, 360, [[0, 1]])[0].paragraph, 1);
  assert.equal(snippet(text, [['ГОНОРАР', 'ГОНОРАРЕ'], ['УСПЕХ', 'УСПЕХА']])!.paragraph, 0);
});
