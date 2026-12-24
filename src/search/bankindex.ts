import type { Bank } from '../base/bank.js';
import { DataFile } from '../format/file.js';
import { readCodeSection } from '../index/codes.js';
import { IndexFile, readPostings } from '../index/indexfile.js';
import { IdSet } from './idset.js';
import { DeltaIndex } from '../index/delta.js';
import { PostingIndex } from '../index/postings.js';
import { readSections } from '../index/sections.js';
import { StringSection } from '../index/strindex.js';
import { caseVariants, stringEntries } from '../index/strings.js';
import { PartyIndex } from './parties.js';
import { today } from '../index/editions.js';
import { packDate } from './requisites.js';
import { loadBlob, saveBlob } from '../index/tablecache.js';

/** NX1 field: visibility marker; every id listed here is hidden from search. */
const F_HIDDEN = 120;
/** NX1 field: edition state. */
const F_EDITION = 53;
/** Edition state of the edition the program shows by default. */
const EDITION_CURRENT = 100;
/** NX1 field: legal status of an act. */
const F_STATUS = 56;
/** NX1 field: the same status in more detail; 56 counts the acts below as in force. */
const F_FINE_STATUS = 16;
/** Lost force in fact; of a decision of the competition authority: declared unlawful by a court. */
const STATUS_NOT_APPLIED = 61;
/** No longer applied: its time or purpose has passed (a budget of a past year, an act that only amended others). */
const STATUS_OUTLIVED = 33;
/** Name of the stored requisites: another one when their content changes. */
const STORED = 'req3';
/** Status code of an act in force; acts with other codes are not (normative acts only carry this field). */
const STATUS_IN_FORCE = 2;
/** Status code of an act that had not taken effect on the day of the database update. */
const STATUS_NOT_YET = 3;
/** NX1 field: document date (packed). Court practice and Belarus articles date in 10, federal reference material in 12. */
const DATE_FIELDS = [6, 10, 12];
/** NX1 field: words of the document title, with positions. */
const F_TITLE = 9;
/** NX2 field: words of the document text, with positions. */
const F_TEXT_WORDS = 134;

interface Requisites {
  stamp: string;
  /** Ids the program never lists (field 120). */
  hidden: IdSet;
  /** Ids of editions other than the current one. */
  nonCurrent: IdSet;
  /** Acts whose status is other than in force: repealed, not yet in force, lost force in fact. */
  notInForce: IdSet;
  /** Those of them that wait for their day, with the packed date each takes effect: the day may have come since the update. */
  awaiting: DatedIds;
  /** id -> packed document date, the latest when a document has several (0 when unknown). */
  dates: Uint16Array;
  /** The other dates of documents with several, as (id, packed date) pairs. */
  otherDates: DatedIds;
}

/** Document ids with a packed date each. */
interface DatedIds {
  ids: Uint32Array;
  codes: Uint16Array;
}

/** Takes the acts that have come into force by `day` out of `notInForce`. */
export function dropBegun(notInForce: IdSet, awaiting: DatedIds, day: string): void {
  const now = packDate(day);
  awaiting.ids.forEach((id, i) => {
    if (awaiting.codes[i] <= now) notInForce.delete(id);
  });
}

/** Search-side view of one bank: word index plus the requisites needed to filter and sort. */
export class BankIndex {
  private wordIndex: PostingIndex | undefined;
  private readonly nx1: DataFile;
  private req: Requisites | undefined;
  /** The day `req.notInForce` is counted on. */
  private reqDay = '';
  private titleIndex: PostingIndex | undefined;
  private deltaIndex: DeltaIndex | undefined;
  private readonly strings = new Map<RequisiteField, { value: string; folded: string; ids: number[] }[]>();
  /** The NX1 field that holds this bank's document dates (0 when none). */
  private dateField = 0;
  private readonly numberSections = new Map<number, StringSection>();

  /** Participants of court cases. */
  readonly parties: PartyIndex;

  constructor(readonly bank: Bank) {
    this.nx1 = new DataFile(bank.file('NX1'));
    this.parties = new PartyIndex(this.nx1);
  }

  get searchable(): boolean {
    return this.bank.hasFile('NX2') && this.bank.hasFile('NX1');
  }

  /**
   * Index of the documents added or changed by updates since the main index was built (RX2).
   * Every document present in it replaces that document's postings in the main index.
   */
  delta(): DeltaIndex | undefined {
    if (!this.bank.hasFile('RX2')) return undefined;
    this.deltaIndex ??= DeltaIndex.open(this.bank.file('RX2'), F_TEXT_WORDS);
    return this.deltaIndex;
  }

