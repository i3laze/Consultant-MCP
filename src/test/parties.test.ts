import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { indexOf } from '../search/bankindex.js';
import { isParty, parseParty } from '../search/parties.js';
import { courtTest, judgeTest } from '../search/requisites.js';

// Only federal court practice lists participants; the index test is skipped on machines without it.
const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const bank = Base.resolveBaseDir(ROOT) ? new Base(ROOT).bank('RAPS001') : undefined;

test('a participant is a number or words of a name without the legal form', () => {
  assert.deepEqual(parseParty('7736050003'), { code: 'ИНН 7736050003' });
  assert.deepEqual(parseParty('ИНН: 123456789012'), { code: 'ИНН 123456789012' });
  assert.deepEqual(parseParty('ОГРН 1027809242933'), { code: 'ОГРН 1027809242933' });
  assert.throws(() => parseParty('123456'), /10 or 12/);
  assert.deepEqual(parseParty('ООО "Ромашка"'), { words: ['РОМАШКА'] });
  assert.deepEqual(parseParty('Общество с ограниченной ответственностью «Ромашка-2» ответчик'), { words: ['РОМАШКА', '2', 'ОТВЕТЧИК'] });
  assert.deepEqual(parseParty('ИП'), { words: ['ИП'] });
  assert.throws(() => parseParty('«»'), /give a name/);
});

test('a participant of a card is matched by whole words, digits and alphabets apart', () => {
  const inspection = 'МИФНС N5 по Омской области (Ответчик)';
  assert.ok(isParty(inspection, parseParty('МИФНС N 5')));
  assert.ok(isParty(inspection, parseParty('мифнс ответчик')));
  assert.ok(isParty('NУФНС по Краснодарскому краю (Истец)', parseParty('УФНС')));
  assert.ok(isParty(inspection, parseParty('омск*')));
  assert.ok(!isParty(inspection, parseParty('омск')));
  assert.ok(!isParty(inspection, parseParty('мифнс истец')));
  assert.ok(isParty('ИНН 1310188611 (Истец)', parseParty('1310188611')));
});

test('the index finds the cases of a participant by name, role and number', { skip: !bank }, () => {
  const parties = indexOf(bank!).parties;
  const all = parties.find(parseParty('Т Плюс'));
  const defendant = parseParty('Т Плюс ответчик');
  const found = parties.find(defendant);
  assert.ok(found.size > 0 && found.size < all.size);
  for (const id of [...found].slice(0, 50)) {
    assert.ok(all.has(id));
    assert.ok(bank!.card(id).caseSummary?.parties.some((p) => isParty(p, defendant)), `document ${id}`);
  }
  assert.ok(parties.find(parseParty('6315376946')).size > 0);
});

test('a number with the role of the participant', () => {
  const q = parseParty('7708503727 истец');
  assert.deepEqual(q, { code: 'ИНН 7708503727', role: 'ИСТЕЦ' });
  assert.deepEqual(parseParty('ИНН 7708503727 (Ответчик)'), { code: 'ИНН 7708503727', role: 'ОТВЕТЧИК' });
  assert.ok(isParty('ИНН 7708503727 (Истец)', q));
  assert.ok(!isParty('ИНН 7708503727 (Ответчик)', q));
});

test('a judge by surname and initials, a court by its words', () => {
  const value = 'АРБИТРАЖНЫЙ СУД / ИВАНОВА-ПЕТРОВА А.Б.';
  for (const q of ['Иванова-Петрова', 'Иванова-Петрова А.', 'иванова-петрова а.б.', 'Иванова-Петрова Анна Борисовна']) assert.ok(judgeTest(q)(value), q);
  for (const q of ['Иванова', 'Иванова-Петрова В.', 'Иванова-Петрова А.В.', 'Арбитражный']) assert.ok(!judgeTest(q)(value), q);
  assert.throws(() => judgeTest('А.Б.'), /surname first/);
  assert.ok(courtTest('перовский районный')('ПЕРОВСКИЙ РАЙОННЫЙ СУД Г. МОСКВЫ'));
  assert.ok(!courtTest('перовский городской')('ПЕРОВСКИЙ РАЙОННЫЙ СУД'));
});
