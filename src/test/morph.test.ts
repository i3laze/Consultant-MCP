import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alternateForm, alternateStems, inflectable, isInflection, sameLexeme, stems, isGenitivePlural } from '../search/morph.js';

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
  assert.ok(!joins('САМОКАТ', 'САМКИ'));
  assert.ok(!joins('ГОРОД', 'ГОРДЫЙ'));
  assert.ok(!joins('БАНК', 'БАНОК')); // the word itself is not a stem cut from an ending
  assert.ok(!joins('УБЫТОК', 'УБЫТКОВЫЙ'));
});

test('another kind of word with the same stem is another word', () => {
  for (const [w, f] of [
    ['ВЕРНУТЬ', 'ВЕРНЫЙ'], ['ВЕРНУТЬ', 'ВЕРНО'], ['ПЛАТИТ', 'ПЛАТА'], ['ОПЛАТА', 'ОПЛАТИТЬ'], ['ОТКАЗАТЬСЯ', 'ОТКАЗ'], ['ЧАСТЬ', 'ЧАСОВ'], ['СУДЬЯ', 'СУДОМ'], ['СУДА', 'СУДЬИ'],
    ['СЕМИ', 'СЕМЬЯ'], ['ФСБУ', 'ФСБ'], ['ПРЕДЛОЖЕНЫ', 'ПРЕДЛОЖЕНИЕ'], ['НАРУШЕНА', 'НАРУШЕНИЙ'], ['УДОВЛЕТВОРЕНИИ', 'УДОВЛЕТВОРЕНО'], ['ФОРМА', 'ФОРМАТ'],
  ]) assert.ok(!sameLexeme(w, f), `${w} -> ${f}`);
  for (const [w, f] of [
    ['ВЕРНУТЬ', 'ВЕРНУЛ'], ['ВЕРНУТЬ', 'ВЕРНЕТ'], ['ПЛАТИТЬ', 'ПЛАТИЛИ'], ['ПЛАТИТ', 'ПЛАТЯТ'], ['ТРЕБУЕТ', 'ТРЕБУЯ'], ['ТРЕБУЕТ', 'ТРЕБУЮТ'], ['СУДЬЯ', 'СУДЕЙ'], ['СУДЬЯ', 'СУДЬЯМИ'],
    ['СЕМЬЯ', 'СЕМЬЕЙ'], ['КОМПАНИЯ', 'КОМПАНИЙ'], ['НАРУШЕНИЕ', 'НАРУШЕНИЙ'], ['ТЯЖКИЙ', 'ТЯЖКАЯ'], ['ТЯЖКИЕ', 'ТЯЖКИХ'], ['РАБОЧИЕ', 'РАБОЧАЯ'], ['ТРЕТИЙ', 'ТРЕТИЕ'],
    ['ПОСЛЕДНИЙ', 'ПОСЛЕДНЕГО'], ['ПОСЛЕДНИЕ', 'ПОСЛЕДНЯЯ'], ['ВЕРНЫЙ', 'ВЕРНА'], ['СОБСТВЕННОСТЬ', 'СОБСТВЕННОСТИ'], ['СОБСТВЕННОСТЬЮ', 'СОБСТВЕННОСТЬ'], ['ПРЕДЛОЖЕНЫ', 'ПРЕДЛОЖЕНА'],
  ]) assert.ok(sameLexeme(w, f), `${w} -> ${f}`);
});

test('reflexive endings', () => {
  assert.ok(isInflection('ЕТСЯ'));
  assert.ok(isInflection('СЬ'));
  assert.ok(!isInflection('ОСТЬ'));
});

test('short nouns take the case endings, pronouns and abbreviations do not', () => {
  for (const [w, f] of [['СУД', 'СУДА'], ['СУД', 'СУДОМ'], ['ДОМ', 'ДОМОВ'], ['МУЖ', 'МУЖЬЯ'], ['МУЖ', 'МУЖЕМ'], ['АКТ', 'АКТОВ'], ['ИСК', 'ИСКИ']]) assert.ok(sameLexeme(w, f), `${w} -> ${f}`);
  for (const [w, f] of [['СУД', 'СУДЬЯ'], ['СУД', 'СУДНО'], ['ДОМ', 'ДОМЕН'], ['ТЕМ', 'ТЕМА'], ['НДС', 'НДСА'], ['МУЖ', 'МУЖЧИНА']]) assert.ok(!sameLexeme(w, f), `${w} -> ${f}`);
});

