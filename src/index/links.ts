import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import type { Bank } from '../base/bank.js';
import type { Base } from '../base/base.js';
import { DataFile } from '../format/file.js';
import { Directory } from '../format/directory.js';
import { DOC_BLOCK } from '../format/document.js';
import { HEADER, find, findAll, records } from '../format/records.js';
import { IndexFile, readPostings, type IndexSection } from './indexfile.js';

/**
 * Links between documents.
 *
 * Outgoing links of a document are stored with it in the DT4 file, field 154,
 * as 29-byte records (little endian):
 *    0  uint8   where the link sits: 18 = document text, 131 = the list of amending
 *               acts kept beside the text (DT4 field 131), 3 / 43 = card fields
 *    1  uint32  label of the source paragraph (line number for card fields)
 *    5  uint16  start of the link text inside that paragraph, in characters
 *    7  uint16  length of the link text
 *    9  uint16  link kind (see LINK_KINDS), 11 uint8 flags
 *   12  uint16  target bank: 0 = this bank, otherwise bank number + 1
 *   14  uint32  target document id; 0 = a place in this same document
 *   18  uint8   field of the target document (134)
 *   19  uint32  label of the target paragraph, 0xFFFFFFFF = the whole document
 * In blocks with 2-byte field ids (much of court practice) both field numbers
 * take two bytes as well: what follows the first moves by one, the target label by two (21).
 * The record is 29 bytes all the same.
 *
 * Incoming links are the NX4 file of every bank, field 138: a key index
 *   bank number (uint16) | target id (uint32) | target label (uint32) | kind (uint16) | flags (uint8)
 * all big endian, each key followed by the ids of the documents of that bank
 * which contain such a link. Only links made in the document TEXT (source field
 * 18) with flag bit 2 clear are indexed; bit 2 is set on the links of superseded
 * editions, so old editions of a citing act are not listed as separate sources.
 * For every (target, kind) there is also a key with
 * label 0xFFFFFFFF that collects the documents linking to any place of the target.
 *
 * Labels are stable paragraph identifiers, not positions. The DT3 file, field
 * 140, lists the label of every paragraph of a document's text in order
 * (6 bytes each: uint32 label, uint16 zero): 100000 + n for the act's own
 * paragraphs, 1000000000 + n for empty lines and editorial insertions.
 */

const cp866 = new TextDecoder('ibm866');

const F_LINKS = 154;
const F_LABELS = 140;
const LINK_RECORD = 29;
const LINK_FIELD = 138;
const KEY_LENGTH = 13;
export const WHOLE_DOCUMENT = 0xffffffff;

/**
 * Kinds of links, read from the linking document. The names are those of the database (dictionaries of <BANK>.KUB,
 * type 3); the comments give its three-letter codes. Technical kinds are left out. 19827 is a technical one there: such
 * links stand in the notes "(в ред. ...)" and lead to the amending act.
 */
export const LINK_KINDS: Record<number, string> = {
  16876: 'mentions', // НУЛ
  16608: 'mentions', // НЛП
  16610: 'mentions', // НЛС
  21376: 'mentions', // СПЧ, in court decisions
  16594: 'mentions a future edition of', // НЛБ
  10881: 'additional information in', // ИНА
  10882: 'additional information in', // ИНБ
  10883: 'additional information in', // ИНВ
  10896: 'additional information in', // ИНП
  10898: 'additional information in', // ИНС
  17416: 'additional information in', // ОБЗ
  19867: 'recommended information in', // РЕК
  21493: 'court decision', // СУД
  19694: 'explains', // РАЗ
  10677: 'amends', // ИЗА
  10678: 'amends', // ИЗБ, a later edition not yet in force
  10679: 'amends', // ИЗВ
  3779: 'amends', // ВИД
  3782: 'amends', // ВИЗ, not yet in the text
  19025: 'repeals', // ПОТ
  5857: 'copy of', // ДБИ
  19827: 'amended by', // РДД
};

// ---------------------------------------------------------------------------
// Bank numbers and titles

export interface BankNumbers {
  /** Bank number as it appears in NX4 keys -> bank name. */
  byNumber: Map<number, string>;
  byName: Map<string, number>;
  /** Where each bank's number came from. */
  source: Map<string, 'CONS.NX0' | 'index header'>;
  /** Banks whose number in CONS.NX0 disagrees with their own index header. */
  conflicts: string[];
}

