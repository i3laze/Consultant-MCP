import { test } from 'node:test';
import assert from 'node:assert/strict';
import { everydayWords, expandAlternatives, MAX_ALTERNATIVES, parseQuery, phraseSpans, suspiciousAlternatives, tidyQuery } from '../search/search.js';

// Pure functions: no database needed.

test('a query without parentheses stays one query', () => {
  assert.deepEqual(expandAlternatives('возмещение убытк*|убыток'), ['возмещение убытк*|убыток']);
});

test('alternative phrases in parentheses expand, with the words around them', () => {
  assert.deepEqual(expandAlternatives('пикетирование (одним гражданином)|(одним лицом)'), [
    'пикетирование одним гражданином',
    'пикетирование одним лицом',
  ]);
  assert.deepEqual(expandAlternatives('(а б) | (в)'), ['а б', 'в']);
});

test('several blocks multiply, and too many alternatives are refused', () => {
  assert.equal(expandAlternatives('(а)|(б) (в)|(г)').length, 4);
  const many = Array.from({ length: 5 }, () => '(а)|(б)').join(' ');
  assert.ok(2 ** 5 > MAX_ALTERNATIVES);
  assert.throws(() => expandAlternatives(many));
});

test('quoted words become a phrase span; quotes never reach the word list', () => {
  assert.deepEqual(parseQuery('"аренда зданий" ЕНВД'), [['аренда'], ['зданий'], ['ЕНВД']]);
  assert.deepEqual(phraseSpans('"аренда зданий" ЕНВД'), [[0, 1]]);
  assert.deepEqual(phraseSpans('ЕНВД «аренда зданий»'), [[1, 2]]);
  assert.deepEqual(phraseSpans('"аренда" зданий'), []);
  assert.deepEqual(phraseSpans('"аренда зданий'), []);
  // Quotes around alternatives survive the expansion.
  const [first, second] = expandAlternatives('"(массовых мероприятий)|(массового мероприятия)" повторное');
  assert.deepEqual(phraseSpans(first), [[0, 1]]);
  assert.deepEqual(parseQuery(second), [['массового'], ['мероприятия'], ['повторное']]);
});

test('| between different words is flagged, forms of one word are not', () => {
  assert.deepEqual(suspiciousAlternatives(parseQuery('пикетирование одним гражданином|одним лицом')), ['гражданином|одним']);
  assert.deepEqual(suspiciousAlternatives(parseQuery('убыток|убытков возмещение*')), []);
});

test('numbers with hyphens and names with commas become words of the index', () => {
  assert.equal(tidyQuery('неустойка 305-ЭС23-2969'), 'неустойка "305 ЭС 23 2969"');
  assert.equal(tidyQuery('"закупок товаров, работ, услуг"'), '"закупок товаров работ услуг"');
  assert.equal(tidyQuery('"14-6/ООГ-1756"'), '"14 6 ООГ 1756"');
  assert.equal(tidyQuery('закон № 44-ФЗ - убытк*, договор'), 'закон  "44 ФЗ"  убытк* договор');
  assert.equal(tidyQuery('купля-продажа|мена'), '("купля продажа")|(мена)');
  // With spaces round the bar these are words to choose from, without them forms of one.
  for (const q of ['командировка | аванс', 'командировка |аванс', '(командировка | аванс)']) assert.equal(tidyQuery(q), '(командировка)|(аванс)');
  assert.deepEqual(expandAlternatives(tidyQuery('(подряд | аренда) неустойка')), ['подряд неустойка', 'аренда неустойка']);
  assert.equal(tidyQuery('выплата|выплаты'), 'выплата|выплаты');
});

test('what the index understands is left alone, and so is a misplaced star', () => {
  for (const q of ['процент* (предварительной оплаты)|(предоплаты) поставк*', 'день|дня «срок договора»', '(а б) | (в)', '*слово', 'сл*во']) assert.equal(tidyQuery(q), q);
});

test('phrases joined by "|" are alternatives with or without parentheses', () => {
  const both = ['неустойка снижена судом', 'неустойка уменьшена судом'];
  const plain = (q: string) => expandAlternatives(tidyQuery(q)).map((s) => s.replace(/["«»]/g, ''));
  assert.deepEqual(plain('"неустойка снижена"|"неустойка уменьшена" судом'), both);
  assert.deepEqual(plain('("неустойка снижена" | "неустойка уменьшена") судом'), both);
  assert.deepEqual(plain('("неустойка снижена")|"неустойка уменьшена" судом'), both);
  assert.deepEqual(plain('«неустойка снижена»|пени'), ['неустойка снижена', 'пени']);
  assert.deepEqual(phraseSpans(expandAlternatives(tidyQuery('"неустойка снижена"|"неустойка уменьшена"'))[1]), [[0, 1]]);
  for (const q of ['"брокер"|"дилер" сделка', '(а б)|(в г) д', '"а б" "в г"']) assert.equal(tidyQuery(q), q);
});

test('a question in everyday words is told from a term and from a prepared query', () => {
  for (const q of ['штраф за превышение скорости с камеры', 'шумят соседи', 'возврат "фактически понесенных расходов"']) assert.ok(everydayWords(q), q);
  for (const q of ['неустойка', 'расторжен* договор подряда', 'пени|неустойка договор подряда', 'А40-16212/2023']) assert.ok(!everydayWords(q), q);
});
