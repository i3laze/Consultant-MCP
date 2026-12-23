import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { actNamed, actNamesOf, parseActNames } from '../index/actnames.js';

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
  const article = actNamed(real!, 'статья 81 ТК РФ')!;
  assert.equal(article.id, id('ТК РФ'));
  assert.ok(article.label > 0);
});