  words(): PostingIndex {
    this.wordIndex ??= PostingIndex.open(this.bank.file('NX2'), F_TEXT_WORDS);
    return this.wordIndex;
  }

  requisites(): Requisites {
    const req = this.storedRequisites();
    const day = today();
    if (this.reqDay !== day) {
      dropBegun(req.notInForce, req.awaiting, day);
      this.reqDay = day;
    }
    return req;
  }

  private storedRequisites(): Requisites {
    const stamp = this.nx1.stamp();
    if (this.req?.stamp === stamp) return this.req;
    this.nx1.close();
    this.reqDay = '';
    const stored = loadBlob(this.nx1.path, STORED, stamp);
    const restored = stored && restoreRequisites(stored);
    if (restored) {
      this.dateField = restored.dateField;
      this.req = { stamp, ...restored.req };
    } else {
      this.req = this.buildRequisites(stamp);
      saveBlob(this.nx1.path, STORED, stamp, storeRequisites(this.req, this.dateField));
    }
    this.strings.clear();
    return this.req;
  }

  /** Reads the code sections: a few seconds over a full Russian installation, hence the cache. */
  private buildRequisites(stamp: string): Requisites {
    const hidden = new IdSet();
    for (const ids of readCodeSection(this.nx1, F_HIDDEN).values()) for (const id of ids) hidden.add(id);
    const nonCurrent = new IdSet();
    for (const [code, ids] of readCodeSection(this.nx1, F_EDITION)) {
      if (code !== EDITION_CURRENT) for (const id of ids) nonCurrent.add(id);
    }
    const notInForce = new IdSet();
    const begins: [number, number][] = [];
    for (const [code, ids] of readCodeSection(this.nx1, F_STATUS)) {
      if (code !== STATUS_IN_FORCE) for (const id of ids) notInForce.add(id);
      // Some hundreds of acts, and the index of these dates is not a plain code section: their cards tell.
      if (code === STATUS_NOT_YET) for (const id of ids) begins.push(...this.beginning(id));
    }
    for (const id of this.codeIds([F_FINE_STATUS], [STATUS_NOT_APPLIED, STATUS_OUTLIVED])) notInForce.add(id);
    const awaiting = { ids: Uint32Array.from(begins, (b) => b[0]), codes: Uint16Array.from(begins, (b) => b[1]) };
    let max = 0;
    // The first date field the bank has; a field it does not use may not parse as a code section at all.
    let byDate = new Map<number, number[]>();
    this.dateField = 0;
    for (const f of DATE_FIELDS) {
      try {
        byDate = readCodeSection(this.nx1, f);
      } catch {
        continue;
      }
      if (byDate.size) {
        this.dateField = f;
        break;
      }
    }
    for (const ids of byDate.values()) for (const id of ids) if (id > max) max = id;
    const dates = new Uint16Array(max + 1);
    for (const [code, ids] of byDate) for (const id of ids) if (code > dates[id]) dates[id] = code;
    let others = 0;
    for (const [code, ids] of byDate) for (const id of ids) if (code !== dates[id]) others++;
    const otherDates = { ids: new Uint32Array(others), codes: new Uint16Array(others) };
    let k = 0;
    for (const [code, ids] of byDate) {
      for (const id of ids) {
        if (code === dates[id]) continue;
        otherDates.ids[k] = id;
        otherDates.codes[k++] = code;
      }
    }
    return { stamp, hidden, nonCurrent, notInForce, awaiting, dates, otherDates };
  }

  /** [id, packed date] of the day the act takes effect; nothing when its card has none. */
  private beginning(id: number): [number, number][] {
    try {
      const from = this.bank.card(id).editionFrom;
      return from ? [[id, packDate(from)]] : [];
    } catch {
      return [];
    }
  }

  /** Words of the document title, same key format as the text index. */
  titleWords(): PostingIndex {
    this.titleIndex ??= PostingIndex.open(this.bank.file('NX1'), F_TITLE);
    return this.titleIndex;
  }

  /**
   * Every value of a string requisite with the documents carrying it. Kept for the next call only when short
   * (kinds, authorities): numbers are one per document in court practice, millions of strings per bank.
   */
  values(field: RequisiteField): { value: string; folded: string; ids: number[] }[] {
    const cached = this.cachedValues(field);
    if (cached) return cached;
    // A value with many documents is stored as several consecutive entries; merge them.
    const merged = new Map<string, number[]>();
    for (const e of this.entries(field)) {
      const known = merged.get(e.value);
      if (known) for (const id of e.ids) known.push(id);
      else merged.set(e.value, e.ids);
    }
    const list = [...merged].map(([value, ids]) => ({ value, ids, folded: fold(value) }));
    if (list.length <= MAX_CACHED_VALUES && !NOT_KEPT.has(field)) this.strings.set(field, list);
    return list;
  }

