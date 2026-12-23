import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { namedByEditors } from '../index/editornames.js';
import { NormChecker } from '../index/outdated.js';
import { checkDigitsAgree, mayBe, misspelt } from '../search/near.js';
import { linesWith, otherSpellings } from '../search/spellings.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const base = Base.resolveBaseDir(ROOT) ? new Base(ROOT) : undefined;
const law = base?.bank('LAW');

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

test('a number is looked for the way the document may write it', () => {
  assert.ok(otherSpellings('450 миллионов').some((s) => '450 млн. рублей'.includes(s)));
  assert.ok(otherSpellings('200000 рублей').includes('200 000 рублей'));
  assert.ok(otherSpellings('не реже 1 раза').includes('не реже одного раза'));
  assert.deepEqual(otherSpellings('неустойка'), []);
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
