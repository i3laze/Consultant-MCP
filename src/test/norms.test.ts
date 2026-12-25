import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameOf, rankNorms, titleScore, type NormContext } from '../search/norms.js';
import { ruleSnippets, snippets } from '../search/snippet.js';

const TITLES: Record<number, string> = {
  1: 'Федеральный закон от 27.07.2006 N 152-ФЗ (ред. от 24.06.2025) "О персональных данных"',
  2: 'Федеральный закон от 27.05.1996 N 57-ФЗ "О государственной охране"',
  3: 'Приказ Росимущества от 01.02.2024 N 198 "Об обработке персональных данных в Федеральном агентстве по управлению государственным имуществом"',
  4: '<Письмо> Минтруда России от 01.02.2024 N 5 "Об обработке персональных данных"',
  5: 'Федеральный закон от 01.02.2024 N 7-ФЗ "О внесении изменений в Федеральный закон "О персональных данных"',
};
const forms = [['ОБРАБОТКА', 'ОБРАБОТКЕ', 'ОБРАБОТКИ'], ['ПЕРСОНАЛЬНЫХ', 'ПЕРСОНАЛЬНЫЕ'], ['ДАННЫХ', 'ДАННЫЕ']];

const context = (over: Partial<NormContext> = {}): NormContext => ({
  bank: { card: (id: number) => ({ title: TITLES[id] }) } as unknown as NormContext['bank'],
  spanOf: (lists) => Math.max(...lists.map((l) => l[0])) - Math.min(...lists.map((l) => l[0])),
  forms,
  isLaw: (id) => id < 3,
  isAmending: (id) => id === 5,
  isBudget: () => false,
  headings: () => undefined,
  dates: [],
  ...over,
});