  /**
   * Documents whose number is `value` (case-insensitive, Ё as Е): each spelling is looked up by binary search over
   * the pages, so a bank with millions of case numbers reads a page or two per spelling instead of all of them.
   */
  numberIds(value: string): Set<number> {
    const needle = fold(value);
    const keys = caseVariants(needle);
    if (!keys) return this.idsWhere('number', (v) => v === needle);
    this.requisites();
    const ids = new Set<number>();
    const sections = readSections(this.nx1);
    const candidates = this.dateField === 10 ? PRACTICE_FIELDS.number : STRING_FIELDS.number;
    for (const f of candidates) {
      const s = sections.find((x) => x.field === f);
      if (!s) continue;
      let section = this.numberSections.get(f);
      if (section?.start !== s.start) this.numberSections.set(f, (section = new StringSection(this.nx1, s.start, s.end, STRING_TABLE_TAG + f)));
      for (const key of keys) for (const e of section.range(key, key)) for (const id of e.ids) ids.add(id);
      return ids;
    }
    return ids;
  }

  /** Documents whose value of `field`, folded, passes `test`; a long field is read through, not kept. */
  idsWhere(field: RequisiteField, test: (folded: string) => boolean): Set<number> {
    const ids = new Set<number>();
    const cached = this.cachedValues(field);
    if (cached) {
      for (const v of cached) if (test(v.folded)) for (const id of v.ids) ids.add(id);
      return ids;
    }
    for (const e of this.entries(field)) if (test(fold(e.value))) for (const id of e.ids) ids.add(id);
    return ids;
  }

  /**
   * Postings of the 2-byte codes of NX1 fields, page by page; with `codes`, only pages that can hold one of them.
   * A code with many documents comes several times. A field the bank does not have gives nothing.
   */
  private *codePostings(fields: readonly number[], codes?: ReadonlySet<number>): Generator<{ code: number; ids: number[] }> {
    const file = new IndexFile(this.nx1.path);
    try {
      const present = file.fields();
      for (const field of fields) {
        const section = present.includes(field) ? file.section(field) : undefined;
        if (!section) continue;
        // Pages ascend and each names its lowest key, 0 when it only goes on with the key of the page before.
        const lows = section.pages.map((p) => p.lowKey ?? 0);
        const wanted = codes && [...codes];
        for (let k = 0, low = 0; k < section.pages.length; k++) {
          low = lows[k] || low;
          const high = lows.find((v, i) => i > k && v > 0) ?? 0xffff;
          if (wanted && !wanted.some((c) => c >= low && c <= high)) continue;
          const body = file.pageBody(section, k);
          for (let i = 0; i < body.length; ) {
            const { ids, next } = readPostings(body, i);
            const code = body.readUInt16LE(next);
            i = next + 2;
            if (!codes || codes.has(code)) yield { code, ids };
          }
        }
      }
    } finally {
      file.close();
    }
  }

  /** Documents carrying any of the codes in any of the fields. */
  codeIds(fields: readonly number[], codes: readonly number[]): IdSet {
    const out = new IdSet();
    for (const p of this.codePostings(fields, new Set(codes))) for (const id of p.ids) out.add(id);
    return out;
  }

  /** Of these documents: how many carry each code of the fields, and how many any of them. */
  tally(fields: readonly number[], ids: IdSet): { counts: [number, number][]; any: number } {
    const counts = new Map<number, number>();
    const any = new IdSet();
    for (const p of this.codePostings(fields)) {
      for (const id of p.ids) {
        if (!ids.has(id)) continue;
        counts.set(p.code, (counts.get(p.code) ?? 0) + 1);
        any.add(id);
      }
    }
    return { counts: [...counts], any: any.size };
  }

  /** Number of documents of every code of the fields. */
  codeCounts(fields: readonly number[]): Map<number, number> {
    const out = new Map<number, number>();
    for (const { code, ids } of this.codePostings(fields)) out.set(code, (out.get(code) ?? 0) + ids.length);
    return out;
  }

  /** The first codes in use of a field; empty when the bank does not have it. */
  someCodes(field: number, count: number): number[] {
    const out = new Set<number>();
    for (const { code } of this.codePostings([field])) if (out.add(code).size >= count) break;
    return [...out];
  }

  /** Codes of one document, for a field the card does not hold. */
  codesOf(fields: readonly number[], id: number): number[] {
    const out = new Set<number>();
    for (const { code, ids } of this.codePostings(fields)) if (ids.includes(id)) out.add(code);
    return [...out];
  }

