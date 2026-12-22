import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as zlib from 'node:zlib';
import { Base } from '../base/base.js';
import { fileText } from '../format/filetext.js';
import { contentsOf, notesOf } from '../index/annotations.js';
import { attachmentName, attachmentsOf } from '../index/attachments.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const available = Base.resolveBaseDir(ROOT) !== undefined;
const base = available ? new Base(ROOT) : undefined;
const bank = (name: string) => {
  const b = base!.bank(name);
  assert.ok(b, `${name} is installed`);
  return b;
};
const LABOUR_CODE = 527116;

test('a note stands before the paragraph it is about', { skip: !available }, () => {
  const law = bank('LAW');
  const paragraphs = law.paragraphs(LABOUR_CODE);
  const notes = notesOf(law, LABOUR_CODE);
  const [at] = [...notes].find(([, n]) => n.includes('смысла ч. 1 ст. 6 '))!;
  assert.match(paragraphs[at], /^К ведению федеральных органов государственной власти/);
  assert.ok(![...notes.values()].some((n) => /текст в предыдущей редакции/.test(n)));
});

test('headings of the contents point at their paragraphs', { skip: !available }, () => {
  const law = bank('LAW');
  const paragraphs = law.paragraphs(LABOUR_CODE);
  const articles = contentsOf(law, LABOUR_CODE).filter((h) => /^Статья \d/.test(h.text));
  assert.ok(articles.length > 400);
  for (const h of articles) {
    const number = /^Статья [\d.]*\d/.exec(h.text)![0];
    assert.ok(paragraphs[h.paragraph].startsWith(number), `${number} at ${h.paragraph}: ${paragraphs[h.paragraph].slice(0, 60)}`);
  }
});

test('a deflated block as long as its fields is not taken for a stored one', { skip: !available }, () => {
  const book = bank('CMB');
  const total = book.paragraphs(17766).length;
  for (const at of notesOf(book, 17766).keys()) assert.ok(at <= total);
  for (const h of contentsOf(book, 17766)) assert.ok(book.paragraphs(17766)[h.paragraph].trim(), h.text);
});

test('attached files keep their names and content', { skip: !available }, () => {
  const files = attachmentsOf(bank('GRZN'), 115);
  assert.equal(files[0].name, 'ZAP_30613.278.XLSX');
  assert.match(fileText(files[0].data())!, /Единая форма/);
  assert.deepEqual(attachmentsOf(bank('LAW'), LABOUR_CODE), []);
});

test('names in either code page, without path characters', () => {
  assert.equal(attachmentName(Buffer.from([0x5f, 0xcf, 0xd0, 0xc8, 0x2e, 0x50, 0x44, 0x46])), '_ПРИ.PDF');
  assert.equal(attachmentName(Buffer.from([0x8f, 0xe0, 0xa8, 0x2e, 0x50, 0x44, 0x46])), 'При.PDF');
  assert.equal(attachmentName(Buffer.from('..\\a/b.RTF')), '.._a_b.RTF');
});

test('text of RTF, HTML and DOCX', () => {
  const rtf = "{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}{\\*\\generator x;}\\'c4\\'e0\\par \\u1053?\\u1077?\\cell 2\\cell\\row}";
  assert.equal(fileText(Buffer.from(rtf, 'latin1')), 'Да\nНе | 2');
  assert.equal(fileText(Buffer.from('<html><head><title>x</title></head><body><p>a&nbsp;&lt;b</p><table><tr><td>1</td><td>2</td></tr></table></body></html>')), 'a <b\n1 | 2');
  assert.equal(fileText(Buffer.from('%PDF-1.4')), null);

  const xml = Buffer.from('<w:document><w:body><w:p><w:r><w:t>Акт</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:t>А</w:t></w:p></w:tc><w:tc><w:p><w:t>Б</w:t></w:p></w:tc></w:tr></w:tbl></w:body></w:document>');
  const name = Buffer.from('word/document.xml');
  const body = zlib.deflateRawSync(xml);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + body.length, 16);
  assert.equal(fileText(Buffer.concat([local, name, body, central, name, end])), 'Акт\nА | Б');
});
