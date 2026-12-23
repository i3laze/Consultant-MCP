import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { headingWords, headingsLike } from '../search/headings.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const law = Base.resolveBaseDir(ROOT) === undefined ? undefined : new Base(ROOT).bank('LAW');

test('words of a question in the words of a law', () => {
  assert.deepEqual(headingWords('Что делать, если задержали зарплату?'), ['ЗАДЕРЖАЛИ', 'ЗАРАБОТНОЙ', 'ПЛАТЫ']);
  assert.deepEqual(headingWords('как развестись'), ['РАСТОРЖЕНИЕ', 'БРАКА']);
});

test('articles by their headings', { skip: !law?.hasFile('NX3') }, () => {
  const [first] = headingsLike(law!, 'размер алиментов на ребенка', 5);
  assert.match(first.text, /^Статья 81\. Размер алиментов/);
  assert.match(law!.paragraphs(first.id)[first.paragraph], /^Статья 81\./);
  assert.match(headingsLike(law!, 'неустойка за просрочку поставки', 5)[0].text, /^Статья 521\./);
  // One word in common is chance; a word alone is no question.
  assert.ok(headingsLike(law!, 'задержка зарплаты компенсация', 5).every((h) => !/судн/i.test(h.text)));
  assert.deepEqual(headingsLike(law!, 'алименты', 5), []);
});
