import type { Bank } from '../base/bank.js';
import { DataFile } from '../format/file.js';
import { readCodeSection } from '../index/codes.js';
import { DeltaIndex } from '../index/delta.js';
import { PostingIndex } from '../index/postings.js';
import { readStringSection } from '../index/strings.js';

/** NX1 field: visibility marker; every id listed here is hidden from search. */
const F_HIDDEN = 120;
/** NX1 field: edition state. */
const F_EDITION = 53;
/** Edition state of the edition the program shows by default. */
const EDITION_CURRENT = 100;
/** NX1 field: legal status of an act. */
const F_STATUS = 56;
/** Status code of an act in force; acts with other codes are not (normative acts only carry this field). */
const STATUS_IN_FORCE = 2;
/** NX1 field: document date (packed). Court practice and Belarus articles date in 10, federal reference material in 12. */
const DATE_FIELDS = [6, 10, 12];
/** NX1 field: words of the document title, with positions. */
const F_TITLE = 9;
/** NX2 field: words of the document text, with positions. */
const F_TEXT_WORDS = 134;

interface Requisites {
  stamp: string;
  /** Ids the program never lists (field 120). */
  hidden: Set<number>;
  /** Ids of editions other than the current one. */
  nonCurrent: Set<number>;
  /** Acts whose status is other than in force: repealed, not yet in force, lost force in fact. */
  notInForce: Set<number>;
  /** id -> packed document date (0 when unknown). */
  dates: Uint16Array;
  /** (packed date, ids) ascending by date. */
  dateList: [number, number[]][];
}

/** Search-side view of one bank: word index plus the requisites needed to filter and sort. */
export class BankIndex {
  private wordIndex: PostingIndex | undefined;
  private readonly nx1: DataFile;
  private req: Requisites | undefined;
  private titleIndex: PostingIndex | undefined;
  private deltaIndex: DeltaIndex | undefined;
  private readonly strings = new Map<RequisiteField, { value: string; folded: string; ids: number[] }[]>();
  /** The NX1 field that holds this bank's document dates (0 when none). */
  private dateField = 0;

  constructor(readonly bank: Bank) {
    this.nx1 = new DataFile(bank.file('NX1'));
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
    const stamp = this.nx1.stamp();
    if (this.req?.stamp === stamp) return this.req;
    this.nx1.close();
    const hidden = new Set<number>();
    for (const ids of readCodeSection(this.nx1, F_HIDDEN).values()) for (const id of ids) hidden.add(id);
    const nonCurrent = new Set<number>();
    for (const [code, ids] of readCodeSection(this.nx1, F_EDITION)) {
      if (code !== EDITION_CURRENT) for (const id of ids) nonCurrent.add(id);
    }
    const notInForce = new Set<number>();
    for (const [code, ids] of readCodeSection(this.nx1, F_STATUS)) {
      if (code !== STATUS_IN_FORCE) for (const id of ids) notInForce.add(id);
    }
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
    const dateList = [...byDate].sort((a, b) => a[0] - b[0]);
    this.req = { stamp, hidden, nonCurrent, notInForce, dates, dateList };
    this.strings.clear();
    return this.req;
  }

  /** Words of the document title, same key format as the text index. */
  titleWords(): PostingIndex {
    this.titleIndex ??= PostingIndex.open(this.bank.file('NX1'), F_TITLE);
    return this.titleIndex;
  }

  /** Every value of a string requisite with the documents carrying it. */
  values(field: RequisiteField): { value: string; folded: string; ids: number[] }[] {
    this.requisites();
    let list = this.strings.get(field);
    if (!list) {
      // A value with many documents is stored as several consecutive entries; merge them.
      // 0x0f separates the short and the full name of an authority.
      const merged = new Map<string, number[]>();
      // Court practice and Belarus articles (dated in field 10) keep kind, numbers and author elsewhere.
      const candidates = this.dateField === 10 ? PRACTICE_FIELDS[field] : STRING_FIELDS[field];
      let entries: ReturnType<typeof readStringSection> = [];
      for (const f of candidates) {
        entries = readStringSection(this.nx1, f);
        if (entries.length) break;
      }
      for (const e of entries) {
        const value = e.value.replace(/\x0f/g, ' / ');
        const known = merged.get(value);
        if (known) for (const id of e.ids) known.push(id);
        else merged.set(value, e.ids);
      }
      list = [...merged].map(([value, ids]) => ({ value, ids, folded: fold(value) }));
      this.strings.set(field, list);
    }
    return list;
  }
}

/** Case- and Ё-insensitive form used to compare requisite values. */
export function fold(s: string): string {
  return s.toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ').trim();
}

/** NX1 string fields, first non-empty wins: Belarus acts name the authority in 4, federal acts in 84, material in 64. */
const STRING_FIELDS = { authority: [4, 84, 64], kind: [5], number: [7] } as const;
const PRACTICE_FIELDS: Record<RequisiteField, readonly number[]> = { authority: [64], kind: [4], number: [5] };
export type RequisiteField = keyof typeof STRING_FIELDS;

const cache = new WeakMap<Bank, BankIndex>();

export function indexOf(bank: Bank): BankIndex {
  let idx = cache.get(bank);
  if (!idx) {
    idx = new BankIndex(bank);
    cache.set(bank, idx);
  }
  return idx;
}