test('the law on the subject goes before acts of one agency, letters and amendments', () => {
  const close = [[10], [11], [12]];
  const { scores, devoted } = rankNorms([1, 2, 3, 4, 5].map((id) => ({ id, lists: close, inTitle: 3 })), context());
  const order = [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  assert.equal(order[0], 1);
  assert.ok(order.indexOf(5) > order.indexOf(2));
  assert.ok(devoted.has(1) && !devoted.has(3) && !devoted.has(4) && !devoted.has(5));
});

test('an article called by the words raises its law, most of the words being enough', () => {
  const both = [1, 2].map((id) => ({ id, lists: [[103], [104], [900]], inTitle: 0 }));
  const { scores } = rankNorms(both, context({ headings: (id) => (id === 2 ? [100] : [500]), forms: [['ВЫДАЧА'], ['СПРАВОК'], ['ЖИТЕЛЯМ']] }));
  assert.equal(scores.get(2)! > scores.get(1)!, false, 'two of three words are not most of them');
  const whole = rankNorms([1, 2].map((id) => ({ id, lists: [[103], [104], [105]], inTitle: 0 })), context({ headings: (id) => (id === 2 ? [100] : [500]), forms: [['ВЫДАЧА'], ['СПРАВОК'], ['ЖИТЕЛЯМ']] }));
  assert.ok(whole.scores.get(2)! > whole.scores.get(1)!);
});

test('rules for everybody before the agreement of one trade', () => {
  const of = (title: string) => titleScore(title, [['МИКРОКЛИМАТА'], ['УСЛОВИЙ']]).score;
  assert.ok(of('"Отраслевое соглашение по авиационной промышленности на 2026 - 2028 годы"') < of('Постановление Главного государственного санитарного врача РФ от 28.01.2021 N 2 "Об утверждении санитарных правил и норм СанПиН 1.2.3685-21"'));
});

test('changes of a standard and lists of prices stand below the rules; a law with "тер" in its name is no price list', () => {
  const of = (title: string) => titleScore(title, [['ПОЛА', 'ПОЛЫ'], ['ТОЛЩИНА']]);
  assert.ok(of('"СП 29.13330.2011. Свод правил. Полы"').score > of('"Изменение N 3 к СП 29.13330.2011 "СП 29.13330.2011. Полы"').score);
  assert.ok(of('Приказ Минстроя России от 17.11.2022 N 969/пр "О формировании классификатора строительных ресурсов"').score < 0);
  assert.ok(of('Федеральный закон от 07.08.2001 N 115-ФЗ "О противодействии финансированию терроризма"').score >= 0);
});

test('the name of an act is taken without its number and what else it changes', () => {
  assert.equal(nameOf('Федеральный закон от 27.12.2018 N 498-ФЗ (ред. от 31.07.2025) "Об ответственном обращении с животными и о внесении изменений в отдельные законодательные акты"'), 'Об ответственном обращении с животными');
  assert.ok(titleScore(TITLES[3], forms).score < titleScore(TITLES[1], forms).score);
  // Asked for by name it is no narrower than wanted.
  const asked = [...forms, ['АГЕНТСТВЕ', 'АГЕНТСТВО'], ['ФЕДЕРАЛЬНОМ']];
  assert.ok(titleScore(TITLES[3], asked).devoted);
});

test('for a rule the article with the words in its heading is shown, not the list of acts or the first long paragraph', () => {
  const text = [
    'Наследство может быть принято позднее, если срок, который был установленным для совершения всех иных действий, а равно и для подачи заявления, по общему правилу прошел после его истечении',
    'О принятии наследства по истечении установленного срока: Федеральный закон от 01.02.2003 N 5-ФЗ',
    'Статья 1155. Принятие наследства по истечении установленного срока',
  ];
  const groups = [['ПРИНЯТИЕ', 'ПРИНЯТИИ', 'ПРИНЯТО'], ['НАСЛЕДСТВА', 'НАСЛЕДСТВО'], ['ИСТЕЧЕНИИ'], ['УСТАНОВЛЕННОГО', 'УСТАНОВЛЕННЫМ'], ['СРОКА', 'СРОК']];
  assert.equal(ruleSnippets(text, groups, 1)[0].paragraph, 2);
  assert.equal(snippets(text, groups, 1)[0].paragraph, 0);
});

test('the words of a chapter count for the articles in it, and an article called by them is named besides', () => {
  const chapter = [
    'Глава 47. РАБОТА ВАХТОВЫМ МЕТОДОМ',
    'Статья 299. Продолжительность вахты',
    'Продолжительность вахты не должна превышать одного месяца.',
    'Статья 300. Учет рабочего времени',
    'При вахтовом методе работы устанавливается учет времени.',
  ];
  const groups = [['ВАХТОВЫЙ', 'ВАХТОВЫМ', 'ВАХТОВОМ'], ['МЕТОД', 'МЕТОДОМ', 'МЕТОДЕ'], ['ПРОДОЛЖИТЕЛЬНОСТЬ'], ['ВАХТЫ']];
  assert.equal(ruleSnippets(chapter, groups, 1)[0].paragraph, 1);
  const rule = ['Статья 5. Сроки', 'Выдача разрешения на стройку не требуется при ремонте.', 'Статья 51. Выдача разрешения на стройку'];
  const words = [['ВЫДАЧА'], ['РАЗРЕШЕНИЯ', 'РАЗРЕШЕНИЕ'], ['СТРОЙКУ'], ['ТРЕБУЕТСЯ']];
  const [best] = ruleSnippets(rule, words, 1);
  assert.deepEqual([best.paragraph, best.close, best.other?.paragraph], [1, 1, 2]);
  // Half of the words in a heading are no call.
  assert.equal(ruleSnippets([...rule.slice(0, 2), 'Статья 51. Разрешение на стройку'], words, 1)[0].other, undefined);
});

test('a form of two groups counts for both, and words of another word do not', () => {
  const [one] = ruleSnippets(['Работам и работе', 'Работам в срок'], [['РАБОТ', 'РАБОТАМ'], ['РАБОТАМ', 'РАБОТЫ']], 1);
  assert.deepEqual([one.paragraph, one.close], [0, 1]);
  assert.deepEqual(ruleSnippets(['Сработать'], [['РАБОТ']], 1), []);
});
