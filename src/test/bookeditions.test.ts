import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookEdition, isNewerEdition } from '../search/bookeditions.js';

test('editions of one book are told from other books', () => {
  const tenth = bookEdition('"НДС: практика исчисления и уплаты" (10-е издание, переработанное и дополненное) (Осинова Т.Л.) ("Издательство", 2024)');
  const ninth = bookEdition('"НДС: практика исчисления и уплаты" (9-е издание, переработанное) (Осинова Т.Л.) ("Другое", 2022)');
  assert.deepEqual([tenth?.edition, ninth?.edition], [10, 9]);
  assert.equal(tenth?.book, ninth?.book);
  assert.notEqual(bookEdition('"НДС: практика исчисления и уплаты" (9-е издание) (Дубрава А.А.) ("Другое", 2022)')?.book, ninth?.book);
  assert.equal(bookEdition('"Торговля: "Опт" и розница" (3-е издание) (Осинова Т.Л.)')?.edition, 3);
  assert.equal(bookEdition('"Зарплата в 2018 году" (21-е издание)')?.book, bookEdition('"Зарплата" (24-е издание)')?.book);
  assert.equal(bookEdition('"Комментарий к кодексу" (постатейный) (8-е издание, исправленное) (под ред. Т.Л. Осиновой)')?.edition, 8);
  const volume = (n: number) => bookEdition(`"Учебный курс: в 6 томах" (том ${n}) (3-е издание, исправленное) (отв. ред. Т.Л. Осинова)`)?.book;
  assert.ok(volume(1) && volume(1) !== volume(2));
  assert.ok(isNewerEdition({ edition: 4, date: '2018-06-25' }, { edition: 5, date: '2015-02-27' }));
  assert.ok(isNewerEdition({ edition: 5 }, { edition: 4, date: '2018-06-25' }));
  const part = (n: string) => bookEdition(`"Комментарий к кодексу" (часть ${n}) (5-е издание) (Осинова Т.Л.)`)?.book;
  assert.ok(part('первая') && part('первая') !== part('вторая'));
  assert.equal(bookEdition('Вопрос: О втором издании "книги" (2-е издание)'), undefined);
  assert.equal(bookEdition('"Торговля" (Осинова Т.Л.) ("Издательство", 2019)'), undefined);
  assert.equal(bookEdition('Вопрос: О втором издании книги (2-е издание)'), undefined);
});
