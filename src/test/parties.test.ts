import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { indexOf } from '../search/bankindex.js';
import { latestNote } from '../index/outdated.js';
import { isParty, parseParty } from '../search/parties.js';
import { courtTest, judgeTests } from '../search/requisites.js';

// Only federal court practice lists participants; the index test is skipped on machines without it.
const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const bank = Base.resolveBaseDir(ROOT) ? new Base(ROOT).bank('RAPS001') : undefined;

test('a court is one of the region asked for', () => {
  const novosibirsk = courtTest('Арбитражный суд Новосибирской области');
  assert.ok(novosibirsk('АРБИТРАЖНЫЙ СУД НОВОСИБИРСКОЙ ОБЛАСТИ'));
  assert.ok(!novosibirsk('АРБИТРАЖНЫЙ СУД Г. МОСКВЫ'));
  assert.ok(!novosibirsk('АРБИТРАЖНЫЙ СУД ГОРОДА СЕВАСТОПОЛЯ'));
  assert.ok(!courtTest('Ленинский районный суд Тульской области')('ЛЕНИНСКИЙ РАЙОННЫЙ СУД Г. ПЕРМИ'));
  assert.ok(courtTest('Ленинский районный суд г. Воронежа Воронежской области')('ЛЕНИНСКИЙ РАЙОННЫЙ СУД Г. ВОРОНЕЖА'));
  assert.ok(courtTest('АСГМ')('АРБИТРАЖНЫЙ СУД Г. МОСКВЫ'));
  assert.ok(!courtTest('АСГМ')('АРБИТРАЖНЫЙ СУД МОСКОВСКОЙ ОБЛАСТИ'));
  assert.ok(courtTest('Арбитражный суд СПб и ЛО')('АРБИТРАЖНЫЙ СУД ГОРОДА САНКТ-ПЕТЕРБУРГА И ЛЕНИНГРАДСКОЙ ОБЛАСТИ'));
  assert.ok(courtTest('Арбитражный суд Татарстана')('АРБИТРАЖНЫЙ СУД РЕСПУБЛИКИ ТАТАРСТАН'));
});

test('a surname in another case, a double one, one a letter apart', () => {
  const fits = (asked: string, name: string): boolean => judgeTests(asked).every((t) => t(name));
  assert.ok(fits('Дубравы Д.И.', 'ДУБРАВА Д.И.'));
  assert.ok(fits('судьи Осинова Ю.А.', 'ОСИНОВ Ю.А.'));
  assert.ok(!fits('Осинова Ю.А.', 'ОСИНОВ Ю.А.'));
  assert.ok(fits('Осиновым-Коваленко', 'ОСИНОВ-КОВАЛЕНКО Д.А.'));
  assert.ok(fits('~КОВАЛЕНКО', 'ОСИНОВ-КОВАЛЕНКО Д.А.'));
  assert.ok(fits('~ОСЕНОВ', 'ОСИНОВ Ю.А.'));
  assert.ok(!fits('~ОСИНОВ', 'РЯБИНОВ Ю.А.'));
});

test('the day of the latest amendment is that of the notes, not of the acts named in the text', () => {
  assert.equal(latestNote(['1. Порядок установлен законом от 01.02.2026 N 1-ФЗ.', '(в ред. Федеральных законов от 04.08.2023 N 474-ФЗ, от 08.08.2024 N 227-ФЗ)']), '2024-08-08');
  assert.equal(latestNote(['1. Без изменений.']), '');
});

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

