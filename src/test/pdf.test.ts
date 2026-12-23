import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as zlib from 'node:zlib';
import { Base } from '../base/base.js';
import { fileText } from '../format/filetext.js';
import { attachmentsOf } from '../index/attachments.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const base = Base.resolveBaseDir(ROOT) ? new Base(ROOT) : undefined;
const attached = (bank: string, id: number, n: number): string | null => fileText(attachmentsOf(base!.bank(bank)!, id)[n - 1].data());

const DIFFERENCES = '/Encoding << /Differences [1 /afii10017 /afii10072 /afii10090 /space /one /two /period /g77] >>';
/** A file of one page; `content` is packed when `flate`. */
function page(content: string, { font = DIFFERENCES, flate = false, trailer = '' } = {}): Buffer {
  const body = flate ? zlib.deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Kids [3 0 R] /Resources << /Font << /F1 4 0 R >> >> >> endobj
3 0 obj << /Type /Page /Contents 5 0 R >> endobj\n4 0 obj << /Type /Font /Subtype /Type1 /FirstChar 1 /Widths [600 600 600 300 600 600 300 600] ${font} >> endobj
5 0 obj << /Length ${body.length} ${flate ? '/Filter /FlateDecode' : ''} >> stream\n`, 'latin1'),
    body,
    Buffer.from(`\nendstream endobj\ntrailer << /Root 1 0 R ${trailer} >>`, 'latin1'),
  ]);
}

test('a PDF: letters by the names of glyphs, words, columns and paragraphs by their places', () => {
  const words = 'BT /F1 10 Tf 50 700 Td (\\001\\002\\003) Tj 60 0 Td (\\005\\006) Tj 0 -14 Td [(\\002) -400 (\\003\\003)] TJ ET';
  assert.equal(fileText(page(words)), 'Акт | 12\nк тт'.replace('Акт', 'Ажш').replace('к тт', 'ж шш'));
  assert.equal(fileText(page(words, { flate: true })), fileText(page(words)));
});

test('a PDF without text gives an empty one, a locked or damaged one none', () => {
  assert.equal(fileText(page('q 100 0 0 100 0 0 cm /Im1 Do Q')), '');
  assert.equal(fileText(page('BT ET', { trailer: '/Encrypt 9 0 R' })), null);
  assert.equal(fileText(Buffer.from('%PDF-1.4')), null);
});

test('PDF and DOC of the database', { skip: !base }, () => {
  assert.match(attached('FKRNK', 200, 1)!, /Декларация считается непредставленной и ее придется подать заново/);
  assert.match(attached('FKRNK', 107, 1)!, /Форма по ОКУД \| 0330201/);
  // A blank form recognised as English text.
  assert.equal(attached('FKRNK', 262, 3), '');
  const doc = attached('PNPA', 16883, 1)!;
  assert.match(doc, /начало: \| 23-08-16\nокончание: \| 05-09-16/);
  assert.ok(!/HYPERLINK|[\x00-\x08]/.test(doc));
});
