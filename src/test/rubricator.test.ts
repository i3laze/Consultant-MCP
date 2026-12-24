import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { FACET_FIELDS, findRubrics, inOneName, withMostWords, parseRubricator, sameSense, rubricatorOf, type Facet, type Rubric } from '../index/rubricator.js';
import { indexOf } from '../search/bankindex.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const available = Base.resolveBaseDir(ROOT) !== undefined;
const base = available ? new Base(ROOT) : undefined;
const rubricator = base && rubricatorOf(base.baseDir);
const skip = !rubricator;

const tree = (...paths: string[][]): Map<number, Rubric> =>
  new Map(paths.map((path, code) => [code, { code, level: path.length - 1, name: path[path.length - 1], path }]));

test('words are looked for in the whole path, in any form; a number brings what is below it', () => {
  const rubrics = tree(['3. Обязательства'], ['3. Обязательства', '3.1. Неустойка'], ['3. Обязательства', '3.1. Неустойка', '3.1.1. Размер'], ['3. Обязательства', '3.10. Убытки']);
  const codes = (text: string): number[] => findRubrics(rubrics, text).map((r) => r.code);
  assert.deepEqual(codes('неустойки'), [1, 2]);
  assert.deepEqual(codes('обязательство убыток'), [3]);
  assert.deepEqual(codes('3.1'), [1, 2]);
  assert.deepEqual(codes('размер*'), [2]);
  assert.deepEqual(codes('аренда'), []);
  assert.deepEqual(codes(' « '), []);
  const supply = tree(['1. Поставка'], ['1. Поставка', 'О неустойке'], ['Поставка электроэнергии'], ['Поставка электроэнергии', 'О неустойке'], ['Дела по ФЗ "О поставке" и другие']);
  const found = (text: string): number[] => findRubrics(supply, text).map((r) => r.code);
  assert.deepEqual(found('поставка неустойка'), [1, 3]);
  assert.deepEqual(found('"поставка" неустойка'), [1], 'a quoted name is the whole name');
  assert.deepEqual(found('Поставка > «О неустойке»'), [1, 3]);
  assert.deepEqual(found('дела по фз "о поставке"'), [4], 'quotes inside a copied name');
});

test('everyday words that no category holds together bring the nearest ones', () => {
  const rubrics = tree(['Вред имуществу', 'О возмещении вреда, причиненного заливом'], ['Заем', 'О взыскании долга по договору займа'], ['Перевод долга'], ['Поставка']);
  const near = (text: string): number[] => withMostWords(rubrics, text).rubrics.map((r) => r.code);
  assert.deepEqual(near('залив квартиры'), [0]);
  assert.deepEqual(near('долг по расписке'), [1]);
  assert.deepEqual(withMostWords(rubrics, 'залив квартиры').unknown, ['квартиры']);
});

test('a file that is not a rubricator is refused', () => {
  assert.throws(() => parseRubricator(Buffer.alloc(64)), /not a rubricator/);
});

test('the rubricator is read whole', { skip }, () => {
  assert.equal(rubricator!.outcome.get(40003)?.path.join(' > '), 'Гражданские дела и споры с органами власти > В удовлетворении исковых требований отказано');
  assert.equal(rubricator!.outcome.get(60005)?.name, 'Выдано предписание');
  assert.ok(rubricator!.topic.size > 1500 && rubricator!.dispute.size > 10_000);
  for (const facet of ['topic', 'dispute', 'outcome'] as const) {
    for (const r of rubricator![facet].values()) assert.equal(r.path.length, r.level + 1, r.name);
  }
});

