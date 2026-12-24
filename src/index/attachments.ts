/**
 * Files attached to a document (forms, tables, scans): DT5. A document without any has an empty block.
 * Field 93 = one record 0x17d per file, holding 0x17e (name, 0) and the content: 0x17f as is or
 * 0x180 deflated. An empty 0x17d stands for a file that is not in the database. (Field 142 = a 2-byte type per file.)
 */
import * as zlib from 'node:zlib';
import type { Bank } from '../base/bank.js';
import { records } from '../format/records.js';
import { blockField } from './links.js';

const F_FILES = 93;
const FILE = 0x17d;
const NAME = 0x17e;
const STORED = 0x17f;
const DEFLATED = 0x180;
const MAX_FILE = 256 * 1024 * 1024;

export interface Attachment {
  /** 1-based number in the document. */
  number: number;
  name: string;
  /** Content of the file; inflated on each call. */
  data(): Buffer;
}

/** Of a file cut short in the database what there is of it. */
function inflated(body: Buffer): Buffer {
  try {
    return zlib.inflateSync(body, { maxOutputLength: MAX_FILE });
  } catch {
    try {
      return zlib.inflateSync(body, { maxOutputLength: MAX_FILE, finishFlush: zlib.constants.Z_SYNC_FLUSH });
    } catch {
      return Buffer.alloc(0);
    }
  }
}

const cp866 = new TextDecoder('ibm866');
const cp1251 = new TextDecoder('windows-1251');

/** Names are typed by hand, some in the Windows code page: that reads as box drawing in the DOS one. */
export function attachmentName(raw: Buffer): string {
  const dos = cp866.decode(raw);
  const name = /[\u2500-\u259f]/.test(dos) ? cp1251.decode(raw) : dos;
  return name.replace(/[\x00-\x1f\\/:*?"<>|]/g, '_').trim();
}

export function attachmentsOf(bank: Bank, id: number): Attachment[] {
  if (!bank.hasFile('DT5')) return [];
  const files = blockField(bank, 'DT5', id, F_FILES);
  const out: Attachment[] = [];
  if (!files) return out;
  for (const r of records(files)) {
    if (r.tag !== FILE) continue;
    const parts = [...records(r.body)];
    const name = parts.find((x) => x.tag === NAME)?.body;
    const content = parts.find((x) => x.tag === STORED || x.tag === DEFLATED);
    if (!name || !content) continue;
    const number = out.length + 1;
    const given = attachmentName(name.subarray(0, name.includes(0) ? name.indexOf(0) : name.length));
    out.push({
      number,
      name: given.startsWith('.') || !given ? `file${number}${given}` : given,
      data: () => (content.tag === STORED ? content.body : inflated(content.body)),
    });
  }
  return out;
}