const numbersCache = new WeakMap<Base, { stamp: string; value: BankNumbers }>();

function stampOf(file: string): string {
  try {
    const st = fs.statSync(file);
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return '-';
  }
}

function readHead(file: string, bytes: number): Buffer {
  const f = new DataFile(file);
  try {
    return f.readUpTo(0, bytes);
  } finally {
    f.close();
  }
}

/** The 0x16a marker (update counter, document count, date) that a DT1 header and CONS.NX0 share. */
function cardFileMarker(bank: Bank): Buffer | undefined {
  try {
    const head = readHead(bank.file('DT1'), 16384);
    const a = find(head, 0x80d3);
    const b = a && find(a.body, 0x81b0);
    const c = b && find(b.body, 0x80d5);
    return c ? find(c.body, 0x16a)?.body : undefined;
  } catch {
    return undefined;
  }
}

/** Number stored in the bank's own index headers (0x8142 > 0x812e > 0x131). */
function ownNumber(bank: Bank): number | undefined {
  for (const ext of ['NX4', 'NX1']) {
    try {
      if (!bank.hasFile(ext)) continue;
      const head = readHead(bank.file(ext), 4096);
      const top = find(head, 0x8142);
      const own = top && find(top.body, 0x812e);
      const number = own && find(own.body, 0x131);
      if (number && number.body.length >= 2) return number.body.readUInt16LE(0);
    } catch {
      // try the next file
    }
  }
  return undefined;
}

/** (number, marker) pairs listed in BASE\COMMON\CONS.NX0. */
function commonList(baseDir: string): { number: number; marker: Buffer }[] {
  const out: { number: number; marker: Buffer }[] = [];
  try {
    const file = path.join(baseDir, 'COMMON', 'CONS.NX0');
    const first = readHead(file, HEADER);
    if (first.length < HEADER || first.readUInt16LE(0) !== 0x8142) return out;
    const head = readHead(file, Math.min(first.readUInt32LE(2), 4 * 1024 * 1024));
    const top = find(head, 0x8142);
    if (!top) return out;
    for (const entry of findAll(top.body, 0x812e)) {
      const number = find(entry.body, 0x131);
      const inner = find(entry.body, 0x8130);
      const marker = inner && find(inner.body, 0x16a);
      if (number && marker && number.body.length >= 2) out.push({ number: number.body.readUInt16LE(0), marker: marker.body });
    }
  } catch {
    // no common index: fall back to the banks' own headers
  }
  return out;
}

/**
 * Map of bank numbers used in link keys, built from the files:
 * CONS.NX0 lists (number, marker) for every bank and the marker is matched to
 * each bank's DT1 header; a bank missing there is taken from its own NX header.
 */
export function bankNumbers(base: Base): BankNumbers {
  const banks = base.installedBanks();
  // An update rewrites CONS.NX0; the bank list covers banks added or removed by hand.
  const stamp = [stampOf(path.join(base.baseDir, 'COMMON', 'CONS.NX0')), stampOf(path.join(base.baseDir, 'BASELIST.CFG')), ...banks.map((b) => b.name)].join('|');
  const cached = numbersCache.get(base);
  if (cached?.stamp === stamp) return cached.value;

  const value: BankNumbers = { byNumber: new Map(), byName: new Map(), source: new Map(), conflicts: [] };
  const common = commonList(base.baseDir);
  for (const bank of banks) {
    const marker = cardFileMarker(bank);
    const listed = marker ? common.filter((c) => c.marker.equals(marker)) : [];
    const own = ownNumber(bank);
    let number: number | undefined;
    if (listed.length === 1) {
      number = listed[0].number;
      value.source.set(bank.name, 'CONS.NX0');
      if (own !== undefined && own !== number) value.conflicts.push(bank.name);
    } else if (own !== undefined) {
      number = own;
      value.source.set(bank.name, 'index header');
    }
    if (number === undefined || value.byNumber.has(number)) continue;
    value.byNumber.set(number, bank.name);
    value.byName.set(bank.name, number);
  }
  numbersCache.set(base, { stamp, value });
  return value;
}

/** Human-readable title of a bank from its INI file (record 0x8065 > 0x67), e.g. "Беларусь: Столица и Области". */
export function bankTitle(bank: Bank): string | null {
  try {
    const head = readHead(bank.file('INI'), 8192);
    // The 0x8065 record spans the whole file; its first children are all that is needed.
    if (head.length < HEADER || head.readUInt16LE(0) !== 0x8065) return null;
    for (const r of records(head, HEADER)) {
      if (r.tag === 0x67) return cp866.decode(r.body).replace(/\0+$/, '').trim() || null;
    }
  } catch {
    // no INI file
  }
  return null;
}

