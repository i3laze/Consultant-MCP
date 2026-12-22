import { DataFile } from '../format/file.js';
import { find, findAll, records } from '../format/records.js';

/** How much of an index file's head is read to find the field table. */
const HEAD_BYTES = 262144;

export const PAGE = 0x8140;

export interface Section {
  /** Field id this section indexes (e.g. 134 = words of the document text). */
  field: number;
  /** Offset of the 0x149 descriptor record in the file tail; 0 when the field has no data. */
  pointer: number;
  /** Offset of the first page. */
  start: number;
  /** Offset one past the last page. */
  end: number;
}

/**
 * Field sections of an NX/RX index file.
 *
 * The head holds record 0x8069 with one 0x8070 descriptor per field (field id
 * in child 0x71) and record 0x143 with one uint32 pointer per descriptor.
 * Each non-zero pointer leads to a 0x149 record whose payload starts with the
 * 64-bit offset of the section's first 0x8140 page. Sections are laid out in
 * order, and the last one ends where the descriptor records begin.
 */
export function readSections(file: DataFile): Section[] {
  const head = file.readUpTo(0, HEAD_BYTES);
  // Files up to 4 GB keep uint32 pointers in 0x143; bigger ones (court banks' NX2: 4-15 GB) uint64 pointers in 0x20a.
  const narrow = find(head, 0x143);
  const pointers = narrow ?? find(head, 0x20a);
  const width = narrow ? 4 : 8;
  const table = find(head, 0x8069);
  if (!pointers || !table) throw new Error(`${file.path}: not an index file`);
  const fields = findAll(table.body, 0x8070).map((d) => {
    const id = find(d.body, 0x71);
    if (!id) throw new Error(`${file.path}: field descriptor without id`);
    return id.body.readUInt16LE(0);
  });
  if (fields.length * width !== pointers.body.length) throw new Error(`${file.path}: field table mismatch`);

  const out: Section[] = [];
  for (const [i, field] of fields.entries()) {
    const pointer = width === 4 ? pointers.body.readUInt32LE(i * 4) : Number(pointers.body.readBigUInt64LE(i * 8));
    if (!pointer) continue;
    const desc = file.read(pointer, 16);
    if (desc.readUInt16LE(0) !== 0x149) throw new Error(`${file.path}: bad descriptor for field ${field}`);
    out.push({ field, pointer, start: Number(desc.readBigUInt64LE(8)), end: 0 });
  }
  const firstDescriptor = Math.min(...out.map((s) => s.pointer));
  for (const [i, s] of out.entries()) s.end = out[i + 1]?.start ?? firstDescriptor;
  return out;
}

export { records };
