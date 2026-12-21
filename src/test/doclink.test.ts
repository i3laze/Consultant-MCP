import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consExeOf } from '../doclink.js';

/** A protocol key as `reg export` writes it (UTF-16 file, decoded here), quotes and backslashes escaped. */
const exported = (exe: string) =>
  'Windows Registry Editor Version 5.00\r\n\r\n' +
  '[HKEY_CURRENT_USER\\Software\\Classes\\ConsultantBel\\shell\\open\\command]\r\n' +
  `@="\\"${exe.replace(/\\/g, '\\\\')}\\" /url \\"%1\\""\r\n\r\n`;

test('cons.exe of a protocol is read from reg export text, Cyrillic and spaces kept', () => {
  assert.equal(consExeOf(exported('D:\\Консультант Бел\\Cons.exe')), 'D:\\Консультант Бел\\Cons.exe');
  assert.equal(consExeOf(exported('D:\\Consultant\\cons.exe')), 'D:\\Consultant\\cons.exe');
});

test('no cons.exe command: nothing', () => {
  assert.equal(consExeOf(''), undefined);
  assert.equal(consExeOf('[HKEY_CURRENT_USER\\Software\\Classes\\X\\shell\\open\\command]\r\n@="notepad.exe %1"\r\n'), undefined);
});