// ---------------------------------------------------------------------------
// Per-document data in the DT3 / DT4 files

interface Part {
  stamp: string;
  file: DataFile;
  dir: Directory;
}

const parts = new WeakMap<Bank, Map<string, Part>>();

function part(bank: Bank, ext: string): Part | undefined {
  let mine = parts.get(bank);
  if (!mine) parts.set(bank, (mine = new Map()));
  const stamp = stampOf(bank.file(ext));
  if (stamp === '-') return undefined;
  let p = mine.get(ext);
  if (!p || p.stamp !== stamp) {
    p?.file.close();
    const file = new DataFile(bank.file(ext));
    p = { stamp, file, dir: Directory.load(file) };
    mine.set(ext, p);
  }
  return p;
}

/**
 * One field of a document block. A block holds several (layout 0x80ec, data 241)
 * pairs; a layout lists (field id, length) in tables 0x16c / 0x16d / 0x16e with
 * 1 / 2 / 3-byte lengths (0x36c.. where the field ids take 2 bytes, as in court practice) and the data is one zlib stream of the values.
 */
export function blockField(bank: Bank, ext: string, id: number, field: number): Buffer | undefined {
  return findField(bank, ext, id, field)?.value;
}

/**
 * A stream of field values: deflated, or as is when that is not longer. Its length alone does not tell which
 * (a deflated stream can happen to be as long as its fields), so inflating is tried first.
 */
function unpack(stream: Buffer, length: number): Buffer | undefined {
  if (stream[0] === 0x78) {
    try {
      return zlib.inflateSync(stream, { maxOutputLength: 256 * 1024 * 1024 });
    } catch (e) {
      if (stream.length !== length) throw e;
    }
  }
  return stream.length === length ? stream : undefined;
}

/** `wide`: the block has 2-byte field ids. */
function findField(bank: Bank, ext: string, id: number, field: number): { value: Buffer; wide: boolean } | undefined {
  const p = part(bank, ext);
  const loc = p?.dir.locate(id);
  if (!p || !loc) return undefined;
  const block = p.file.read(loc.offset, loc.size);
  if (block.readUInt16LE(0) !== DOC_BLOCK) throw new Error(`${bank.name}: ${ext} block of document ${id} is damaged`);
  const layouts: [id: number, length: number, wide: boolean][][] = [];
  const streams: Buffer[] = [];
  for (const r of records(block, HEADER)) {
    if (r.tag === 0x80ec) {
      const fields: (typeof layouts)[number] = [];
      for (const t of records(r.body)) {
        const width = (t.tag & 0xff) - 0x6b;
        const idWidth = t.tag >> 8 === 1 ? 1 : t.tag >> 8 === 3 ? 2 : 0;
        if (!idWidth || width < 1 || width > 3) continue;
        for (let i = 0; i + idWidth + width <= t.body.length; i += idWidth + width) {
          fields.push([t.body.readUIntLE(i, idWidth), t.body.readUIntLE(i + idWidth, width), idWidth === 2]);
        }
      }
      layouts.push(fields);
    } else if (r.tag === 241) streams.push(r.body);
  }
  for (let k = 0; k < layouts.length; k++) {
    if (!layouts[k].some(([f]) => f === field)) continue;
    const stream = streams[k];
    if (!stream) return undefined;
    const data = unpack(stream, layouts[k].reduce((n, [, len]) => n + len, 0));
    if (!data) return undefined;
    let at = 0;
    for (const [f, len, wide] of layouts[k]) {
      if (f === field) return { value: data.subarray(at, at + len), wide };
      at += len;
    }
  }
  return undefined;
}

/** Labels of the document's paragraphs in stored order, or null when the bank keeps none for it. */
export function paragraphLabels(bank: Bank, id: number): Uint32Array | null {
  const v = blockField(bank, 'DT3', id, F_LABELS);
  if (!v || v.length % 6) return null;
  const out = new Uint32Array(v.length / 6);
  for (let i = 0; i < out.length; i++) out[i] = v.readUInt32LE(i * 6);
  return out;
}

