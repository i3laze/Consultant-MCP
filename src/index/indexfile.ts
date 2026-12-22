import { DataFile } from '../format/file.js';
import { HEADER, find, findAll } from '../format/records.js';
import { pageEntries, previousLength } from './pagedirectory.js';

/**
 * Field sections of an NX index file and the posting-list encoding of their
 * 0x8140 pages. Deliberately small: only what is shared between indexes.
 *
 * File header (top-level records, in order):
 *   0x8142  file description; child 0x812e holds the owning bank's number (0x131)
 *   0x8069  one 0x8070 descriptor per field (0x71 = field id, 0x7d = key length)
 *   0x143   one uint32 pointer per descriptor to that field's metadata (0 = no data);
 *   0x20a   the same as uint64, in a file over 4 GB
 *   0xf9    padding, then the pages
 *
 * Field metadata at the pointer:
 *   0x149   uint64 offset of the field's first inverted page
 *   0x14c   optional forward (document -> value) store, not handled here
 *   0x813c  inverted index: 0x805a { 0x5b page count, 0x5c entry size, 0x60 page table,
 *           or 0x61 the same table packed (see pagedirectory.ts) }
 *
 * Page table entry: uint16 key count, the lowest key of the page when the key is
 * a 2- or 4-byte number (entry size 7 or 9; absent for entry size 5), then the
 * size of the PREVIOUS page (uint16, and a byte: two bits of flags, then the high part). Page offsets are therefore prefix sums from
 * the section start.
 *
 * Inside a page (record 0x8140 > 0x141) keys are stored in DESCENDING order,
 * while pages follow each other in ascending order.
 */

export interface IndexPage {
  offset: number;
  keys: number;
  /** Lowest key on the page for numeric keys; null when the table does not carry keys. */
  lowKey: number | null;
}

export interface IndexSection {
  field: number;
  /** Fixed key length in bytes from the field descriptor (0 for variable-length text keys). */
  keyLength: number;
  pages: IndexPage[];
}

interface Loaded {
  stamp: string;
  bankNumber: number | null;
  fields: { id: number; keyLength: number; pointer: number }[];
  sections: Map<number, IndexSection | null>;
}

const PAGE = 0x8140;
const MAX_HEADER_RECORD = 16 * 1024 * 1024;
const MAX_PAGE = 64 * 1024 * 1024;

export class IndexFile {
  readonly file: DataFile;
  private loaded: Loaded | undefined;

  constructor(path: string) {
    this.file = new DataFile(path);
  }

  exists(): boolean {
    return this.file.exists();
  }

  /** Changes whenever the file is replaced by a database update; use it to key caches. */
  stamp(): string {
    return this.state().stamp;
  }

  private state(): Loaded {
    const stamp = this.file.stamp();
    if (this.loaded?.stamp === stamp) return this.loaded;
    this.file.close();
    let bankNumber: number | null = null;
    let descriptors: Buffer | undefined;
    let pointers: Buffer | undefined;
    let width = 4;
    const size = this.file.size;
    for (let p = 0; p + HEADER <= size && !(descriptors && pointers); ) {
      const head = this.file.read(p, HEADER);
      const tag = head.readUInt16LE(0);
      const len = head.readUInt32LE(2);
      if (len < HEADER || tag === PAGE) break;
      if (tag === 0x8142 || tag === 0x8069 || tag === 0x143 || tag === 0x20a) {
        if (len > MAX_HEADER_RECORD) throw new Error(`${this.file.path}: header record is too large`);
        const body = this.file.read(p + HEADER, len - HEADER);
        if (tag === 0x8142) {
          const own = find(body, 0x812e);
          const number = own && find(own.body, 0x131);
          if (number && number.body.length >= 2) bankNumber = number.body.readUInt16LE(0);
        } else if (tag === 0x8069) descriptors = body;
        else {
          // uint32 pointers (0x143), or uint64 ones (0x20a) in a file over 4 GB
          pointers = body;
          width = tag === 0x20a ? 8 : 4;
        }
      }
      p += len;
    }
    if (!descriptors || !pointers) throw new Error(`${this.file.path}: not an index file (no field table)`);
    const list = findAll(descriptors, 0x8070);
    if (pointers.length !== list.length * width) throw new Error(`${this.file.path}: field table and pointers disagree`);
    const fields = list.map((d, i) => ({
      id: find(d.body, 0x71)?.body.readUInt16LE(0) ?? -1,
      keyLength: find(d.body, 0x7d)?.body[0] ?? 0,
      pointer: width === 4 ? pointers.readUInt32LE(i * 4) : Number(pointers.readBigUInt64LE(i * 8)),
    }));
    this.loaded = { stamp, bankNumber, fields, sections: new Map() };
    return this.loaded;
  }

