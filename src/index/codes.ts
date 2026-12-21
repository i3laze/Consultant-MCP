import { DataFile } from '../format/file.js';
import { HEADER } from '../format/records.js';
import { PAGE, readSections } from './sections.js';
import { readList } from './pages.js';

/**
 * Sections of the requisites index (NX1) whose keys are 2-byte numbers:
 * codes (edition status, visibility) and packed dates.
 *
 * Page body: one small record, then the data record 0x141 holding entries
 * of the form [delta-coded id list][uint16 key].
 */
export function readCodeSection(file: DataFile, field: number): Map<number, number[]> {
  const section = readSections(file).find((s) => s.field === field);
  const out = new Map<number, number[]>();
  if (!section) return out;
  const buf = file.read(section.start, section.end - section.start);
  let p = 0;
  while (p < buf.length) {
    const len = buf.readUInt32LE(p + 2);
    const end = p + len;
    if (buf.readUInt16LE(p) !== PAGE || len < 26 || end > buf.length || buf.readUInt16LE(p + 18) !== 0x141) {
      throw new Error(`${file.path}: field ${field} is not a code section`);
    }
    let i = p + 18 + HEADER;
    while (i < end) {
      const ids: number[] = [];
      i = readList(buf, i, ids);
      const code = buf.readUInt16LE(i);
      i += 2;
      const known = out.get(code);
      if (known) for (const id of ids) known.push(id);
      else out.set(code, ids);
    }
    if (i !== end) throw new Error(`${file.path}: field ${field} page overruns`);
    p = end;
  }
  return out;
}