  private cachedValues(field: RequisiteField): { value: string; folded: string; ids: number[] }[] | undefined {
    this.requisites();
    return this.strings.get(field);
  }

  /** Raw entries of the field, 0x0f (between the short and the full name of an authority) shown as " / ". */
  private *entries(field: RequisiteField): Generator<{ value: string; ids: number[] }> {
    // Court practice and Belarus articles (dated in field 10) keep kind, numbers and author elsewhere.
    const candidates = this.dateField === 10 ? PRACTICE_FIELDS[field] : STRING_FIELDS[field];
    for (const f of candidates) {
      let any = false;
      for (const e of stringEntries(this.nx1, f)) {
        any = true;
        if (e.value === NOT_RECORDED) continue;
        yield { value: e.value.replace(/\x0f/g, ' / '), ids: e.ids };
      }
      if (any) return;
    }
  }
}

/** Case- and Ё-insensitive form used to compare requisite values. */
export function fold(s: string): string {
  return s.toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ').trim();
}

/** NX1 string fields, first non-empty wins: Belarus acts name the authority in 4, federal acts in 84, material in 64. */
/** Distinct values of a field kept in memory at most (kinds and authorities stay well below). */
const MAX_CACHED_VALUES = 50_000;
/** Added to a field number to name a string section's page table in the cache (posting tables use the bare number). */
const STRING_TABLE_TAG = 0x10000;

export type RequisiteField = 'authority' | 'kind' | 'number' | 'judge' | 'first_court';
const STRING_FIELDS: Record<RequisiteField, readonly number[]> = { authority: [4, 84, 64], kind: [5], number: [7], judge: [], first_court: [] };
const PRACTICE_FIELDS: Record<RequisiteField, readonly number[]> = { authority: [64], kind: [4], number: [5], judge: [39], first_court: [33] };
/** Every decision stands under several values of these: millions of ids, not kept in memory. */
const NOT_KEPT: ReadonlySet<RequisiteField> = new Set(['judge', 'first_court']);
/** What the index has in the place of a value nobody recorded. */
const NOT_RECORDED = '...';

const cache = new WeakMap<Bank, BankIndex>();

export function indexOf(bank: Bank): BankIndex {
  let idx = cache.get(bank);
  if (!idx) {
    idx = new BankIndex(bank);
    cache.set(bank, idx);
  }
  return idx;
}

function storeRequisites(r: Requisites, dateField: number): Buffer {
  const parts: Buffer[] = [];
  const u32 = (n: number): void => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    parts.push(b);
  };
  const raw = (a: ArrayBufferView): void => {
    u32(a.byteLength);
    parts.push(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  };
  u32(dateField);
  for (const s of [r.hidden, r.nonCurrent, r.notInForce]) {
    u32(s.size);
    raw(s.bytes());
  }
  raw(r.dates);
  raw(r.otherDates.ids);
  raw(r.otherDates.codes);
  raw(r.awaiting.ids);
  raw(r.awaiting.codes);
  return Buffer.concat(parts);
}

function restoreRequisites(buf: Buffer): { dateField: number; req: Omit<Requisites, 'stamp'> } | undefined {
  try {
    let p = 4;
    const take = (): Buffer => {
      const n = buf.readUInt32LE(p);
      const b = buf.subarray(p + 4, p + 4 + n);
      if (b.length !== n) throw new Error('short');
      p += 4 + n;
      return b;
    };
    const bits = (): IdSet => {
      const count = buf.readUInt32LE(p);
      p += 4;
      return IdSet.fromBytes(Uint8Array.from(take()), count);
    };
    // Copied into fresh (aligned) memory, then viewed whole: no per-element reads.
    const copy = (b: Buffer): ArrayBuffer => Uint8Array.from(b).buffer;
    const u16 = (b: Buffer): Uint16Array => new Uint16Array(copy(b));
    const hidden = bits();
    const nonCurrent = bits();
    const notInForce = bits();
    const dates = u16(take());
    const dated = (): DatedIds => ({ ids: new Uint32Array(copy(take())), codes: u16(take()) });
    const otherDates = dated();
    // A cache written before `awaiting` existed ends here: it is read as short and built again.
    const awaiting = dated();
    if (p !== buf.length || [otherDates, awaiting].some((d) => d.codes.length !== d.ids.length)) return undefined;
    return { dateField: buf.readUInt32LE(0), req: { hidden, nonCurrent, notInForce, awaiting, dates, otherDates } };
  } catch {
    return undefined;
  }
}