test('-ень loses its vowel in the other cases', () => {
  const joins = (word: string, form: string): boolean => alternateForm(form, alternateStems(word));
  for (const [w, f] of [['ПЕРЕЧЕНЬ', 'ПЕРЕЧНЯ'], ['ПЕРЕЧНЯ', 'ПЕРЕЧЕНЬ'], ['УРОВЕНЬ', 'УРОВНЕМ'], ['УРОВНЯ', 'УРОВЕНЬ']]) assert.ok(joins(w, f), `${w} -> ${f}`);
  assert.ok(!joins('ПЕРЕЧЕНЬ', 'ПЕРЕЧНЫЙ'));
});

test('taxes are not the adjective, children and people have all their cases', () => {
  const tax = new Set(['НАЛОГОВОГО', 'НАЛОГАМИ']);
  assert.ok(isGenitivePlural('НАЛОГОВ', (f) => tax.has(f)));
  assert.ok(!isGenitivePlural('ГОТОВ', (f) => f === 'ГОТОВОГО'));
  assert.ok(!isGenitivePlural('ИВАНОВ', () => false));
  for (const [w, f] of [['ДЕТИ', 'ДЕТЬМИ'], ['ЛЮДЬМИ', 'ЛЮДЕЙ'], ['СЕЛ', 'СЕЛО']]) assert.ok(sameLexeme(w, f), `${w} -> ${f}`);
  for (const [w, f] of [['СРЕДА', 'СРЕДИ'], ['СРЕДИ', 'СРЕДЫ'], ['СЕЛО', 'СЕЛЬ']]) assert.ok(!sameLexeme(w, f), `${w} -> ${f}`);
});

test('a letter is not to write, frequent is not a part', () => {
  for (const [w, f] of [['ПИСЕМ', 'ПИСЬМО'], ['ЗЕМЕЛЬ', 'ЗЕМЛЯ'], ['ДЕНЕГ', 'ДЕНЬГИ'], ['СЕСТЕР', 'СЕСТРА'], ['ЧАСТЬ', 'ЧАСТЕЙ']]) assert.ok(sameLexeme(w, f), `${w} -> ${f}`);
  for (const [w, f] of [['ПИСЕМ', 'ПИСАТЬ'], ['ЧАСТЫЙ', 'ЧАСТЬ'], ['ЧАСТЬ', 'ЧАСТНЫЙ'], ['ЧАЩЕ', 'ЧАЩА']]) assert.ok(!sameLexeme(w, f), `${w} -> ${f}`);
});

test('verbs whose stem changes, short adjectives', () => {
  for (const [w, ...forms] of [
    ['ДАТЬ', 'ДАЛ', 'ДАСТ', 'ДАДУТ'], ['УКРАСТЬ', 'УКРАЛ', 'УКРАДЕНО'], ['ПРОДАТЬ', 'ПРОДАЛ', 'ПРОДАННЫЙ'], ['НАНЯТЬ', 'НАНЯЛ', 'НАНЯТ'],
    ['НАЙТИ', 'НАШЕЛ', 'НАЙДЕТ', 'НАЙДЕН'], ['ИДТИ', 'ИДЕТ', 'ШЛА'], ['ВЗЫСКАТЬ', 'ВЗЫЩЕТ', 'ВЗЫСКАЛ'], ['ДОЛЖЕН', 'ДОЛЖНА', 'ДОЛЖНО', 'ДОЛЖНЫ'], ['ВИНОВЕН', 'ВИНОВНА', 'ВИНОВНЫ'],
  ]) for (const f of forms) assert.ok(sameLexeme(w, f) || alternateForm(f, alternateStems(w)), `${w} -> ${f}`);
  for (const [w, f] of [['ДАТЬ', 'ДАТА'], ['УКРАСТЬ', 'УКРАСИТЬ'], ['ПРОДАТЬ', 'ПРОДУТЬ'], ['НАНЯТЬ', 'НАНОСЯ']]) assert.ok(!sameLexeme(w, f), `${w} -> ${f}`);
});
