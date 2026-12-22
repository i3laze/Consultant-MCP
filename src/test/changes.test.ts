import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { actText, bySuccession, changedParagraphs, changeHistory, compareTexts } from '../index/changes.js';
import { editions, type Edition } from '../index/editions.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const law = Base.resolveBaseDir(ROOT) === undefined ? undefined : new Base(ROOT).bank('LAW');

const BEFORE = ['Глава 1. Общее', 'Статья 1. Предмет', 'Срок равен трем годам.', 'Статья 2. Лица', 'Один.', 'Статья 3. Старая', 'Текст.', 'Статья 4. Лишняя', 'Текст.', 'Глава 2. Иное'];
const AFTER = [
  'Глава 1. Общее', 'Статья 1. Предмет', '(в ред. Федерального закона от 01.02.2026 N 5-ФЗ)', 'Срок равен пяти годам.',
  'Статья 2. Лица', 'Один.', 'Статья 2.1. Новая', '(введена Федеральным законом от 02.02.2026 N 6-ФЗ)', 'Текст.',
  'Статья 3. Утратила силу. - Федеральный закон от 03.02.2026 N 7-ФЗ.', 'Глава 2. Другое',
];

test('articles changed, added, repealed and removed, with the acts that did it', () => {
  const changes = compareTexts(actText(BEFORE), actText(AFTER));
  assert.deepEqual(changes.map((c) => [c.number, c.kind, c.acts]), [
    ['1', 'changed', ['от 01.02.2026 N 5-ФЗ']],
    ['2.1', 'added', ['от 02.02.2026 N 6-ФЗ']],
    ['3', 'repealed', ['от 03.02.2026 N 7-ФЗ']],
    ['4', 'removed', []],
  ]);
  assert.deepEqual([changes[0].was, changes[0].now], [['Срок равен трем годам.'], ['Срок равен пяти годам.']], 'the note is not a change of the norm');
  assert.equal(compareTexts(actText(BEFORE), actText(AFTER), '2-1').length, 1);
  assert.equal(compareTexts(actText(BEFORE), actText(AFTER), '2').length, 0);
});

test('an act without articles is compared as a whole; a new note alone is no change', () => {
  assert.deepEqual(compareTexts(actText(['1. Один']), actText(['1. Один', '2. Два'])).map((c) => [c.number, c.kind, c.now]), [['', 'changed', ['2. Два']]]);
  assert.deepEqual(compareTexts(actText(['1. Один']), actText(['1. Один', '(п. 1 в ред. Приказа от 01.02.2026 N 5)'])), []);
});

test('changed paragraphs are paired and cut to the difference', () => {
  const start = `1. ${'слово '.repeat(100)}`;
  const [pair, extra] = changedParagraphs({ was: [`${start}три года`], now: [`${start}пять лет`, 'Новый абзац.'] }, 120);
  assert.ok(pair.was!.startsWith('… ') && pair.was!.endsWith('три года') && pair.was!.length < 130);
  assert.ok(pair.now!.endsWith('пять лет'));
  assert.deepEqual(extra, { now: 'Новый абзац.' });
});

test('editions follow each other by the day they take effect', () => {
  const e = (id: number, from: string | null, editionDate: string) => ({ id, from, editionDate }) as Edition;
  assert.deepEqual(bySuccession([e(1, null, '2010-01-01'), e(2, '2026-09-01', '2026-01-01'), e(3, '2026-02-01', '2026-02-01')]).map((x) => x.id), [1, 3, 2]);
});

test('the Civil Code: history of article 196', { skip: !law }, async () => {
  const chain = editions(law!, 536617, '2026-10-30').editions;
  const h = await changeHistory(law!, chain, { article: '196', since: '2013-01-01', until: '2026-06-30', timeLimit: 60_000, maxEntries: 40 });
  assert.deepEqual(h.entries.map((x) => x.edition.id), [536617, 153956, 146225]);
  assert.equal(h.stoppedAt, undefined);
  const cut = await changeHistory(law!, chain, { since: '2013-01-01', until: '2026-06-30', timeLimit: 60_000, maxEntries: 1 });
  assert.equal(cut.entries.length, 1);
  assert.ok(cut.stoppedAt! < '2026-06-10');
});