test('a court under the names people give it', () => {
  const yes: [string, string][] = [
    ['Арбитражный суд города Москвы', 'АРБИТРАЖНЫЙ СУД Г. МОСКВЫ'], ['АС Москвы', 'АРБИТРАЖНЫЙ СУД Г. МОСКВЫ'],
    ['Перовский районный суд г. Москвы', 'ПЕРОВСКИЙ РАЙОННЫЙ СУД'], ['Перовского районного суда города Москвы', 'ПЕРОВСКИЙ РАЙОННЫЙ СУД Г. МОСКВЫ (МОСКОВСКАЯ ОБЛАСТЬ)'],
    ['Ленинский районный суд города Пензы', 'ЛЕНИНСКИЙ РАЙОННЫЙ СУД Г. ПЕНЗЫ (ПЕНЗЕНСКАЯ ОБЛАСТЬ)'], ['Ленинский районный суд г. Пензы', 'ЛЕНИНСКИЙ РАЙОННЫЙ СУД ГОРОДА ПЕНЗЫ'],
    ['Ленинский районный суд г. Пензы Пензенской области', 'ЛЕНИНСКИЙ РАЙОННЫЙ СУД Г. ПЕНЗЫ (ПЕНЗЕНСКАЯ ОБЛАСТЬ)'],
    ['Кировский районный суд г. Уфы Республики Башкортостан', 'КИРОВСКИЙ РАЙОННЫЙ СУД Г. УФЫ (РЕСПУБЛИКА БАШКОРТОСТАН)'],
    ['Одинцовский городской суд Московской области', 'ОДИНЦОВСКИЙ ГОРОДСКОЙ СУД'], ['Арбитражного суда Пермского края', 'АРБИТРАЖНЫЙ СУД ПЕРМСКОГО КРАЯ'],
    ['Мосгорсуд', 'МОСКОВСКИЙ ГОРОДСКОЙ СУД'], ['мировой судья судебного участка N 5', 'МИРОВОЙ СУДЬЯ'],
    ['Арбитражный суд Санкт-Петербурга', 'АРБИТРАЖНЫЙ СУД Г. САНКТ-ПЕТЕРБУРГА И ЛЕНИНГРАДСКОЙ ОБЛАСТИ'],
  ];
  for (const [q, v] of yes) assert.ok(courtTest(q)(v), `${q} -> ${v}`);
  const no: [string, string][] = [
    ['Арбитражный суд города Москвы', 'АРБИТРАЖНЫЙ СУД МОСКОВСКОЙ ОБЛАСТИ'], ['Ленинский районный суд г. Пензы', 'ЛЕНИНСКИЙ РАЙОННЫЙ СУД Г. ВОРОНЕЖА'],
    ['Ленинский районный суд Саратовской области', 'ЛЕНИНСКИЙ РАЙОННЫЙ СУД Г. УФЫ (РЕСПУБЛИКА БАШКОРТОСТАН)'], ['Ленинский районный суд г. Пензы', 'ЛЕНИНСКИЙ РАЙОННЫЙ СУД'],
    ['Тверской районный суд', 'КАЛИНИНСКИЙ РАЙОННЫЙ СУД ТВЕРСКОЙ ОБЛАСТИ'], ['районный суд г. Москвы', 'ПЕРОВСКИЙ РАЙОННЫЙ СУД'],
  ];
  for (const [q, v] of no) assert.ok(!courtTest(q)(v), `${q} -> ${v}`);
});

test('a judge by surname and initials, a court by its words', () => {
  const judgeTest = (q: string): ((v: string) => boolean) => {
    const tests = judgeTests(q);
    return (v) => tests.every((t) => t(v));
  };
  const value = 'АРБИТРАЖНЫЙ СУД / ИВАНОВА-ПЕТРОВА А.Б.';
  for (const q of ['Иванова-Петрова', 'Иванова-Петрова А.', 'иванова-петрова а.б.', 'Иванова-Петрова Анна Борисовна']) assert.ok(judgeTest(q)(value), q);
  for (const q of ['Иванова', 'Иванова-Петрова В.', 'Иванова-Петрова А.В.', 'Арбитражный']) assert.ok(!judgeTest(q)(value), q);
  assert.throws(() => judgeTest('А.Б.'), /surname first/);
  assert.ok(courtTest('перовский районный')('ПЕРОВСКИЙ РАЙОННЫЙ СУД Г. МОСКВЫ'));
  assert.ok(!courtTest('перовский городской')('ПЕРОВСКИЙ РАЙОННЫЙ СУД'));
  assert.equal(judgeTests('Иванова А.Б., Петров В.Г.').length, 2);
  assert.equal(judgeTests('Иванова А.Б. Петров В.Г. и Сидоров').length, 3);
  assert.equal(judgeTests('Иванова, А.Б.').length, 1);
  for (const [q, v] of [['судьи Ивановой А.Б.', 'ИВАНОВА А.Б.'], ['Петровым', 'ПЕТРОВ В.Г.'], ['Полянской', 'ПОЛЯНСКАЯ Г.В.'], ['Трубецкой', 'ТРУБЕЦКОЙ Г.В.'], ['Иван*', 'ИВАНОВА А.Б.']]) assert.ok(judgeTest(q)(v), q);
  assert.ok(!judgeTest('Иванова')('ИВАНОВ А.Б.'));
});
