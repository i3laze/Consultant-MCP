import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Glyph, pageText, type Ruler } from '../format/layout.js';

/** A line of text, six points to a letter, ten high. */
const line = (text: string, x: number, y: number, size = 10): Glyph[] => [...text].map((t, i) => ({ text: t, x: x + i * 6, end: x + i * 6 + 6, y, size }));
/** Ruling lines of a table with these edges. */
const grid = (xs: number[], ys: number[]): Ruler[] => [
  ...ys.map((at) => ({ along: true, at, from: xs[0], to: xs[xs.length - 1] })),
  ...xs.map((at) => ({ along: false, at, from: ys[0], to: ys[ys.length - 1] })),
];

test('a word broken at the end of a line is whole again, one with its own hyphen keeps it', () => {
  const width = 'обработка персональных данных и инфор-'.length;
  const pad = (s: string): string => s.padEnd(width, '.').slice(0, width);
  const text = pageText([...line('обработка персональных данных и инфор-', 10, 20), ...line(pad('мация о том, как она хранится и кому'), 10, 32)], []);
  assert.equal(text.length, 1);
  assert.match(text[0], /данных и информация о том/);
});

test('a table is read by its ruling lines, a cell of several lines as one', () => {
  const glyphs = [...line('Товар', 12, 20), ...line('Цена', 112, 20), ...line('Корм для', 12, 40), ...line('птиц', 12, 52), ...line('140,00', 112, 40)];
  assert.deepEqual(pageText(glyphs, grid([10, 110, 210], [8, 26, 60])), ['Товар | Цена', 'Корм для птиц | 140,00']);
});

test('a label beside a ruled box stands before what is in the box; empty rows are not repeated', () => {
  const rows = [8, 26, 44, 62, 80, 98];
  const glyphs = [...line('Форма по ОКУД', 10, 22), ...line('0330', 122, 20), ...line('201', 182, 20), ...[40, 58, 76].flatMap((y) => [...line('-', 122, y), ...line('-', 182, y)]), ...line('5', 122, 94), ...line('6', 182, 94)];
  assert.deepEqual(pageText(glyphs, grid([120, 180, 240], rows)), ['Форма по ОКУД | 0330 | 201', '- | -', '5 | 6']);
});

test('boxes drawn with characters: one letter in each makes a word, dashes in the empty ones say nothing', () => {
  assert.deepEqual(pageText(line('│7│7│2│7│', 10, 20), []), ['7727']);
  assert.deepEqual(pageText(line('АЛЬФА--------', 10, 20), []), ['АЛЬФА']);
  assert.deepEqual(pageText(line('С х е м а', 10, 20), []), ['Схема']);
});

test('a word that has a hyphen of its own keeps it at the end of a line, others lose it', () => {
  const two = (first: string, second: string): string => pageText([...line(first, 10, 20), ...line(second.padEnd(first.length, '.'), 10, 32)], []).join('/');
  assert.match(two('порядок использования научно-', 'технических средств'), /научно-технических/);
  assert.match(two('порядок формирования новой ИТ-', 'инфраструктуры в'), /ИТ-инфраструктуры/);
  assert.match(two('установлены следующие предупреди-', 'тельные меры'), /предупредительные/);
});

test('figures in the boxes of a form are one number, each line of them a value of its own', () => {
  assert.deepEqual(pageText([...line('6 4 4 3 2 0 0 0 -', 10, 20), ...line('5 2 0 0 0 -', 10, 32)], []), ['64432000', '52000']);
});

test('figures raised above the line are marked', () => {
  const text = pageText([...line('статья 333', 10, 20), ...line('40', 70, 16, 6).map((g, i) => ({ ...g, x: 70 + i * 3, end: 73 + i * 3 }))], []);
  assert.deepEqual(text, ['статья 333^40']);
});

test('a heading in the middle of a page of text makes no margin', () => {
  const text = [...Array(8)].flatMap((_, i) => line('в данном календаре приводится норма рабочего времени на месяцы', 10, 60 + i * 12));
  const lines = pageText([...line('КОММЕНТАРИЙ', 160, 40), ...text], []);
  assert.equal(lines[0], 'КОММЕНТАРИЙ');
  assert.ok(lines.slice(1).every((l) => l.startsWith('в данном календаре приводится норма')));
});

test('a low row with the numbers of the columns is a row of its own', () => {
  const xs = [10, 110, 210];
  const glyphs = [...line('5', 12, 12, 3), ...line('6', 112, 12, 3), ...line('1028,19', 12, 24), ...line('2,30', 112, 24)];
  assert.deepEqual(pageText(glyphs, grid(xs, [9, 12.5, 30])), ['5 | 6', '1028,19 | 2,30']);
});

test('days of a calendar stand in the rows of their weekdays', () => {
  const days = ['Понедельник', 'Вторник', 'Среда', 'Четверг'];
  const glyphs = days.flatMap((d, i) => [...line(d, 10, 30 + i * 14), ...line(`${i + 4} ${i + 11}`, 102, 30 + i * 14), ...line(`${i + 1} ${i + 8}`, 202, 30 + i * 14)]);
  assert.deepEqual(pageText(glyphs, grid([100, 200, 300], [2, 16, 80])), ['Понедельник | 4 11 | 1 8', 'Вторник | 5 12 | 2 9', 'Среда | 6 13 | 3 10', 'Четверг | 7 14 | 4 11']);
});
