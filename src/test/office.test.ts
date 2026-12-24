import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as zlib from 'node:zlib';
import { fileText } from '../format/filetext.js';

/** A ZIP of these parts, as the office formats are. */
function zip(parts: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let at = 0;
  for (const [title, text] of Object.entries(parts)) {
    const name = Buffer.from(title);
    const body = zlib.deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(at, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    at += 30 + name.length + body.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

const level = (n: number, format: string, text: string): string => `<w:lvl w:ilvl="${n}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl>`;
const NUMBERING = `<w:numbering><w:abstractNum w:abstractNumId="0">${level(0, 'decimal', '%1.')}${level(1, 'decimal', '%1.%2.')}${level(2, 'russianLower', '%3)')}${level(3, 'bullet', '-')}</w:abstractNum><w:num w:numId="5"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
const point = (n: number, text: string): string => `<w:p><w:pPr><w:numPr><w:ilvl w:val="${n}"/><w:numId w:val="5"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;

test('automatic numbers of a DOCX stand before the points, also those a style gives', () => {
  const document = `<w:document><w:body>${point(0, 'Предмет')}${point(1, 'Товар')}${point(2, 'корм')}${point(2, 'зерно')}${point(3, 'мешок')}${point(1, 'Цена')}<w:p><w:pPr><w:pStyle w:val="H"/></w:pPr><w:t>Срок</w:t></w:p><w:p><w:t>Подписи</w:t></w:p></w:body></w:document>`;
  const styles = '<w:styles><w:style w:type="paragraph" w:styleId="H"><w:pPr><w:numPr><w:numId w:val="5"/></w:numPr></w:pPr></w:style></w:styles>';
  assert.equal(fileText(zip({ 'word/document.xml': document, 'word/numbering.xml': NUMBERING, 'word/styles.xml': styles })), '1. Предмет\n1.1. Товар\nа) корм\nб) зерно\nмешок\n1.2. Цена\n2. Срок\nПодписи');
});

test('footnotes of a DOCX follow the text, what the authors struck out does not', () => {
  const document = '<w:document><w:body><w:p><w:r><w:t>Плата</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r><w:del w:id="1"><w:r><w:delText>вчера</w:delText></w:r></w:del></w:p></w:body></w:document>';
  const footnotes = '<w:footnotes><w:footnote w:type="separator" w:id="0"><w:p/></w:footnote><w:footnote w:id="2"><w:p><w:r><w:t>В рублях.</w:t></w:r></w:p></w:footnote></w:footnotes>';
  assert.equal(fileText(zip({ 'word/document.xml': document, 'word/footnotes.xml': footnotes })), 'Плата^2\n[footnote 2: В рублях.]');
});

test('sheets of an XLSX go by their names in the order of the book, hidden ones are marked', () => {
  const sheet = (text: string): string => `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${text}</t></is></c></row></sheetData></worksheet>`;
  const text = fileText(
    zip({
      'xl/workbook.xml': '<workbook><sheets><sheet name="Расчёт" sheetId="4" r:id="rId2"/><sheet name="Справка" sheetId="1" state="hidden" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': sheet('коды'),
      'xl/worksheets/sheet2.xml': sheet('итог'),
    }),
  )!;
  assert.deepEqual(text.split('\n').filter(Boolean), ['# Расчёт', 'итог', '# Справка (скрытый лист)', 'коды']);
});

test('footnotes of an RTF stand apart from the sentence, their number once', () => {
  const rtf = (body: string): string => fileText(Buffer.from(`{\\rtf1\\ansi ${body}}`, 'latin1'))!;
  assert.equal(rtf('Law 35)1{\\footnote 1 Gazette, 2012.} says so.\\par Next').replace(/\s*\n\s*/g, '\n'), 'Law 35)^1 says so.\nNext\n[footnote 1: Gazette, 2012.]');
  assert.match(rtf('draft{\\footnote {\\super \\chftn} Below: draft.}: text'), /draft\^1: text\s+\[footnote 1: Below: draft\.\]/);
});