/** DT3 field: pairs of u32, a former label of a paragraph and the one that stands for it now. */
const F_FORMER_LABELS = 157;

/** Former labels of the paragraphs of a document with the present ones; links made earlier still name the former. */
export function formerLabels(bank: Bank, id: number): Map<number, number> {
  const out = new Map<number, number>();
  const v = blockField(bank, 'DT3', id, F_FORMER_LABELS);
  for (let i = 0; v && i + 8 <= v.length; i += 8) out.set(v.readUInt32LE(i), v.readUInt32LE(i + 4));
  return out;
}

/** Index of the labelled paragraph in Bank.paragraphs(id) (usable as `from` when reading), or null. */
export function paragraphOfLabel(bank: Bank, id: number, label: number): number | null {
  const labels = paragraphLabels(bank, id);
  let raw = labels ? labels.indexOf(label) : -1;
  if (labels && raw < 0) {
    const present = formerLabels(bank, id).get(label);
    if (present !== undefined) raw = labels.indexOf(present);
  }
  if (raw < 0) return null;
  const index = raw - bank.leadingSkipped(id);
  return index >= 0 && index < bank.paragraphs(id).length ? index : null;
}

/** Label of paragraph `index` of Bank.paragraphs(id), for looking up who links to that paragraph. */
export function labelOfParagraph(bank: Bank, id: number, index: number): number | null {
  const labels = paragraphLabels(bank, id);
  const raw = index + bank.leadingSkipped(id);
  return labels && index >= 0 && raw < labels.length ? labels[raw] : null;
}

// ---------------------------------------------------------------------------
// Outgoing links

export interface OutgoingLink {
  /** Record's source field: 18 text, 131 list of amending acts, 3 / 43 card fields. */
  sourceField: number;
  inText: boolean;
  /** Label of the source paragraph (text); a line label or number for the other source fields. */
  sourceLabel: number;
  /** Index of the source paragraph in Bank.paragraphs(); filled when requested and resolvable. */
  paragraph: number | null;
  /** Link text, when requested and resolvable. */
  anchor: string | null;
  start: number;
  length: number;
  kind: number;
  kindName: string | null;
  flags: number;
  /** True when the target's incoming index (NX4) lists this link: made in the text and flag bit 2 clear. */
  indexed: boolean;
  /** Raw DT4 bank code: 0 = same bank, otherwise bank number + 1. */
  targetCode: number;
  /** Null when the code belongs to a bank that is not installed. */
  targetBank: string | null;
  /** Equal to the source id for links inside the same document. */
  targetId: number;
  internal: boolean;
  /** Null = the document as a whole. */
  targetLabel: number | null;
}

export interface OutgoingOptions {
  /** Also return links that point inside the same document (off by default). */
  internal?: boolean;
  /** Resolve source paragraphs and link texts; reads the document's text. */
  resolve?: boolean;
}

export function outgoingLinks(base: Base, bank: Bank, id: number, opts: OutgoingOptions = {}): OutgoingLink[] {
  if (!bank.has(id)) throw new Error(`${bank.name}: document ${id} not found`);
  const table = findField(bank, 'DT4', id, F_LINKS);
  if (!table) return [];
  const v = table.value;
  if (v.length % LINK_RECORD) throw new Error(`${bank.name}: link table of document ${id} has an unknown layout`);
  const numbers = bankNumbers(base);

  let labels: Uint32Array | null = null;
  let paragraphs: string[] = [];
  let skipped = 0;
  const position = new Map<number, number>();
  if (opts.resolve) {
    labels = paragraphLabels(bank, id);
    if (labels) {
      try {
        paragraphs = bank.paragraphs(id);
        skipped = bank.leadingSkipped(id);
        labels.forEach((label, raw) => position.set(label, raw));
      } catch {
        labels = null;
      }
    }
  }

  const out: OutgoingLink[] = [];
  for (let p = 0; p + LINK_RECORD <= v.length; p += LINK_RECORD) {
    // Everything after the source field, as if that took one byte.
    const q = table.wide ? p + 1 : p;
    const kind = v.readUInt16LE(q + 9);
    const target = v.readUInt32LE(q + 14);
    const code = v.readUInt16LE(q + 12);
    // Kind 0 records are not document links (external addresses and the like).
    if (kind === 0) continue;
    const internal = target === 0 || (code === 0 && target === id);
    if (internal && !opts.internal) continue;
    const sourceField = table.wide ? v.readUInt16LE(p) : v[p];
    const inText = sourceField === 18;
    const sourceLabel = v.readUInt32LE(q + 1);
    const start = v.readUInt16LE(q + 5);
    const length = v.readUInt16LE(q + 7);
    const targetLabel = v.readUInt32LE(table.wide ? p + 21 : p + 19);
    let paragraph: number | null = null;
    let anchor: string | null = null;
    if (labels && inText) {
      const raw = position.get(sourceLabel);
      if (raw !== undefined && raw - skipped >= 0 && raw - skipped < paragraphs.length) {
        paragraph = raw - skipped;
        anchor = paragraphs[paragraph].slice(start, start + length) || null;
      }
    }
    out.push({
      sourceField,
      inText,
      sourceLabel,
      paragraph,
      anchor,
      start,
      length,
      kind,
      kindName: LINK_KINDS[kind] ?? null,
      flags: v[q + 11],
      indexed: sourceField === 18 && (v[q + 11] & 2) === 0,
      targetCode: code,
      targetBank: code === 0 ? bank.name : (numbers.byNumber.get(code - 1) ?? null),
      targetId: target === 0 ? id : target,
      internal,
      targetLabel: targetLabel === WHOLE_DOCUMENT ? null : targetLabel,
    });
  }
  return out;
}

