import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actRank, definitionFor, definitionIn, isGlossary, pickTerms } from '../index/terms.js';

const entry = (value: string, ...ids: number[]) => ({ value, ids });

test('a term is found in any number, case and order of the words', () => {
  const all = [entry('Владелец бенефициарный', 1, 2), entry('Основное средство', 3), entry('Ледник'), entry('Парусное маломерное судно', 4), entry('Маломерное судно', 5), entry('Маломерное судно', 6)];
  assert.deepEqual(pickTerms(all, 'бенефициарный владелец').exact, [{ name: 'Владелец бенефициарный', ids: [1, 2] }]);
  assert.deepEqual(pickTerms(all, 'основные средства').exact.map((t) => t.name), ['Основное средство']);
  const boats = pickTerms(all, 'маломерные суда');
  assert.deepEqual([boats.exact, boats.others.map((t) => t.name)], [[{ name: 'Маломерное судно', ids: [5, 6] }], ['Парусное маломерное судно']]);
  assert.deepEqual(pickTerms(all, '  '), { exact: [], others: [] });
});

test('the defining paragraph is told from those that only use the term', () => {
  const text = ['Управление маломерным судном без документов', '5) маломерное судно - судно длиной до 20 метров;'];
  assert.equal(definitionIn(text, 'Маломерное судно'), 1);
  assert.equal(definitionIn(['Примечание. Под маломерным судном в настоящем Кодексе следует понимать судно'], 'Маломерное судно'), 0);
  assert.equal(definitionIn(['1. Амортизируемым имуществом в целях настоящей главы признаются имущество и права'], 'Амортизируемое имущество'), 0);
  assert.equal(definitionIn(['Инвентарным объектом основных средств признается объект со всеми приспособлениями'], 'Основное средство'), undefined);
  assert.equal(definitionIn(['Судьи независимы', '1. Судьями являются лица, наделенные полномочиями'], 'Судья'), 1);
  assert.equal(definitionIn(['Сделки совершаются брокером', 'Профессиональный участник рынка, осуществляющий брокерскую деятельность, именуется брокером.'], 'Брокер'), 1);
  assert.equal(definitionIn(['1. Под конфликтом интересов в настоящем Федеральном законе понимается ситуация'], 'Конфликт интересов'), 0);
  assert.equal(definitionIn(['аффилированными лицами юридического лица являются:'], 'Аффилированные лица'), 0);
  assert.equal(definitionIn(['Судьями не являются присяжные'], 'Судья'), undefined);
  assert.equal(definitionIn(['О браке', 'близкими родственниками (родственниками по прямой восходящей и нисходящей линии);'], 'Близкие родственники'), 1);
  const interest = ['Статья 45. Заинтересованность в совершении обществом сделки', '(в ред. Закона)', '1. Сделкой, в совершении которой имеется заинтересованность, признается сделка'];
  assert.equal(definitionIn(interest, 'Заинтересованность в совершении обществом сделки'), 2);
  // The field in the name is of the editors, the act defines the term without it.
  assert.equal(definitionIn(['1. Под конфликтом интересов понимается ситуация'], 'Конфликт интересов на государственной и муниципальной службе'), 0);
  const child = ['1. Под устройством детей понимается помещение их под надзор', '1. Ребенком признается лицо, не достигшее возраста восемнадцати лет'];
  assert.equal(definitionIn(child, 'Ребенок'), 1);
  assert.equal(definitionIn(['Под термином "близкие родственники" понимаются супруг и дети'], 'Близкие родственники'), 0);
  assert.equal(definitionIn(['Не признаются доходом суммы', 'Маломерное судно подлежит учету'], 'Маломерное судно'), undefined);
});

test('codes and laws go before orders; glossaries of regions are no acts', () => {
  const rank = ['"Уголовно-процессуальный кодекс Российской Федерации" от 18.12.2001', 'Федеральный закон от 28.12.2009 N 381-ФЗ', 'Приказ Минфина России'].map(actRank);
  assert.deepEqual(rank, [0, 1, 3]);
  assert.ok(isGlossary('Юридический словарь. Термины ИБ Москва Проф'));
});

test('the definition of another term is not taken', () => {
  const text = ['несовершеннолетний - лицо, не достигшее 18 лет;', 'беспризорный - безнадзорный, не имеющий места жительства;'];
  assert.equal(definitionFor(text, 'Беспризорный несовершеннолетний', 'несовершеннолетний'), 1);
  assert.equal(definitionFor(text, 'Антиобщественные действия несовершеннолетнего', 'несовершеннолетний'), undefined);
  assert.equal(definitionFor(['Конфликт интересов - ситуация, при которой'], 'Конфликт интересов судьи', 'конфликт интересов'), 0);
});
