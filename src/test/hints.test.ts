import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { everydayActs } from '../index/everyday.js';
import { namedByEditors } from '../index/editornames.js';
import { NormChecker } from '../index/outdated.js';
import { namedByTitle } from '../search/similar.js';
import { checkDigitsAgree, mayBe, misspelt } from '../search/near.js';
import { fold, wanted } from '../search/numbers.js';
import { linesWith as lines_ } from '../search/spellings.js';

const linesWith = (all: string[], phrases: string[], from: number): object[] => lines_(all, phrases.map((p) => wanted(p)), from);

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const base = Base.resolveBaseDir(ROOT) ? new Base(ROOT) : undefined;
const law = base?.bank('LAW');

test('a consultation on an act that lost force since says so', { skip: !base }, () => {
  const answers = base!.bank('KGL')!;
  const ended = new NormChecker(base!, 60_000).changedSince(answers, 45719).filter((n) => n.ended);
  assert.deepEqual(ended.map((n) => [n.id, n.ended!.last]), [[317532, '2023-08-31']]);
});

test('articles of a repealed chapter are named first', { skip: !law || !base!.bank('QUEST') }, () => {
  const [first] = new NormChecker(base!, 60_000).changedSince(base!.bank('QUEST')!, 184809);
  assert.deepEqual([first.article, first.gone], ['Статья 346.26', 'article']);
});

test('slips of the pen and check digits', () => {
  assert.ok(mayBe('НИУСТОЙКА', 'НЕУСТОЙКА') && mayBe('ШЕРБИНСКИЙ', 'ЩЕРБИНСКИЙ'));
  assert.ok(!mayBe('ДОМ', 'ДЫМ') && !mayBe('АРЕНДА', 'АРМИЯ'));
  assert.deepEqual(misspelt(['Постановление', 'Приказ', 'Распоряжение'], 'пастановление'), ['Постановление']);
  // The numbers of the examples of the tax service, and the same with the last digit changed.
  assert.equal(checkDigitsAgree('7707083893'), true);
  assert.equal(checkDigitsAgree('7707083894'), false);
  assert.equal(checkDigitsAgree('500100732259'), true);
  assert.equal(checkDigitsAgree('1027700132195'), true);
  assert.equal(checkDigitsAgree('123'), undefined);
});

test('a number is found in every way to write it, never inside of a longer one', () => {
  const finds = (asked: string, text: string): boolean => wanted(asked).test(fold(text));
  const yes: [string, string][] = [
    ['50000 рублей', 'штраф 50 000 рублей'], ['50 000 рублей', 'в размере 50 тыс. руб.'], ['50 000 рублей', 'от десяти до пятидесяти тысяч рублей'], ['50 000 рублей', '50 000 (пятьдесят тысяч) рублей'],
    ['600 тыс. руб.', 'не превышающую шестисот тысяч рублей'], ['1000 рублей', 'в размере одной тысячи рублей'], ['1000 рублей', 'тысячи рублей'], ['2 млн', '2 000 000'], ['2,4 млн', 'до 2,4 миллиона рублей'], ['450 миллионов', '450 млн. рублей'],
    ['13%', '13 процентов'], ['0,5%', '0,5 процента'], ['0,1 процента', 'одной десятой процента'], ['20 процентов', '20%'], ['1 раза', 'не реже одного раза'], ['одного раза', 'не реже 1 раза'], ['3 года', 'до трех лет'],
    ['пятидесяти тысяч рублей', '50 000 рублей'], ['250 000 рублей', 'двухсот пятидесяти тысяч рублей'], ['3,5', 'ставка 3,5'], ['12.21', 'статья 12.21.4'], ['44-ФЗ', 'закон 44-ФЗ'],
    ['20 дней', 'в течение 20 календарных дней'], ['28 дней', 'двадцати восьми рабочих дней'], ['45 тысяч рублей', 'от сорока пяти тысяч до пятидесяти тысяч рублей'],
    ['1/4', 'одной четверти'], ['1/150 ключевой ставки', 'одной сто пятидесятой ключевой ставки'], ['1/300', '1/300 ставки'], ['0,5%', 'половины процента'],
  ];
  for (const [asked, text] of yes) assert.ok(finds(asked, text), asked + ' / ' + text);
  const no: [string, string][] = [
    ['50000 рублей', '250 тысяч рублей'], ['50 000 рублей', '250 000 рублей'], ['50 000 рублей', 'ста пятидесяти тысяч рублей'], ['100 000 рублей', 'ста пятидесяти тысяч рублей'], ['2 млн', '22 000 000'], ['250 000', '3 250 000'], ['5 рублей', '50 рублей'],
    ['50 рублей', 'пятидесяти тысяч рублей'], ['3,5', '73,55 кВт'], ['5%', '0,5%'], ['5 процентов', 'двадцати пяти процентов'], ['500', '500 000'], ['12.21', '112.21'],
    ['1000 рублей', '312 тысяч рублей'], ['5 рублей', 'от 5 до 10 тысяч рублей'], ['20 дней', '120 календарных дней'], ['1/4', '11/4'],
  ];
  for (const [asked, text] of no) assert.ok(!finds(asked, text), asked + ' / ' + text);
});