test('the index and the cards agree on category and outcome', { skip }, () => {
  for (const [name, facet, text] of [['ACN', 'outcome', 'частично'], ['ACN', 'dispute', 'поставка неустойка'], ['KSOJF', 'dispute', 'увольнение'], ['PAS', 'outcome', 'предписание']] as [string, Facet, string][]) {
    const bank = base!.bank(name);
    if (!bank) continue;
    const codes = findRubrics(rubricator![facet], text).map((r) => r.code);
    const found = indexOf(bank).codeIds(FACET_FIELDS[facet], codes);
    assert.ok(found.size > 0, `${name} ${text}`);
    const ids = [...bank.ids()];
    const step = Math.max(1, Math.floor(ids.length / 400));
    for (const id of [...ids.filter((_, i) => i % step === 0), ...[...found].slice(0, 100)]) {
      const card: Map<number, Buffer> = bank.cardFields(id);
      const carried: number[] = FACET_FIELDS[facet].flatMap((f: number): number[] => {
        const v: Buffer = card.get(f) ?? Buffer.alloc(0);
        return Array.from({ length: v.length >> 1 }, (_, k) => v.readUInt16LE(k * 2));
      });
      assert.equal(found.has(id), carried.some((c) => codes.includes(c)), `${name} ${id} ${text}`);
    }
  }
});

test('the number of an article is not that of a rubric', { skip }, () => {
  const names = (text: string): string[] => findRubrics(rubricator!.dispute, text).map((r) => r.name);
  for (const [text, article] of [['12.15 КоАП', /ст\. 12\.15 КоАП/], ['ч. 1 ст. 12.8 КоАП РФ', /ч\. 1 ст\. 12\.8 КоАП/]] as const) {
    assert.ok(names(text).length > 0, text);
    assert.ok(names(text).every((n) => article.test(n)), names(text).join('; '));
  }
});

test('one thing in several words, and a remark in a heading, do not bring other categories', { skip }, () => {
  const chosen = (text: string): string[] => inOneName(findRubrics(rubricator!.dispute, text), text).map((r) => r.path.join(' > '));
  assert.ok(chosen('увольнение за прогул').length > 0 && chosen('увольнение за прогул').every((p) => /увольнения за прогул/.test(p)));
  assert.ok(chosen('алименты').some((p) => /Алименты/.test(p)) && !chosen('алименты').some((p) => /О расторжении брака$/.test(p)));
  assert.ok(chosen('взыскание неустойки по договору поставки').length > 1);
  assert.equal(findRubrics(rubricator!.dispute, '159 УК').length, findRubrics(rubricator!.dispute, 'ст. 159 УК').length);
  // Other words may stand between those of the category; without the very words nothing is left out.
  const liability = tree(['О привлечении к ответственности'], ['О привлечении директора к субсидиарной ответственности'], ['О привлечении свидетеля', 'К ответственности']);
  assert.deepEqual(inOneName(findRubrics(liability, 'привлечение к ответственности'), 'привлечение к ответственности').map((r) => r.code), [0, 1]);
  assert.ok(chosen('статья 14.10 КоАП часть 1').every((p) => /ч\. 1 ст\. 14\.10 КоАП/.test(p)));
});

test('subjects of an act come from the index', { skip }, () => {
  const law = base!.bank('LAW')!;
  const names = indexOf(law).codesOf(FACET_FIELDS.topic, 62474).map((c) => rubricator!.topic.get(c)!.name);
  assert.ok(names.includes('6.2.8.5. Средний заработок'), names.join('; '));
});

test('a refusal is not found by the words of a success', () => {
  const names = ['Исковые требования удовлетворены полностью', 'В удовлетворении исковых требований отказано', 'Нарушение не выявлено'];
  const all = names.map((name, code) => ({ code, level: 1, name, path: [name] }) as Rubric);
  const left = (text: string) => sameSense(all, text).map((r) => r.code);
  assert.deepEqual([left('удовлетворены'), left('отказано'), left('не выявлено')], [[0], [0, 1, 2], [0, 1, 2]]);
  assert.deepEqual(sameSense(all.slice(1), 'удовлетворении').length, 2, 'nothing else is left');
});
