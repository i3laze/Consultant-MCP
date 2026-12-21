import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alternateForm, alternateStems, inflectable, isInflection, sameLexeme, stems } from '../search/morph.js';

// Pure functions: no database needed.

test('stems cut every inflectional ending but keep at least three letters', () => {
  assert.deepEqual(stems('ПРАВА'), ['ПРАВА', 'ПРАВ']);
  assert.ok(stems('ЗАЩИТЕ').includes('ЗАЩИТ'));
  assert.ok(stems('ВОЗМЕЩАЕТСЯ').includes('ВОЗМЕЩА'));
  for (const s of stems('ЛИЦА')) assert.ok(s.length >= 3);
});

test('short, Latin and numeric words are left exact', () => {
  assert.deepEqual(stems('ЗА'), []);
  assert.deepEqual(stems('НДС'), []);
  assert.deepEqual(stems('LAW'), []);
  assert.equal(inflectable('359'), false);
});

test('forms of one word are accepted, other words with the same beginning are not', () => {
  for (const f of ['ВОЗМЕЩЕНИЯ', 'ВОЗМЕЩЕНИЮ', 'ВОЗМЕЩЕНИЕМ', 'ВОЗМЕЩЕНИЯМИ']) assert.ok(sameLexeme('ВОЗМЕЩЕНИЕ', f), f);
  for (const f of ['ГРАЖДАНСКИЙ', 'ГРАЖДАНСКОЙ', 'ГРАЖДАНСКИХ']) assert.ok(sameLexeme('ГРАЖДАНСКОГО', f), f);
  for (const f of ['ВОЗМЕЩАТЬ', 'ВОЗМЕЩАЮТСЯ', 'ВОЗМЕЩАЛОСЬ']) assert.ok(sameLexeme('ВОЗМЕЩАЕТСЯ', f), f);
  assert.ok(!sameLexeme('ЗАКОНА', 'ЗАКОННЫЙ'));
  assert.ok(!sameLexeme('ПРАВА', 'ПРАВИТЕЛЬСТВО'));
  assert.ok(!sameLexeme('ЛИЦА', 'ЛИЦЕНЗИЯ'));
});

test('fleeting vowels in -ок/-ек/-ец/-ем join both stems, other words are left alone', () => {
  const joins = (word: string, form: string): boolean => alternateForm(form, alternateStems(word));
  for (const [w, f] of [
    ['УБЫТОК', 'УБЫТКОВ'], ['УБЫТКОВ', 'УБЫТОК'], ['СДЕЛОК', 'СДЕЛКА'], ['СДЕЛКА', 'СДЕЛОК'],
    ['ПРОДАВЕЦ', 'ПРОДАВЦОМ'], ['ПРОДАВЦОМ', 'ПРОДАВЕЦ'], ['ВЛАДЕЛЕЦ', 'ВЛАДЕЛЬЦА'], ['ВЛАДЕЛЬЦА', 'ВЛАДЕЛЕЦ'],
    ['ОТЕЦ', 'ОТЦА'], ['БОЕЦ', 'БОЙЦА'], ['ЗАЕМ', 'ЗАЙМА'], ['ЗАЙМА', 'ЗАЕМ'],
  ]) assert.ok(joins(w, f), `${w} -> ${f}`);
  assert.ok(!joins('ПАКЕТ', 'ПАКТА'));
  assert.ok(!joins('ГОРОД', 'ГОРДЫЙ'));
  assert.ok(!joins('БАНК', 'БАНОК')); // the word itself is not a stem cut from an ending
  assert.ok(!joins('УБЫТОК', 'УБЫТКОВЫЙ'));
});

test('reflexive endings', () => {
  assert.ok(isInflection('ЕТСЯ'));
  assert.ok(isInflection('СЬ'));
  assert.ok(!isInflection('ОСТЬ'));
});
