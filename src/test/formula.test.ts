import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formulaOf } from '../format/formula.js';
import { Formulas } from '../index/formulas.js';
import { oldCodeNamed, titleBegins } from '../index/oldcodes.js';
import { yearlyAsked } from '../index/yearly.js';
import { bookName, isSameBook } from '../search/bookeditions.js';

/** A metafile of one comment that holds the formula as MathType writes it (MTEF 5). */
function picture(mtef: number[]): Buffer {
  const header = Buffer.alloc(18);
  header.writeUInt16LE(1, 0);
  header.writeUInt16LE(9, 2);
  const formula = Buffer.from([5, 1, 0, 5, 0, ...Buffer.from('DSMT5\0'), 0, ...mtef]);
  const body = Buffer.concat([Buffer.alloc(4), Buffer.from('AppsMFCC'), Buffer.alloc(10), Buffer.from('Test\0'), formula]);
  body.writeUInt16LE(15, 0);
  body.writeUInt16LE(body.length - 4, 2);
  body.writeUInt16LE(1, 12);
  body.writeUInt32LE(formula.length, 14);
  body.writeUInt32LE(formula.length, 18);
  const padded = body.length % 2 ? Buffer.concat([body, Buffer.alloc(1)]) : body;
  const record = Buffer.alloc(6);
  record.writeUInt32LE((padded.length + 6) / 2, 0);
  record.writeUInt16LE(0x0626, 4);
  return Buffer.concat([header, record, padded, Buffer.from([3, 0, 0, 0, 0, 0])]);
}
const letter = (c: string): number[] => [2, 0, 0x83, c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8];

test('a formula drawn by MathType is written in one line', () => {
  assert.equal(formulaOf(picture([1, 0, ...letter('a'), ...letter('='), ...letter('b'), 0, 0])), 'a=b');
  assert.equal(formulaOf(Buffer.from('not a picture at all')), undefined);
});

test('pictures stand where the database has them', () => {
  const formulas = new Formulas(
    [() => picture([1, 0, ...letter('a'), 0, 0]), () => Buffer.from('?')],
    new Map([[3, [{ at: 4, picture: 0 }, { at: 10, picture: 1 }]]]),
  );
  assert.equal(formulas.into(3, 'где  - x,  - y'), 'где a - x, {рисунок} - y');
  assert.equal(formulas.into(2, 'где  - x'), 'где  - x');
  assert.equal(formulas.intoExcerpt(3, 'где  - x,  - y', '… - x,  - y'), '…a - x, {рисунок} - y');
});

test('codes of the РСФСР are known by their short names', () => {
  assert.equal(oldCodeNamed('УК РСФСР ст. 144'), 'Уголовный кодекс РСФСР');
  assert.equal(oldCodeNamed('КЗоТ'), 'Кодекс законов о труде Российской Федерации');
  assert.equal(oldCodeNamed('гражданский процессуальный кодекс РСФСР'), 'Гражданский процессуальный кодекс РСФСР');
  assert.equal(oldCodeNamed('УК РФ'), undefined);
  assert.equal(oldCodeNamed('увольнение по КЗоТ за прогул'), undefined);
  assert.ok(titleBegins('"Уголовно - процессуальный кодекс РСФСР" (утв. ...)', 'Уголовно-процессуальный кодекс РСФСР'));
});

test('budgets and the subsistence minimum are asked for by the region and the year', () => {
  const minimum = yearlyAsked('какой прожиточный минимум в Москве в 2026 году');
  assert.deepEqual([minimum?.act.bank, minimum?.year], ['MLAW', '2026']);
  assert.ok(minimum!.act.title('2026').test('Постановление Правительства Москвы от 01.11.2025 N 1-ПП "Об установлении величины прожиточного минимума в городе Москве на 2026 год"'));
  const budget = yearlyAsked('бюджет Московской области на 2026 год');
  assert.equal(budget?.act.bank, 'MOB');
  assert.ok(budget!.act.title('2026').test('Закон Московской области от 11.12.2025 N 1/2025-ОЗ "О бюджете Московской области на 2026 год и на плановый период 2027 и 2028 годов"'));
  assert.equal(yearlyAsked('бюджет ФОМС 2026')?.act.bank, 'LAW');
  assert.equal(yearlyAsked('индексация алиментов прожиточный минимум Москва'), undefined);
  assert.equal(yearlyAsked('бюджетные учреждения Москвы'), undefined);
  assert.equal(yearlyAsked('прожиточный минимум'), undefined);
});

test('a book is the same one when its title is written otherwise', () => {
  const same = (a: string, b: string): boolean => isSameBook(bookName(a)!, bookName(b)!);
  const publisher = '("Издательство", 2016)';
  assert.ok(same(`"Право: В 2 т.: Учебник" (том 1) (под ред. Т.Л. Осиновой) ${publisher}`, `"Право: В 2 т.: Учебник" (том 1) (3-е издание, переработанное) (отв. ред. Т.Л. Осинова) ${publisher}`));
  assert.ok(!same(`"Право: В 2 т.: Учебник" (том 1) (под ред. Т.Л. Осиновой) ${publisher}`, `"Право: В 2 т.: Учебник" (том 2) (под ред. Т.Л. Осиновой) ${publisher}`));
  assert.ok(same(`"Комментарий к кодексу (части первой)" (под ред. Т.Л. Осиновой) ${publisher}`, `"Комментарий к кодексу, части первой" (3-е издание) (под ред. Т.Л. Осиновой) ${publisher}`));
  assert.ok(!same(`"Комментарий к кодексу, части второй: В 3 т." (том 1) (Осинова Т.Л.) ${publisher}`, `"Комментарий к кодексу, части второй: В 3 т." (том 3) (Осинова Т.Л.) ${publisher}`));
  assert.equal(bookName('Статья: О праве (Осинова Т.Л.) ("Издательство", 2016)'), undefined);
});
