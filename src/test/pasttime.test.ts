import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pastTime } from '../index/pasttime.js';

const dayOf = (s: string): string | undefined => pastTime(s)?.day;

test('a past day is told in many ways', () => {
  assert.equal(dayOf('ст. 395 ГК на 01.05.2015'), '2015-05-01');
  assert.equal(dayOf('пдд в редакции от 1 мая 2015'), '2015-05-01');
  assert.equal(dayOf('пдд в мае 2020'), '2020-05-01');
  assert.equal(dayOf('пдд на май 2020 года'), '2020-05-01');
  assert.equal(dayOf('ст. 81 ТК РФ в марте 2019'), '2019-03-01');
  assert.equal(pastTime('налог в 2015 году')?.year, '2015');
  assert.equal(pastTime('закон о занятости населения 1991 года')?.year, '1991');
  assert.equal(pastTime('закон о занятости населения 1991 года ст. 25')?.words, 'закон о занятости населения ст. 25');
  assert.equal(pastTime('отпуск за 2020 календарный ст. 25'), undefined);
  assert.equal(pastTime('пдд на 31.02.2020')?.impossible, '31.02.2020');
  assert.equal(pastTime('пдд в первоначальной редакции')?.original, true);
});

test('words that only look like a month are none', () => {
  assert.equal(dayOf('гост на мазь 2020'), undefined);
  assert.equal(dayOf('акциз на масло 2020'), undefined);
});

test('the law that made the edition is not the one asked about', () => {
  const by = pastTime('ст. 230 НК РФ в редакции Федерального закона от 31.07.2023 N 389-ФЗ');
  assert.deepEqual([by?.day, by?.law, by?.amended], ['2023-07-31', '389-ФЗ', true]);
  assert.equal(pastTime('ст. 193 ТК РФ в редакции Федерального закона N 90-ФЗ')?.law, '90-ФЗ');
  assert.equal(pastTime('ст. 193 ТК РФ'), undefined);
});
