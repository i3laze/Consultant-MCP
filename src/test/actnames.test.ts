import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { actNamed, actNamesOf, fromRoman, otherParts, parseActNames, partIn, toRoman } from '../index/actnames.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const base = Base.resolveBaseDir(ROOT) === undefined ? undefined : new Base(ROOT);
const real = base && actNamesOf(base.baseDir);

test('a phrase brings its act or article, also with the usual differences of spelling', () => {
  // Latin letters only: the file is CP1251.
  const json = '{"SM":[{"HINT":"","LINK":"Code","REFS":[{"LAW":[[7,0]]}],"SYNS":[{"P":"code N 44 fz","W":5}]},{"HINT":"Code","LINK":"Article","REFS":[{"LAW":[[7,12]]}],"SYNS":[{"P":"art 5","W":1}]}]}';
  const names = parseActNames(Buffer.concat([Buffer.from([1, 2, 3]), Buffer.from(Buffer.from(json).map((x) => x ^ 0xba))]));
  assert.deepEqual(actNamed(names, 'Code № 44-FZ'), { bank: 'LAW', id: 7, label: 0, name: 'Code' });
  assert.equal(actNamed(names, '«art 5»')?.label, 12);
  assert.equal(actNamed(names, 'art 5 fine'), undefined);
  assert.equal(actNamed(names, 'art* 5'), undefined);
  assert.throws(() => parseActNames(Buffer.from('nothing')));
});

test('a place of an act is found among other words, not when they name another place', { skip: !real }, () => {
  const label = (text: string): number | undefined => actNamed(real!, text)?.label;
  assert.ok(label('ст. 115 ТК РФ'));
  assert.equal(label('ст. 115 ТК РФ отпуск 28 дней'), label('ст. 115 ТК РФ'));
  assert.equal(label('отпуск 28 дней по ст. 115 ТК РФ'), label('ст. 115 ТК РФ'));
  assert.equal(actNamed(real!, 'ст. 115 ТК РФ и ст. 120 ТК РФ отпуск'), undefined);
  assert.equal(actNamed(real!, 'отпуск 28 дней'), undefined);
  // The code of the Union, not that of labour; the number of a law is no part of that of the article.
  assert.equal(label('ст. 84 ТК ЕАЭС выпуск'), label('ст. 84 ТК ЕАЭС'));
  assert.equal(actNamed(real!, 'ст. 84 ТК ЕАЭС выпуск')?.id, actNamed(real!, 'ТК ЕАЭС')?.id);
  assert.notEqual(actNamed(real!, 'ст. 5 38-ФЗ реклама')?.article, '5.38');
  assert.equal(actNamed(real!, 'ст 159 жк субсидия')?.id, actNamed(real!, 'ст 159 жк рф')?.id);
});

test('names of the database', { skip: !real }, () => {
  const id = (text: string): number | undefined => actNamed(real!, text)?.id;
  assert.equal(id('Трудовой кодекс Российской Федерации'), id('ТК РФ'));
  assert.equal(id('трудовой кодекс'), id('тк рф'));
  assert.equal(actNamed(real!, 'Конституция РФ')?.label, 0);
  assert.equal(actNamed(real!, 'ЖК РФ')?.label, 0);
  assert.equal(id('ГК РФ'), id('Гражданский кодекс РФ'));
  assert.equal(id('КоАП'), id('Кодекс об административных правонарушениях'));
  assert.equal(id('закон о госзакупках'), id('44-ФЗ'));
  assert.equal(id('УСН'), id('НК РФ часть вторая') ?? id('ст. 346.12 НК РФ'));
  assert.equal(id('аренда'), id('ст. 606 ГК РФ'));
  assert.equal(id('выезд на встречную полосу'), undefined);
  const point = actNamed(real!, 'п. 2 ст. 1064 ГК РФ')!;
  assert.deepEqual([point.unmatched, point.label], ['п 2', actNamed(real!, 'ст. 1064 ГК РФ')!.label]);
  const byText = actNamed(real!, 'статья 99 закона об исполнительном производстве')!;
  assert.deepEqual([byText.article, byText.id], ['99', id('229-ФЗ')]);
  assert.equal(actNamed(real!, 'статья 22 закона об основах охраны здоровья')?.article, '22');
  assert.equal(actNamed(real!, 'закон об ОСАГО ст. 12')?.label, actNamed(real!, 'ст. 12 закона об ОСАГО')?.label);
  assert.deepEqual([actNamed(real!, 'закон о рекламе ст. 18')?.article, actNamed(real!, 'закон о рекламе ст. 18')?.id], ['18', id('закон о рекламе')]);
  assert.equal(actNamed(real!, 'ГПК РФ статья 446')?.id, id('ст. 446 ГПК РФ'));
  assert.deepEqual([actNamed(real!, 'глава 26.5 НК РФ')?.unit, actNamed(real!, 'глава 26.5 НК РФ')?.article], ['chapter', '26.5']);
  assert.deepEqual([actNamed(real!, 'о порядке рассмотрения обращений граждан')?.id, actNamed(real!, 'о порядке рассмотрения обращений граждан')?.label], [id('59-ФЗ'), 0]);
  const article = actNamed(real!, 'статья 81 ТК РФ')!;
  assert.equal(article.id, id('ТК РФ'));
  assert.ok(article.label > 0);
});

