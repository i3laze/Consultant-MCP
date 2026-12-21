import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandAlternatives, MAX_ALTERNATIVES, parseQuery, phraseSpans, suspiciousAlternatives } from '../search/search.js';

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
