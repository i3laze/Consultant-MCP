/**
 * Developer tool for index files. Not part of the server.
 *   node dist/explore-nx.js sections <file>
 *   node dist/explore-nx.js tree <file> <offset> [bytes] [depth]
 *   node dist/explore-nx.js hex <file> <offset> [bytes]
 *   node dist/explore-nx.js pages <file> <offset> [count]
 */
import { DataFile } from './format/file.js';
import { records } from './format/records.js';
import { readSections } from './index/sections.js';

const [cmd, path, a, b, c] = process.argv.slice(2);
const file = new DataFile(path);

function tree(buf: Buffer, from: number, to: number, depth: number, max: number, base: number): void {
  for (const r of records(buf, from, to)) {
    console.log(`${'  '.repeat(depth)}@${base + r.start} 0x${r.tag.toString(16)} len=${r.end - r.start} fl=${buf.readUInt16LE(r.start + 6)} ${r.body.subarray(0, 40).toString('hex')}`);
    if (depth < max && r.tag & 0x8000) tree(buf, r.start + 8, r.end, depth + 1, max, base);
  }
}

if (cmd === 'sections') {
  console.log(`size=${file.size}`);
  for (const s of readSections(file)) console.log(JSON.stringify(s));
} else if (cmd === 'tree') {
  const at = Number(a);
  const buf = file.readUpTo(at, Number(b ?? 4096));
  tree(buf, 0, buf.length, 0, Number(c ?? 3), at);
} else if (cmd === 'hex') {
  const at = Number(a);
  const buf = file.readUpTo(at, Number(b ?? 256));
  for (let i = 0; i < buf.length; i += 32) {
    const row = buf.subarray(i, i + 32);
    console.log(`${String(at + i).padStart(11)} ${row.toString('hex').replace(/(.{8})/g, '$1 ')} ${[...row].map((x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : '.')).join('')}`);
  }
} else if (cmd === 'pages') {
  let at = Number(a);
  for (let i = 0; i < Number(b ?? 20); i++) {
    const h = file.read(at, 72);
    const len = h.readUInt32LE(2);
    console.log(`@${at} tag=0x${h.readUInt16LE(0).toString(16)} len=${len} ${h.subarray(6, 72).toString('hex').replace(/(.{4})/g, '$1 ')}`);
    at += len;
  }
}
