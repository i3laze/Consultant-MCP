import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowText, shuffledYearTables } from '../format/yeartable.js';

test('values that stand after the name of the next row go back to their own', () => {
  const text = [
    'Лодки с мощностью двигателя:', 'до 10 л.с.:', '', 'в 2025 году', 'в 2026 году', '1', '2', 'в 2027 году и последующие периоды',
    'свыше 10 л.с.:', '3', 'в 2025 году', 'в 2026 году и последующие периоды', 'свыше 50 л.с.', '4', '5,5', '6', '(в ред. Закона)', 'Статья 3. Сроки',
  ];
  const [table, ...more] = shuffledYearTables(text);
  assert.equal(more.length, 0);
  assert.deepEqual([table.from, table.to], [1, 15]);
  assert.deepEqual(table.rows!.map(rowText), [
    'до 10 л.с.: в 2025 году - 1; в 2026 году - 2; в 2027 году и последующие периоды - 3',
    'свыше 10 л.с.: в 2025 году - 4; в 2026 году и последующие периоды - 5,5',
    'свыше 50 л.с.: 6',
  ]);
});

test('a value too few leaves the rows untold', () => {
  const [table] = shuffledYearTables(['до 10 л.с.', 'в 2025 году', 'в 2026 году', 'свыше 10 л.с.', 'в 2025 году', 'в 2026 году', '1', '2', '3', 'Статья 3. Сроки']);
  assert.equal(table.rows, undefined);
});

test('tables in their order and with a column for every year are left alone', () => {
  assert.deepEqual(shuffledYearTables(['до 10 л.с.', 'в 2025 году', 'в 2026 году', '1', '2', 'свыше 10 л.с.', 'в 2025 году', 'в 2026 году', '3', '4']), []);
  assert.deepEqual(shuffledYearTables(['Число окладов', 'в 2025 году', 'в 2026 году', 'Оклад', '12', '12', 'Надбавка', '4', '4']), []);
  assert.deepEqual(shuffledYearTables(['Число окладов', 'на 2025 год', 'на 2026 год', 'Оклад', '12', '12']), []);
});
