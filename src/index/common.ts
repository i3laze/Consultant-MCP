import * as fs from 'node:fs';
import * as path from 'node:path';
import { DataFile } from '../format/file.js';
import { find, findAll } from '../format/records.js';
import { IndexFile } from './indexfile.js';
import { StringSection } from './strindex.js';
import { caseVariants } from './strings.js';

/** Names the page tables of the merged dictionary's sections in the cache. */
const TABLE_TAG = 0x20000;
const HEAD_BYTES = 4 * 1024 * 1024;

/**
 * The merged dictionary of a database (BASE\COMMON\CONS.NX0), which the program rebuilds after every update
 * («Построение объединённых словарей»). It has the layout of a bank's index, with named fields (COMMON_NUMBER,
 * COMMON_TEXT, COMMON_DOCNAME, ...), and every value lists the numbers of the banks that hold it - the same number
 * each bank carries in the head of its own index files. So it tells which banks can hold a document number or a
 * word without opening them.
 */
export class CommonDictionary {
  private readonly file: DataFile;
  private sections: Map<string, StringSection> | undefined;
  private sectionsStamp = '';

  constructor(readonly baseDir: string) {
    this.file = new DataFile(path.join(baseDir, 'COMMON', 'CONS.NX0'));
  }

  exists(): boolean {
    return fs.existsSync(this.file.path);
  }

  /** When the dictionary was last written (ms); a bank whose index is newer is not covered by it. */
  writtenAt(): number {
    return fs.statSync(this.file.path).mtimeMs;
  }

  private section(name: string): StringSection | undefined {
    const stamp = this.file.stamp();
    if (!this.sections || this.sectionsStamp !== stamp) {
      this.sections = readNamedSections(this.file);
      this.sectionsStamp = stamp;
    }
    return this.sections.get(name);
  }

  /** Banks holding a document with this number (case-insensitive), or undefined when the field is missing. */
  banksWithNumber(value: string): Set<number> | undefined {
    const keys = caseVariants(value.toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ').trim());
    const section = this.section('COMMON_NUMBER');
    if (!section || !keys) return undefined;
    const banks = new Set<number>();
    for (const key of keys) for (const e of section.range(key, key)) for (const b of e.ids) banks.add(b);
    return banks;
  }

  /**
   * Banks whose text (or, with `title`, document titles) hold a word key in [low, high]: one word with low = high,
   * all words of a prefix with high = prefix + 0xff... Undefined when the field is missing.
   */
  banksWithWords(low: Buffer, high: Buffer, title = false): Set<number> | undefined {
    const section = this.section(title ? 'COMMON_DOCNAME' : 'COMMON_TEXT');
    if (!section) return undefined;
    const banks = new Set<number>();
    for (const e of section.range(low, high)) for (const b of e.ids) banks.add(b);
    return banks;
  }
}

/** Sections of the merged dictionary by field name (record 0x76 of each field descriptor: the name, 0). */
function readNamedSections(file: DataFile): Map<string, StringSection> {
  const head = file.readUpTo(0, HEAD_BYTES);
  const narrow = find(head, 0x143);
  const pointers = narrow ?? find(head, 0x20a);
  const width = narrow ? 4 : 8;
  const table = find(head, 0x8069);
  if (!pointers || !table) throw new Error(`${file.path}: not an index file`);
  const descriptors = findAll(table.body, 0x8070);
  const fields: { name: string; pointer: number; start: number; index: number }[] = [];
  descriptors.forEach((d, i) => {
    const named = find(d.body, 0x76);
    const pointer = width === 4 ? pointers.body.readUInt32LE(i * 4) : Number(pointers.body.readBigUInt64LE(i * 8));
    if (!named || !pointer) return;
    const name = named.body.toString('latin1').replace(/\0[\s\S]*$/, '');
    const desc = file.read(pointer, 16);
    if (desc.readUInt16LE(0) !== 0x149) return;
    fields.push({ name, pointer, start: Number(desc.readBigUInt64LE(8)), index: i });
  });
  const firstDescriptor = Math.min(...fields.map((f) => f.pointer));
  const ordered = [...fields].sort((a, b) => a.start - b.start);
  const out = new Map<string, StringSection>();
  ordered.forEach((f, k) => {
    const end = ordered[k + 1]?.start ?? firstDescriptor;
    out.set(f.name, new StringSection(file, f.start, end, TABLE_TAG + f.index));
  });
  return out;
}

const numbers = new Map<string, { stamp: string; number: number | null }>();

/** A bank's own number, as the merged dictionary lists it (from the head of the bank's NX1). */
export function bankNumberOf(nx1Path: string): number | null {
  const stamp = new DataFile(nx1Path).stamp();
  const known = numbers.get(nx1Path);
  if (known?.stamp === stamp) return known.number;
  let number: number | null = null;
  try {
    number = new IndexFile(nx1Path).bankNumber();
  } catch {
    number = null;
  }
  numbers.set(nx1Path, { stamp, number });
  return number;
}