/** Flags of a record that is no link but the place of a picture in the text. */
const PICTURE_FLAGS = 0x50;
/** Places of the pictures by paragraph: the character each stands before, and its number. */
export function picturePlaces(bank: Bank, id: number): Map<number, { at: number; picture: number }[]> {
  const out = new Map<number, { at: number; picture: number }[]>();
  const table = findField(bank, 'DT4', id, F_LINKS);
  const labels = table && paragraphLabels(bank, id);
  if (!table || !labels) return out;
  const v = table.value;
  const found: { label: number; at: number; picture: number }[] = [];
  for (let p = 0; p + LINK_RECORD <= v.length; p += LINK_RECORD) {
    const q = table.wide ? p + 1 : p;
    if (v.readUInt16LE(q + 9) !== 0 || v[q + 11] !== PICTURE_FLAGS || (table.wide ? v.readUInt16LE(p) : v[p]) !== 18) continue;
    found.push({ label: v.readUInt32LE(q + 1), at: v.readUInt16LE(q + 5), picture: v.readUInt32LE(table.wide ? p + 21 : p + 19) });
  }
  if (!found.length) return out;
  const position = new Map<number, number>();
  labels.forEach((label, raw) => position.set(label, raw));
  const skipped = bank.leadingSkipped(id);
  for (const { label, at, picture } of found) {
    const raw = position.get(label);
    if (raw === undefined || raw < skipped) continue;
    const here = out.get(raw - skipped);
    if (here) here.push({ at, picture });
    else out.set(raw - skipped, [{ at, picture }]);
  }
  for (const here of out.values()) here.sort((x, y) => x.at - y.at || x.picture - y.picture);
  return out;
}

export interface OutgoingTarget {
  bank: string | null;
  targetCode: number;
  id: number;
  /** Number of link records pointing at this document. */
  links: number;
  /** Distinct target labels (paragraphs) referenced; empty when only the document as a whole is. */
  labels: number[];
  /** Paragraph indexes of the source document that contain the links (only with resolve). */
  paragraphs: number[];
  kinds: number[];
}

