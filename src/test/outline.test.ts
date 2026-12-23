import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outline, unitRange } from '../outline.js';
import { aroundMatches } from '../search/snippet.js';

const LONG = 'установленного законодательством порядка '.repeat(15);

test('an article with a very long name is a heading, a long sentence about an article is not', () => {
  const p = [`Статья 7.30.1. Нарушение ${LONG}`, '1. Текст.', `Статья 5 закона применяется при нарушении ${LONG}`, 'Статья 7.30.2. Другое', 'Текст.'];
  assert.deepEqual(outline(p).map((h) => h.number), ['7.30.1', '7.30.2']);
  const range = unitRange(outline(p), p.length, 'article', '7.30.1', 1);
  assert.deepEqual([range?.from, range?.to], [0, 3]);
});

test('a long paragraph is cut to the places of the match, a short one is not', () => {
  assert.equal(aroundMatches('короткий текст 7.30', ['7.30']), undefined);
  const text = `${'а '.repeat(2000)}статья 7.30 ${'б '.repeat(2000)}статья 9.1 ${'в '.repeat(2000)}`;
  const cut = aroundMatches(text, ['7.30', '9.1'])!;
  assert.ok(cut.length < 1500 && cut.startsWith('[…] ') && cut.endsWith(' […]'));
  assert.ok(cut.includes('статья 7.30') && cut.includes('статья 9.1'));
});

test('a title in capitals is joined over its lines', () => {
  const p = ['Глава 49.1. ОСОБЕННОСТИ РЕГУЛИРОВАНИЯ ТРУДА', 'ДИСТАНЦИОННЫХ РАБОТНИКОВ', '(введена Федеральным законом)', 'Глава 50. Прочее', 'ТЕКСТ'];
  assert.deepEqual(outline(p).map((h) => h.text), ['Глава 49.1. ОСОБЕННОСТИ РЕГУЛИРОВАНИЯ ТРУДА ДИСТАНЦИОННЫХ РАБОТНИКОВ', 'Глава 50. Прочее']);
});

test('annexes 1(1) and A', () => {
  const text = ['Статья 1. Предмет', 'Приложение N 1', 'Таблица', 'Приложение N 1(1)', 'Таблица', 'Приложение A', 'Таблица', 'Приложение B.1', 'Таблица'];
  const from = (n: string) => unitRange(outline(text), text.length, 'annex', n)?.from;
  assert.deepEqual([from('1'), from('1(1)'), from('A'), from('А'), from('B.1')], [1, 3, 5, 5, 7]);
});

test('an annex ends the last article', () => {
  const text = ['Статья 1. Предмет', 'Текст', 'Статья 2. Вступление в силу', 'Текст', 'Приложение 1', 'к Федеральному закону', 'Таблица', 'Приложение N 2', 'Таблица'];
  const h = outline(text);
  const last = unitRange(h, text.length, 'article', '2')!;
  assert.deepEqual([last.from, last.to], [2, 4]);
  assert.equal(unitRange(h, text.length, 'annex', '1', 1)!.from, 4);
  assert.equal(outline(['Приложение 1 к настоящему Закону применяется с 1 января.']).length, 0);
});
