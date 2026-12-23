import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { actNamed, actNamesOf, fromRoman, parseActNames, toRoman } from '../index/actnames.js';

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
  assert.equal(actNamed(real!, 'трудовой кодекс 2026'), undefined);
});
