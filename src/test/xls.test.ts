import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileText } from '../format/filetext.js';
import { sheetsText, shapeOf, shown } from '../format/sheet.js';

const rec = (id: number, ...parts: (number[] | Buffer)[]): Buffer => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  const head = Buffer.alloc(4);
  head.writeUInt16LE(id, 0);
  head.writeUInt16LE(body.length, 2);
  return Buffer.concat([head, body]);
};
const u16 = (...n: number[]): Buffer => Buffer.from(n.flatMap((v) => [v & 255, v >> 8]));
const u32 = (n: number): Buffer => u16(n & 0xffff, n >>> 16);
const f64 = (n: number): Buffer => {
  const b = Buffer.alloc(8);
  b.writeDoubleLE(n, 0);
  return b;
};
const wide = (s: string): Buffer => Buffer.from(s, 'utf16le');

/** A workbook of one sheet as the bare list of records. */
function workbook(...cells: Buffer[]): Buffer {
  const bof = (kind: number): Buffer => rec(0x809, u16(0x600, kind, 0, 0), [0, 0, 0, 0, 0, 0, 0, 0]);
  // The second string is cut inside: its rest starts with the width of the characters anew.
  const sst = [rec(0xfc, u32(2), u32(2), u16(5), [1], wide('Ставк'), u16(7), [1], wide('Нал')), rec(0x3c, [1], wide('ог\u00a0А'))];
  const styles = [rec(0xe0, u16(0, 0)), rec(0xe0, u16(0, 14)), rec(0xe0, u16(0, 9))];
  const before = Buffer.concat([bof(5), ...styles, ...sst]);
  const sheetAt = before.length + 4 + 8 + 5 + 4;
  return Buffer.concat([before, rec(0x85, u32(sheetAt), [0, 0, 5, 0], Buffer.from('Sheet')), rec(0x0a), bof(0x10), ...cells, rec(0x0a)]);
}

test('cells of an XLS: shared strings, numbers, dates, percents and what a formula gave', () => {
  const book = workbook(
    rec(0xfd, u16(0, 0, 0), u32(0)),
    rec(0xfd, u16(0, 1, 0), u32(1)),
    rec(0x203, u16(1, 0, 1), f64(46379)),
    rec(0xbd, u16(1, 1), u16(2), u32((20 << 2) | 3), u16(0), u32((1234 << 2) | 2), u16(2)),
    rec(0x06, u16(2, 0, 0), [0, 0, 0, 0, 0, 0, 0xff, 0xff], u16(0), u32(0), u16(0)),
    rec(0x207, u16(2), [1], wide('Да')),
  );
  assert.equal(fileText(book), 'Ставк | Налог А\n23.12.2026 | 20% | 1234\nДа');
});

test('a workbook with a password or a damaged file gives no text and no error', () => {
  const bof = rec(0x809, u16(0x600, 5, 0, 0), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(fileText(Buffer.concat([bof, rec(0x2f, u16(1)), rec(0x0a)])), null);
  assert.equal(fileText(Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(2000)])), null);
});

test('number formats: dates, percents, leading zeros', () => {
  assert.equal(shapeOf(164, 'dd/mm/yyyy;@'), 'date');
  assert.equal(shapeOf(164, '[$-419]d\\ mmmm\\ yyyy\\ "г.";@'), 'date');
  assert.equal(shapeOf(164, '#,##0.00\\ "дней"'), undefined);
  assert.equal(shapeOf(164, '[Red]0.00'), undefined);
  assert.equal(shapeOf(164, 'General'), undefined);
  assert.equal(shown(77, shapeOf(164, '000')), '077');
  assert.equal(shown(0.1 + 0.2, undefined), '0.3');
  assert.equal(shown(1, 'date'), '01.01.1900');
  assert.equal(shown(0.5, 'time'), '12:00');
  assert.equal(shown(-5, 'date'), '-5');
});

test('an empty cell of a table keeps the values under their headings', () => {
  const line = (...cells: (string | undefined)[]): [number, string][] => cells.flatMap((c, i): [number, string][] => (c === undefined ? [] : [[i, c]]));
  const rows = [line('Район', 'Тариф', 'Льгота'), line('Северный', '10', '5'), line('Южный', undefined, '7'), line('Западный', '12', '6')];
  assert.equal(sheetsText([{ name: '1', rows: new Map(rows.map((r, i) => [i, r])) }]).split('\n')[2], 'Южный | | 7');
});

test('characters in boxes make words, single figures of a table stay apart', () => {
  const row = (from: number, step: number, s: string): [number, string][] => [...s].map((c, i): [number, string] => [from + i * step, c]).filter(([, c]) => c !== ' ');
  const form = { name: '1', rows: new Map([[0, [[0, 'Имя'], ...row(3, 2, 'ИВАН ИЛЬИЧ')] as [number, string][]], [1, [...row(0, 1, '77'), ...row(9, 1, '05')]]]) };
  assert.equal(sheetsText([form]), 'Имя | ИВАН ИЛЬИЧ\n77 | 05');
  assert.equal(sheetsText([{ name: '1', rows: new Map([[0, row(0, 1, '1234')], [1, row(0, 1, 'ХХХХ')]]) }]), '1 | 2 | 3 | 4\nХ | Х | Х | Х');
});
