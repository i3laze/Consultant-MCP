/**
 * Developer tool for looking at raw structures. Not part of the server.
 *   node dist/explore.js card  <BASE> <BANK> <id>
 *   node dist/explore.js text  <BASE> <BANK> <id> [maxBytes]
 *   node dist/explore.js tree  <BASE> <BANK> <part> <id>
 *   node dist/explore.js head  <file> [bytes]
 */
import * as path from 'node:path';
import { DataFile } from './format/file.js';
import { Directory } from './format/directory.js';
import { parseCardFields, textStreams } from './format/document.js';
import { records } from './format/records.js';
import { dateField } from './format/dates.js';

const cp866 = new TextDecoder('ibm866');
const [cmd, a, b, c, d] = process.argv.slice(2);

function block(base: string, bank: string, part: number, id: number): Buffer {
  const f = new DataFile(path.join(base, bank, `${bank}.DT${part}`));
  const loc = Directory.load(f).locate(id);
  if (!loc) throw new Error('no such id');
  return f.read(loc.offset, loc.size);
}

function tree(buf: Buffer, from: number, to: number, depth: number): void {
  for (const r of records(buf, from, to)) {
    const flags = buf.readUInt16LE(r.start + 6);
    console.log(`${'  '.repeat(depth)}0x${r.tag.toString(16)} (${r.tag}) len=${r.end - r.start} flags=${flags} ${r.body.subarray(0, 24).toString('hex')}`);
    if (depth < 4 && (r.tag & 0x8000 || r.tag === 241)) tree(buf, r.start + 8, r.end, depth + 1);
  }
}

if (cmd === 'card') {
  for (const [id, v] of [...parseCardFields(block(a, b, 1, Number(c)))].sort((x, y) => x[0] - y[0])) {
    const text = cp866.decode(v).replace(/[\x00-\x1f]/g, '|');
    console.log(`${String(id).padStart(3)} len=${String(v.length).padStart(5)} hex=${v.subarray(0, 16).toString('hex')} date=${dateField(v)} ${text.slice(0, 300)}`);
  }
} else if (cmd === 'text') {
  const max = Number(d ?? 3000);
  const streams = textStreams(block(a, b, 2, Number(c)));
  console.log(`streams=${streams.length} sizes=${streams.map((s) => s.length).join(',')}`);
  for (const s of streams) {
    const t = cp866.decode(s.subarray(0, max)).replace(/[\x00-\x1f]/g, (ch) => `<${ch.charCodeAt(0).toString(16)}>`);
    console.log('-----');
    console.log(t);
  }
} else if (cmd === 'tree') {
  const buf = block(a, b, Number(c), Number(d));
  tree(buf, 0, buf.length, 0);
} else if (cmd === 'head') {
  const f = new DataFile(a);
  const buf = f.readUpTo(0, Number(b ?? 4096));
  tree(buf, 0, buf.length, 0);
} else {
  console.error('unknown command');
  process.exit(1);
}