  /** Number of the bank this file belongs to, as used in cross-bank link keys. */
  bankNumber(): number | null {
    return this.state().bankNumber;
  }

  fields(): number[] {
    return this.state().fields.map((f) => f.id);
  }

  /** The inverted index of one field, or undefined when the file has none in the layout described above. */
  section(field: number): IndexSection | undefined {
    const st = this.state();
    let section = st.sections.get(field);
    if (section === undefined) {
      section = this.loadSection(st, field);
      st.sections.set(field, section);
    }
    return section ?? undefined;
  }

  private loadSection(st: Loaded, field: number): IndexSection | null {
    const info = st.fields.find((f) => f.id === field);
    if (!info || !info.pointer) return null;
    const anchor = this.file.read(info.pointer, 16);
    if (anchor.readUInt16LE(0) !== 0x149) return null;
    const start = Number(anchor.readBigUInt64LE(HEADER));
    const size = this.file.size;
    // Metadata records follow the anchor; the next field's anchor (another 0x149) ends them.
    for (let p = info.pointer + 16, guard = 0; p + HEADER <= size && guard < 16; guard++) {
      const head = this.file.read(p, HEADER);
      const tag = head.readUInt16LE(0);
      const len = head.readUInt32LE(2);
      if (tag === 0x149 || len < HEADER || len > MAX_HEADER_RECORD || p + len > size) break;
      if (tag === 0x813c) {
        const read = pageEntries(this.file.read(p + HEADER, len - HEADER));
        if (!read || ![5, 7, 9].includes(read.width)) throw new Error(`${this.file.path}: page table of field ${field} has an unknown layout`);
        const { count, width: entry, entries: table } = read;
        const pages: IndexPage[] = [];
        let offset = start;
        for (let k = 0; k < count; k++) {
          const at = k * entry;
          offset += previousLength(table, at + entry);
          pages.push({
            offset,
            keys: table.readUInt16LE(at),
            lowKey: entry === 5 ? null : table.readUIntLE(at + 2, entry - 5),
          });
        }
        return { field, keyLength: info.keyLength, pages };
      }
      p += len;
    }
    return null;
  }

  /** Payload of record 0x141 of one page: the sequence of (posting list, key) entries. */
  pageBody(section: IndexSection, index: number): Buffer {
    const page = section.pages[index];
    if (!page) throw new Error(`${this.file.path}: no page ${index} in field ${section.field}`);
    const head = this.file.read(page.offset, HEADER);
    const len = head.readUInt32LE(2);
    if (head.readUInt16LE(0) !== PAGE || len < HEADER || len > MAX_PAGE) {
      throw new Error(`${this.file.path}: index page ${index} of field ${section.field} is damaged`);
    }
    const body = find(this.file.read(page.offset + HEADER, len - HEADER), 0x141);
    if (!body) throw new Error(`${this.file.path}: index page ${index} of field ${section.field} has no entries`);
    return body.body;
  }

  close(): void {
    this.file.close();
    this.loaded = undefined;
  }
}

/**
 * Decode one posting list (ascending document ids) starting at `pos`.
 *
 * uint16 header: low 15 bits = number of ids, top bit set = one-byte deltas,
 * clear = two-byte deltas. A zero delta is an escape followed by a byte h:
 *   h = 2..55      a run of h consecutive ids (delta 1 each)
 *   h = 1          add 201 to the high part and read another h
 *   h = 0, 56..255 high part = 1 for h = 0, otherwise 257 - h; the low part follows
 *                  in the list's delta width
 * Returns the ids and the offset of the byte after the list (where the key starts).
 */
export function readPostings(buf: Buffer, pos: number): { ids: number[]; next: number } {
  const head = buf.readUInt16LE(pos);
  const count = head & 0x7fff;
  const narrow = head >> 15 === 1;
  let i = pos + 2;
  let id = 0;
  const ids: number[] = [];
  while (ids.length < count) {
    let delta: number;
    if (narrow) delta = buf[i++];
    else {
      delta = buf.readUInt16LE(i);
      i += 2;
    }
    if (delta === 0) {
      let h = buf[i++];
      let high = 0;
      while (h === 1) {
        high += 201;
        h = buf[i++];
      }
      if (h === undefined) throw new RangeError('posting list runs past the page');
      if (h >= 2 && h <= 55) {
        if (ids.length + h > count) throw new RangeError('posting run exceeds the list');
        for (let k = 0; k < h; k++) ids.push(++id);
        continue;
      }
      high += h === 0 ? 1 : 257 - h;
      if (narrow) delta = high * 256 + buf[i++];
      else {
        delta = high * 65536 + buf.readUInt16LE(i);
        i += 2;
      }
    }
    id += delta;
    ids.push(id);
  }
  if (i > buf.length) throw new RangeError('posting list runs past the page');
  return { ids, next: i };
}