test('a phrase that goes over the end of a line is found once', () => {
  const lines = ['могут повлечь искажение', 'данных бухгалтерской отчет-', 'ности и налоговой', 'искажение данных'];
  assert.deepEqual(linesWith(lines, ['искажение данных'], 0), [{ index: 0, through: 1 }, { index: 3 }]);
  assert.deepEqual(linesWith(lines, ['отчетности'], 0), [{ index: 1, through: 2 }]);
  assert.deepEqual(linesWith(lines, ['нет'], 0), []);
});

test('names the editors give to documents', { skip: !law }, () => {
  const titles = (q: string): string[] => namedByEditors(law!, q).map((id) => law!.card(id).title ?? '');
  assert.ok(titles('время тишины').some((t) => /тишины и покоя граждан/.test(t)));
  assert.ok(titles('прожиточный минимум').some((t) => /прожиточного минимума/i.test(t)));
  for (const q of ['закон', 'штраф', 'неустойка', '']) assert.deepEqual(namedByEditors(law!, q), [], q);
});

test('a change of a norm is told by the day it took effect, also when the law is older than the consultation', { skip: !law }, () => {
  const look = (bank: string, id: number): { article: string; from?: string; amended: string }[] => {
    const checker = new NormChecker(base!, 20_000);
    const b = base!.bank(bank)!;
    return checker.changedSince(b, id).map((n) => ({ article: n.article, from: checker.changedFrom(n, b, id), amended: n.amended }));
  };
  assert.deepEqual(look('CJI', 148369), [{ article: 'Статья 12.21.4', from: '2024-09-01', amended: '2023-07-31' }]);
  assert.deepEqual(look('KGL', 87378), [{ article: 'Статья 20', from: '2026-01-20', amended: '2025-07-23' }]);
  assert.deepEqual(look('KGL', 31138), []);
});

test('acts and tables that bear the name asked for', { skip: !law }, () => {
  const titles = (q: string): string[] => namedByTitle([law!], q, 3).map((s) => law!.card(s.id).title);
  assert.match(titles('единая предельная величина базы для исчисления страховых взносов 2026')[0], /N 1705/);
  assert.match(titles('производственный календарь 2026 перенос выходных дней')[0], /N 1466/);
  assert.match(titles('тарифы страховых взносов на 2026 год')[0], /Справочная информация/);
  for (const q of ['соседи шумят ночью куда жаловаться', 'могут ли уволить на больничном', 'возврат товара', 'страховые взносы']) assert.deepEqual(titles(q).filter((t) => !/взнос/i.test(t)), [], q);
});

test('of a book only the norms of the place read', { skip: !law || !base!.bank('PBI')?.has(269188) }, () => {
  const book = base!.bank('PBI')!;
  const at = (from: number): number => new NormChecker(base!, 20_000).changedSince(book, 269188, [from - 20, from + 20]).length;
  const whole = new NormChecker(base!, 20_000).changedSince(book, 269188).length;
  assert.ok(at(15703) < whole, `${at(15703)} of ${whole}`);
});

test('everyday names of laws the database does not know', () => {
  assert.match(everydayActs('Антиколлекторский закон')[0], /230-ФЗ/);
  assert.match(everydayActs('как получить единое пособие на ребенка')[0], /N 2330/);
  assert.match(everydayActs('код ТН ВЭД ЕАЭС')[0], /N 80/);
  assert.match(everydayActs('календарь прививок')[0], /1122н/);
  assert.match(everydayActs('единое пособие на ребенка')[0], /N 2330/);
  for (const q of ['деттяр', 'единое пособие по безработице', 'антиколлекторское агентство', 'пособие по безработице', 'единовременное пособие при рождении', 'ипотека для семьи', 'закон о рекламе']) assert.deepEqual(everydayActs(q), [], q);
});
