import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRepealedLine, noteAt, numberedHeading, placeWords, pointAt, subpointAt, withoutFigures } from '../index/actplace.js';

test('the place a request names together with an act', () => {
  assert.deepEqual(placeWords('приложение № 2 к постановлению Правительства РФ N 354'), { rest: 'постановление Правительства РФ N 354', annex: '2' });
  assert.deepEqual(placeWords('приказ Минздрава № 29н приложение 1 п. 25'), { rest: 'приказ Минздрава № 29н', annex: '1', point: '25' });
  assert.deepEqual(placeWords('§ 6 главы 30 ГК РФ'), { rest: 'глава 30 ГК РФ', sign: '6' });
  assert.deepEqual(placeWords('пп. "б" п. 34 ПП 354'), { rest: 'п. 34 ПП 354', subpoint: 'б' });
  assert.deepEqual(placeWords('примечание 2 к ст. 158 УК РФ'), { rest: 'примечание к ст. 158 УК РФ', note: '2' });
  // The parts of an article are told by its name.
  assert.equal(placeWords('пп. 4 п. 2 ст. 333.36 НК РФ'), undefined);
  assert.equal(placeWords('ст. 158 УК РФ'), undefined);
});

test('years and sums are no part of the name of an act', () => {
  assert.equal(withoutFigures('закон о рекламе 2027'), 'закон о рекламе');
  assert.equal(withoutFigures('223-ФЗ закупка до 100 тысяч рублей'), '223-ФЗ закупка до');
  assert.equal(withoutFigures('НК РФ УСН 2027 год'), 'НК РФ УСН');
  // Rulings of plenums are told by the year.
  assert.equal(withoutFigures('пленум 7 2016'), undefined);
  assert.equal(withoutFigures('ст. 81 ТК РФ'), undefined);
});

test('a point is that of the act itself when the act has norms, else that of the rules it approves', () => {
  const rules = ['Утверждены', 'постановлением', 'ПРАВИЛА', 'ПРЕДОСТАВЛЕНИЯ УСЛУГ', '1. Правила определяют порядок.', '2. Услуги предоставляются.', '2(1). Плата вносится.'];
  const approves = ['ПОСТАНОВЛЕНИЕ', '1. Утвердить прилагаемые Правила.', '2. Опубликовать постановление.', ...rules];
  const own = ['ПОСТАНОВЛЕНИЕ', '1. Установить запрет закупок.', '2. Запрет не применяется.', ...rules];
  assert.equal(pointAt(approves, '2', 'п. 2')!.at, 8);
  assert.equal(pointAt(own, '2', 'п. 2')!.at, 2);
  assert.deepEqual(pointAt(own, '2', 'п. 2')!.others.map((o) => o.at), [8]);
  // "2.1" is asked for where the act has "2(1)".
  assert.deepEqual([pointAt(approves, '2.1', '')!.at, pointAt(approves, '2.1', '')!.number], [9, '2(1)']);
  assert.equal(pointAt(approves, '7', ''), undefined);
});

test('subpoints, notes, sections without the word and repealed lines', () => {
  const lines = ['34. Потребитель обязан:', 'а) сообщать о неисправностях;', 'б) снимать показания;', '35. Потребитель не вправе:', 'в) менять приборы;'];
  assert.equal(subpointAt(lines, 0, 'б'), 2);
  assert.equal(subpointAt(lines, 0, 'в'), undefined);
  assert.equal(noteAt(['Статья 158. Кража', '1. Кража -', 'Примечания. 1. Под хищением понимаются.', '2. Значительный ущерб.'], '2'), 3);
  assert.deepEqual(numberedHeading(['24. Дополнительные требования к движению', 'велосипедистов', '', '24.1. Движение разрешено.'], '24'), { at: 0, text: '24. Дополнительные требования к движению велосипедистов' });
  assert.equal(numberedHeading(['24. Водитель обязан остановиться.'], '24'), undefined);
  for (const l of ['6) утратил силу. - Федеральный закон', 'Статья 5. Утратила силу', '3. Исключен.']) assert.ok(isRepealedLine(l), l);
  assert.ok(!isRepealedLine('3. Закон, утративший силу, не применяется'));
});
