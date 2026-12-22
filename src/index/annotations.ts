/**
 * What the program shows with a document besides its text: the editors' notes and the table of contents.
 *
 * Notes - DT4 field 131, CP866 lines each ended by 0, and field 141, one 12-byte record per line:
 *   u16 kind | u32 position | u32 label | u16 0
 * `position` = the paragraph of the stored text (DT2) the line stands before. The program numbers paragraphs with
 * these lines merged in.
 *
 * Contents - DT3 field 50, CP866 headings each ended by 0, and field 152, one 10-byte record per heading:
 *   u32 line | u8 level, 1 = the largest | u8 has children | u32 offset of the heading in field 50
 * `line` counts the merged text (notes included).
 * Checked on 40 documents of every bank: 26,077 headings and 6,169 note lines, all inside the text.
 */
import type { Bank } from '../base/bank.js';
import { blockField } from './links.js';

const F_NOTES = 131;
const F_NOTE_PLACES = 141;
const F_HEADINGS = 50;
const F_HEADING_PLACES = 152;
const NOTE_RECORD = 12;
const HEADING_RECORD = 10;
/** A longer note (the list of all amending acts of a code) is cut. */
const NOTE_CHARS = 700;

/** Buttons of the program's window, useless without it. */
const BUTTON = /^\((?:см\.\s+текст в (?:предыдущей|первоначальной) редакции|см\. Обзор изменений данного документа)\)$/i;

const cp866 = new TextDecoder('ibm866');

function lines(value: Buffer): string[] {
  return cp866.decode(value).split('\0');
}

function notePositions(bank: Bank, id: number): { places: Buffer; texts: Buffer } | undefined {
  if (!bank.hasFile('DT4')) return undefined;
  const places = blockField(bank, 'DT4', id, F_NOTE_PLACES);
  const texts = blockField(bank, 'DT4', id, F_NOTES);
  return places && texts && places.length % NOTE_RECORD === 0 ? { places, texts } : undefined;
}

/** Notes of the document by index in Bank.paragraphs(): the note stands before that paragraph. */
export function notesOf(bank: Bank, id: number): Map<number, string> {
  const out = new Map<number, string>();
  const found = notePositions(bank, id);
  if (!found) return out;
  const texts = lines(found.texts);
  const skipped = bank.leadingSkipped(id);
  const groups = new Map<number, string[]>();
  for (let k = 0; k * NOTE_RECORD < found.places.length; k++) {
    // Lines inside a drawn table carry its frame.
    const text = (texts[k] ?? '').replace(/[\u2500-\u257f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text || BUTTON.test(text)) continue;
    const at = Math.max(0, found.places.readUInt32LE(k * NOTE_RECORD + 2) - skipped);
    const group = groups.get(at);
    if (group) group.push(text);
    else groups.set(at, [text]);
  }
  for (const [at, group] of groups) {
    const text = group.join(' ');
    out.set(at, text.length > NOTE_CHARS ? `${text.slice(0, NOTE_CHARS)} …` : text);
  }
  return out;
}

export interface ContentsEntry {
  /** Index in Bank.paragraphs(). */
  paragraph: number;
  /** 0 = the largest. */
  level: number;
  text: string;
}

/** The program's own table of contents, or an empty list when the document has none. */
export function contentsOf(bank: Bank, id: number): ContentsEntry[] {
  if (!bank.hasFile('DT3')) return [];
  const places = blockField(bank, 'DT3', id, F_HEADING_PLACES);
  const texts = blockField(bank, 'DT3', id, F_HEADINGS);
  if (!places || !texts || places.length % HEADING_RECORD) return [];
  // Merged line number of every note, ascending: position + the notes before it.
  const notes = notePositions(bank, id)?.places;
  const noteLines: number[] = [];
  if (notes) for (let k = 0; k * NOTE_RECORD < notes.length; k++) noteLines.push(notes.readUInt32LE(k * NOTE_RECORD + 2) + k);
  const skipped = bank.leadingSkipped(id);
  const total = bank.paragraphs(id).length;
  const out: ContentsEntry[] = [];
  let before = 0;
  let last = -1;
  for (let p = 0; p < places.length; p += HEADING_RECORD) {
    const line = places.readUInt32LE(p);
    if (line < last) before = 0;
    last = line;
    while (before < noteLines.length && noteLines[before] < line) before++;
    const offset = places.readUInt32LE(p + 6);
    const end = texts.indexOf(0, offset);
    const text = cp866.decode(texts.subarray(offset, end < 0 ? texts.length : end)).replace(/\s+/g, ' ').trim();
    const paragraph = Math.max(0, line - before - skipped);
    if (text && paragraph < total) out.push({ paragraph, level: Math.max(0, places[p + 4] - 1), text });
  }
  return out;
}