test('Roman numbers of chapters', () => {
  for (const [n, roman] of [[3, 'III'], [4, 'IV'], [9, 'IX'], [14, 'XIV'], [41, 'XLI']] as const) assert.deepEqual([toRoman(n), fromRoman(roman)], [roman, n]);
  assert.equal(fromRoman('Х'), 10);
});

test('a part of an article is found where the article numbers its parts', () => {
  const lines = ['Статья 105. Убийство', '1. Убийство -', 'наказывается', '2. Убийство:', 'а) двух лиц;', 'ж) группой лиц;', '4.1. Иное:', '1) одно;', '2) другое.'];
  assert.equal(partIn(lines, 'ч 2').at, 3);
  assert.equal(partIn(lines, 'п ж ч 2').at, 5);
  assert.equal(partIn(lines, 'ч 2 п ж').at, 5);
  assert.equal(partIn(lines, 'п 2 ч 4 1').at, 8);
  assert.equal(partIn(lines, 'ч 15').absent, 'ч 15');
  assert.equal(partIn(lines, 'п 1 ч 2').absent, 'п 1');
  assert.deepEqual(partIn(['Статья 1. Одно', 'Абзац.'], 'ч 2'), {});
  assert.deepEqual(partIn(lines, 'абз 2 ч 1'), {});
});

test('the act before its article, a part after it, a bare number', { skip: !real }, () => {
  const same = (a: string, b: string): void => assert.deepEqual(actNamed(real!, a), actNamed(real!, b) ?? 'nothing', a);
  same('НК РФ глава 26.2', 'глава 26.2 НК РФ');
  same('44-ФЗ глава 3', 'глава 3 44-ФЗ');
  same('223-ФЗ ст 3.2', 'ст 3.2 223-ФЗ');
  same('КоАП 20.1', 'ст 20.1 КоАП');
  same('ст 105 ч 2 УК', 'ч 2 ст 105 УК');
  same('ст 93 ч 1 44-ФЗ', 'ч 1 ст 93 44-ФЗ');
  same('КоАП РФ ст 12.9 ч 4', 'ч 4 ст 12.9 КоАП РФ');
  same('ПДД 13.9', 'п 13.9 ПДД');
  same('жилищный кодекс', 'жилищный кодекс РФ');
  same('глава X закона о банкротстве', 'глава 10 закона о банкротстве');
  same('КоАП 12.15 ч 4', 'ч 4 ст 12.15 КоАП');
  same('УК РФ 228 часть 4', 'часть 4 ст 228 УК РФ');
  same('ст 30.1 КоАП ч 3', 'ч 3 ст 30.1 КоАП');
  same('ст 333 ГК РФ уменьшение неустойки', 'ст 333 ГК РФ');
  same('снижение неустойки по ст 333 ГК', 'ст 333 ГК');
  assert.equal(actNamed(real!, 'п ж ч 2 ст 105 УК РФ')?.unmatched, 'п ж ч 2');
  assert.deepEqual([actNamed(real!, 'НК РФ раздел VI')?.unit, actNamed(real!, 'раздел III ГК РФ')?.article], ['section', '3']);
  for (const q of ['ст 333 ГК РСФСР снижение', 'ст 10 и ст 333 ГК РФ', 'договор', 'срок', 'связь', 'отпуск 28 дней']) assert.equal(actNamed(real!, q), undefined, q);
  assert.equal(actNamed(real!, 'трудовой кодекс 2026'), undefined);
});

test('full requisites, the number first, a law among other words', { skip: !real }, () => {
  const named = (text: string) => actNamed(real!, text);
  const law152 = named('152-ФЗ')?.id;
  assert.ok(law152);
  assert.equal(named('Федеральный закон от 27.07.2006 N 152-ФЗ')?.id, law152);
  assert.equal(named('закон от 27 июля 2006 г. N 152-ФЗ')?.id, law152);
  assert.match(named('ст. 9 Федерального закона от 27.07.2006 № 152-ФЗ')?.name ?? '', /^Статья 9\./);
  // Another day is another act.
  assert.notEqual(named('Федеральный закон от 01.01.2001 N 152-ФЗ')?.id, law152);
  assert.equal(named('закупка у единственного поставщика 44-ФЗ')?.id, named('44-ФЗ')?.id);
  const [law, points] = [named('закон о банкротстве 127-ФЗ ст. 213.4 п. 4'), named('п. 148 ПП 354')];
  assert.deepEqual([law?.id, law?.article, law?.unmatched], [named('127-ФЗ')?.id, '213.4', 'п 4']);
  assert.deepEqual([points?.id, points?.point], [named('ПП 354')?.id, '148']);
  assert.equal(named('ПП 354 п. 148')?.point, '148');
  assert.equal(named('п. 38 Пленума 25')?.id, named('Пленум 25')?.id);
  assert.equal(named('закон о рекламе ч. 11 ст. 5')?.unmatched, 'ч 11');
  assert.equal(named('ст81 ТК РФ')?.label, named('ст 81 ТК РФ')?.label);
  assert.equal(named('12.9 коап часть 7')?.label, named('ст 12.9 КоАП')?.label);
  assert.match(named('семейным кодексом ст. 81')?.name ?? '', /^Статья 81\. Размер алиментов/);
  assert.match(named('ГПК 131 содержание искового заявления')?.name ?? '', /^Статья 131\./);
  assert.equal(named('п. 12.4 ПДД')?.point, '12.4');
  assert.equal(named('ст. 3.13 КоАП Москвы'), undefined);
  assert.equal(named('УК 500 рублей'), undefined);
  assert.ok(otherParts(real!, named('ГК РФ')!).length >= 3);
});