/** Outgoing links grouped by target document, most referenced first. */
export function outgoingTargets(base: Base, bank: Bank, id: number, opts: OutgoingOptions = {}): OutgoingTarget[] {
  const groups = new Map<string, OutgoingTarget>();
  for (const link of outgoingLinks(base, bank, id, opts)) {
    const key = `${link.targetCode}:${link.targetId}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { bank: link.targetBank, targetCode: link.targetCode, id: link.targetId, links: 0, labels: [], paragraphs: [], kinds: [] }));
    g.links++;
    if (link.targetLabel !== null && !g.labels.includes(link.targetLabel)) g.labels.push(link.targetLabel);
    if (link.paragraph !== null && !g.paragraphs.includes(link.paragraph)) g.paragraphs.push(link.paragraph);
    if (!g.kinds.includes(link.kind)) g.kinds.push(link.kind);
  }
  return [...groups.values()].sort((a, b) => b.links - a.links || a.id - b.id);
}

// ---------------------------------------------------------------------------
// Incoming links

interface LinkIndex {
  index: IndexFile;
  stamp: string;
  /** Greatest (= first stored) key of each page, filled as pages are visited. */
  firstKeys: (Buffer | undefined)[];
  last: { page: number; body: Buffer } | undefined;
}

const linkIndexes = new WeakMap<Bank, LinkIndex>();

function linkIndex(bank: Bank): { ix: LinkIndex; section: IndexSection } | undefined {
  if (!bank.hasFile('NX4')) return undefined;
  let ix = linkIndexes.get(bank);
  if (!ix) linkIndexes.set(bank, (ix = { index: new IndexFile(bank.file('NX4')), stamp: '', firstKeys: [], last: undefined }));
  const stamp = ix.index.stamp();
  if (stamp !== ix.stamp) {
    ix.stamp = stamp;
    ix.firstKeys = [];
    ix.last = undefined;
  }
  const section = ix.index.section(LINK_FIELD);
  if (!section || section.keyLength !== KEY_LENGTH) return undefined;
  return { ix, section };
}

function pageBody(ix: LinkIndex, section: IndexSection, page: number): Buffer {
  if (ix.last?.page !== page) ix.last = { page, body: ix.index.pageBody(section, page) };
  return ix.last.body;
}

/** Entries of a link page: [id list][shared prefix length][rest of the 13-byte key]. */
function* linkEntries(body: Buffer): Generator<{ key: Buffer; ids: number[] }> {
  const key = Buffer.alloc(KEY_LENGTH);
  let i = 0;
  while (i < body.length) {
    const { ids, next } = readPostings(body, i);
    const prefix = body[next];
    const end = next + 1 + KEY_LENGTH - prefix;
    if (prefix > KEY_LENGTH || end > body.length) throw new RangeError('damaged link key');
    body.copy(key, prefix, next + 1, end);
    i = end;
    yield { key, ids };
  }
}

function firstKey(ix: LinkIndex, section: IndexSection, page: number): Buffer {
  let key = ix.firstKeys[page];
  if (!key) {
    const body = pageBody(ix, section, page);
    const { next } = readPostings(body, 0);
    // A page's first key is front-coded against an all-zero key (seen with bank number 0).
    const prefix = body[next];
    if (prefix > KEY_LENGTH || next + 1 + KEY_LENGTH - prefix > body.length) throw new RangeError('damaged link key');
    key = Buffer.alloc(KEY_LENGTH);
    body.copy(key, prefix, next + 1, next + 1 + KEY_LENGTH - prefix);
    ix.firstKeys[page] = key;
  }
  return key;
}

/**
 * Visit every key in [low, high]. Pages ascend by their first (greatest) key
 * and keys inside a page descend, so the range starts on the first page whose
 * first key is >= low and may continue on following pages. Ends early when `visit` returns true.
 */
function scanKeys(ix: LinkIndex, section: IndexSection, low: Buffer, high: Buffer, visit: (key: Buffer, ids: number[]) => boolean | void): number {
  let lo = 0;
  let hi = section.pages.length;
  let pagesRead = 0;
  const seen = new Set<number>();
  const touch = (page: number): Buffer => {
    if (!ix.firstKeys[page] && !seen.has(page)) {
      seen.add(page);
      pagesRead++;
    }
    return firstKey(ix, section, page);
  };
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (Buffer.compare(touch(mid), low) < 0) lo = mid + 1;
    else hi = mid;
  }
  for (let page = lo; page < section.pages.length; page++) {
    if (!seen.has(page)) {
      seen.add(page);
      pagesRead++;
    }
    for (const e of linkEntries(pageBody(ix, section, page))) {
      if (Buffer.compare(e.key, high) > 0) continue;
      if (Buffer.compare(e.key, low) < 0) break;
      if (visit(e.key, e.ids)) return pagesRead;
    }
    if (Buffer.compare(touch(page), high) >= 0) break;
  }
  return pagesRead;
}

const keyNumbers = new WeakMap<Bank, { stamp: string; value: number | undefined }>();

/** Documents examined, spread over the bank, when looking for a link that confirms its key number. */
const KEY_NUMBER_SAMPLE = 1500;

function listsDocument(ix: LinkIndex, section: IndexSection, number: number, link: OutgoingLink, doc: number): boolean {
  const key = Buffer.alloc(KEY_LENGTH);
  key.writeUInt16BE(number, 0);
  key.writeUInt32BE(link.targetId, 2);
  key.writeUInt32BE(link.targetLabel ?? WHOLE_DOCUMENT, 6);
  key.writeUInt16BE(link.kind, 10);
  const high = Buffer.from(key);
  high[12] = 0xff;
  let hit = false;
  scanKeys(ix, section, key, high, (_key, ids) => {
    if (ids.includes(doc)) hit = true;
  });
  return hit;
}

/** Distinct bank numbers that occur in the keys of a link index, ascending (one page read per number). */
function keyNumbersPresent(ix: LinkIndex, section: IndexSection): number[] {
  const out: number[] = [];
  const low = Buffer.alloc(KEY_LENGTH, 0);
  for (let from = 0; from <= 0xffff; ) {
    low.writeUInt16BE(from, 0);
    let lo = 0;
    let hi = section.pages.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (Buffer.compare(firstKey(ix, section, mid), low) < 0) lo = mid + 1;
      else hi = mid;
    }
    if (lo === section.pages.length) break;
    // Keys descend inside the page: the last one still >= low is the smallest such key.
    let number = -1;
    for (const e of linkEntries(pageBody(ix, section, lo))) {
      if (Buffer.compare(e.key, low) < 0) break;
      number = e.key.readUInt16BE(0);
    }
    if (number < 0) break;
    out.push(number);
    from = number + 1;
  }
  return out;
}

/**
 * The bank's number from its own index, for a bank whose documents have no sampled text link to one another
 * (PSR: only notes on amending documents): the listed documents do link to the listed targets inside the bank.
 */
function numberFromKeys(base: Base, bank: Bank, ix: LinkIndex, section: IndexSection): number | undefined {
  const enough = 20;
  for (const number of keyNumbersPresent(ix, section)) {
    const low = Buffer.alloc(KEY_LENGTH, 0);
    const high = Buffer.alloc(KEY_LENGTH, 0xff);
    low.writeUInt16BE(number, 0);
    high.writeUInt16BE(number, 0);
    const listed: { target: number; kind: number; doc: number }[] = [];
    scanKeys(ix, section, low, high, (key, ids) => {
      if (ids.length) listed.push({ target: key.readUInt32BE(2), kind: key.readUInt16BE(10), doc: ids[0] });
      return listed.length >= enough;
    });
    const real = listed.filter(({ target, kind, doc }) => {
      try {
        return outgoingLinks(base, bank, doc, { internal: true }).some((l) => l.targetCode === 0 && l.targetId === target && l.kind === kind);
      } catch {
        return false;
      }
    });
    if (real.length * 2 > listed.length) return number;
  }
  return undefined;
}

/**
 * The number under which a bank appears in link keys.
 *
 * In the Belarus base (numbers 0xB0xx) and for federal banks numbered 0x80xx
 * it is the bank number from the file headers. Older federal banks use another
 * number there (e.g. header 0x32 -> key 0x28) and no table of those has been
 * found, so the number is confirmed - or, failing that, found - from the
 * bank's own data: a link from one of its documents to another one must be
 * listed in its own index under the bank's key number.
 * Undefined when the number cannot be established.
 */
export function linkKeyNumber(base: Base, bank: Bank): number | undefined {
  const header = bankNumbers(base).byName.get(bank.name);
  if (header === undefined) return undefined;
  let value: number | undefined;
  try {
    const found = linkIndex(bank);
    if (!found) return header;
    const cached = keyNumbers.get(bank);
    if (cached?.stamp === found.ix.stamp) return cached.value;

    const ids = [...bank.ids()];
    const step = Math.max(1, Math.floor(ids.length / KEY_NUMBER_SAMPLE));
    const samples: { doc: number; link: OutgoingLink }[] = [];
    for (let i = 0; i < ids.length && samples.length < 2; i += step) {
      let links: OutgoingLink[];
      try {
        links = outgoingLinks(base, bank, ids[i]);
      } catch {
        continue;
      }
      const link = links.find((l) => l.indexed && l.targetCode === 0);
      if (link) samples.push({ doc: ids[i], link });
    }
    const fits = (n: number): boolean => samples.every((s) => listsDocument(found.ix, found.section, n, s.link, s.doc));
    if (!samples.length) {
      // Nothing to confirm with: trust the header only for the numbering styles where it is known to hold.
      value = header >= 0x8000 ? header : numberFromKeys(base, bank, found.ix, found.section);
    } else if (fits(header)) value = header;
    else value = keyNumbersPresent(found.ix, found.section).find(fits);
    keyNumbers.set(bank, { stamp: found.ix.stamp, value });
  } catch {
    return undefined; // the bank's own files are incomplete
  }
  return value;
}

export interface IncomingPlace {
  /** Target label, null = links to the document as a whole. */
  label: number | null;
  /** Documents of the source bank that link to this place. */
  documents: number;
}

export interface IncomingLinks {
  /** Bank whose documents contain the links. */
  bank: string;
  /** Ascending ids of the linking documents. */
  ids: number[];
  /** Per target paragraph, most referenced first; only with `places`. */
  places?: IncomingPlace[];
  /** Index pages read for this lookup (0 when everything was cached). */
  pagesRead: number;
  /** Set (with empty ids) when this bank's link index could not be read. */
  error?: string;
}

export interface IncomingOptions {
  /** Source banks to search; default: every installed bank that has a link index. */
  from?: Bank[];
  /** Only links to these target labels (see labelOfParagraph, formerLabels). */
  labels?: number[];
  /** Only links of this kind. */
  kind?: number;
  /** Also count linking documents per target paragraph. */
  places?: boolean;
}

/**
 * Documents that link to (target bank, id). Links address one particular
 * edition of an act: repeat the call for other editions when they matter.
 * Banks without any incoming link are omitted.
 */
export function incomingLinks(base: Base, target: Bank, id: number, opts: IncomingOptions = {}): IncomingLinks[] {
  const number = linkKeyNumber(base, target);
  if (number === undefined) throw new Error(`${target.name}: the bank's number in link keys could not be determined`);
  const ranges = (opts.labels ?? [undefined]).map((label) => {
    const low = Buffer.alloc(KEY_LENGTH, 0);
    const high = Buffer.alloc(KEY_LENGTH, 0xff);
    for (const b of [low, high]) {
      b.writeUInt16BE(number, 0);
      b.writeUInt32BE(id, 2);
      if (label !== undefined) b.writeUInt32BE(label, 6);
    }
    return { low, high };
  });
  const out: IncomingLinks[] = [];
  for (const source of opts.from ?? base.installedBanks()) {
    const ids = new Set<number>();
    const perLabel = new Map<number, Set<number>>();
    let pagesRead = 0;
    try {
      const found = linkIndex(source);
      if (!found) continue;
      for (const { low, high } of ranges) pagesRead += scanKeys(found.ix, found.section, low, high, (key, list) => {
        if (opts.kind !== undefined && key.readUInt16BE(10) !== opts.kind) return;
        for (const doc of list) ids.add(doc);
        if (opts.places) {
          const label = key.readUInt32BE(6);
          let set = perLabel.get(label);
          if (!set) perLabel.set(label, (set = new Set()));
          for (const doc of list) set.add(doc);
        }
      });
    } catch (e) {
      // A damaged or half-copied index of one bank must not hide the others.
      out.push({ bank: source.name, ids: [], pagesRead, error: (e as Error).message });
      continue;
    }
    if (!ids.size) continue;
    const entry: IncomingLinks = { bank: source.name, ids: [...ids].sort((a, b) => a - b), pagesRead };
    if (opts.places) {
      entry.places = [...perLabel]
        .map(([label, set]) => ({ label: label === WHOLE_DOCUMENT ? null : label, documents: set.size }))
        .filter((p) => p.label !== null)
        .sort((a, b) => b.documents - a.documents || a.label! - b.label!);
    }
    out.push(entry);
  }
  return out;
}

/**
 * Key numbers that occur as link targets in a bank's index but belong to no
 * installed bank (number -> how many keys). Reads the whole index: a diagnostic.
 */
export function unknownTargetNumbers(base: Base, source: Bank): Map<number, number> {
  const found = linkIndex(source);
  const unknown = new Map<number, number>();
  if (!found) return unknown;
  const known = new Set<number>();
  for (const bank of base.installedBanks()) {
    const number = linkKeyNumber(base, bank);
    if (number !== undefined) known.add(number);
  }
  for (let page = 0; page < found.section.pages.length; page++) {
    for (const e of linkEntries(found.ix.index.pageBody(found.section, page))) {
      const number = e.key.readUInt16BE(0);
      if (!known.has(number)) unknown.set(number, (unknown.get(number) ?? 0) + 1);
    }
  }
  return unknown;
}
