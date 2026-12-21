import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consExeOf } from '../doclink.js';

/** CP866 bytes of a string (ASCII plus Russian letters), as reg.exe writes them on a Russian Windows. */
function cp866(s: string): Buffer {
  return Buffer.from(
    [...s].map((ch) => {
      const c = ch.charCodeAt(0);
      if (c < 0x80) return c;
      if (c >= 0x410 && c <= 0x42f) return 0x80 + (c - 0x410); // А..Я
      if (c >= 0x430 && c <= 0x43f) return 0xa0 + (c - 0x430); // а..п
      if (c >= 0x440 && c <= 0x44f) return 0xe0 + (c - 0x440); // р..я
      throw new Error(`no CP866 byte for ${ch}`);
    }),
  );
}

const line = (exe: string) => `\r\nHKEY_CURRENT_USER\\Software\\Classes\\ConsultantPlus\\shell\\open\\command\r\n    (Default)    REG_SZ    "${exe}" /url "%1"\r\n`;

test('cons.exe in a Cyrillic folder is read from reg.exe output in the OEM code page', () => {
  const exe = 'C:\\Консультант Бел\\Cons.exe';
  assert.equal(consExeOf(cp866(line(exe)), (p) => p === exe), exe);
});

test('UTF-8 and Latin paths still work; an unknown path falls back to the first decoding', () => {
  const exe = 'D:\\Consultant\\Cons.exe';
  assert.equal(consExeOf(Buffer.from(line(exe), 'latin1'), (p) => p === exe), exe);
  const cyr = 'C:\\Консультант\\Cons.exe';
  assert.equal(consExeOf(Buffer.from(line(cyr), 'utf8'), (p) => p === cyr), cyr);
  assert.equal(consExeOf(Buffer.from(line(exe), 'latin1'), () => false), exe);
  assert.equal(consExeOf(Buffer.from('nothing here')), undefined);
});
