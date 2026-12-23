import type { Bank } from '../base/bank.js';
import { fold, indexOf, type RequisiteField } from './bankindex.js';
import { IdSet, type IdFilter } from './idset.js';
import { parseParty } from './parties.js';

export interface CodeCondition {
  fields: readonly number[];
  codes: number[];
  /** Codes of the banks' own dictionaries, by bank name: they count as well. */
  own?: Record<string, { fields: readonly number[]; codes: number[] }[]>;
}

export interface RequisiteQuery {
  /** Document number, compared as a whole value (case-insensitive). */
  number?: string;
  /** Participant of a court case: words of the name (and role), an ИНН or an ОГРН. */
  party?: string;
  /** Judge of a court case: surname, with or without the initials. */
  judge?: string;
  /** Words of the name of the court that heard the case first. */
  firstCourt?: string;
  /** Part of the document kind, e.g. "постановление". */
  kind?: string;
  /** Part of the issuing authority's name. */
  authority?: string;
  /** Inclusive ISO dates bounding the document date. */
  dateFrom?: string;
  dateTo?: string;
  /** Classification codes: a document must carry one of the codes of every entry, in one of its NX1 fields. */
  codes?: CodeCondition[];
}

export function hasConditions(q: RequisiteQuery): boolean {
  return Boolean(q.number || q.party || q.judge || q.firstCourt || q.kind || q.authority || q.dateFrom || q.dateTo || q.codes?.length);
}

/** "Осинова И.В.", "Осинова Ирина Викторовна", "Осинова": the surname first, any initials known must agree. */
export function judgeTest(text: string): (folded: string) => boolean {
  const [surname, ...given] = fold(text).match(/[А-Я]+(?:-[А-Я]+)*/g) ?? [];
  if (!surname || surname.length < 2) throw new Error(`judge "${text}": give the surname first, then the initials: "Иванова А.Б."`);
  const initials = given.slice(0, 2).map((g) => g[0]).join('');
  return (v) => {
    // "АРБИТРАЖНЫЙ СУД ... / ЛАЗАРЕВА И.В."
    const name = v.slice(v.lastIndexOf(' / ') + 1).trim().replace(/^\/ /, '');
    const [own, ...rest] = name.match(/[А-Я]+(?:-[А-Я]+)*/g) ?? [];
    return own === surname && rest.map((r) => r[0]).join('').startsWith(initials);
  };
}

/** All the words, as beginnings: "перовский районный". */
export function courtTest(text: string): (folded: string) => boolean {
  const words = fold(text).match(/[А-Я0-9]+/g) ?? [];
  if (!words.length) throw new Error(`first_court "${text}": give words of the name of the court`);
  return (v) => {
    const has = v.match(/[А-Я0-9]+/g) ?? [];
    return words.every((w) => has.some((h) => h.startsWith(w)));
  };
}

/** ISO date -> the database's packed form (see format/dates.ts). */
export function packDate(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error(`"${iso}": dates must be YYYY-MM-DD`);
  const y = Number(m[1]);
  if (y < 1910 || y > 2037) throw new Error(`"${iso}": year out of range`);
  return ((y - 1910) << 9) | (Number(m[2]) << 5) | Number(m[3]);
}

/**
 * Ids satisfying every given condition, or undefined when there are none.
 * Editions are not filtered here.
 */
export function requisiteFilter(bank: Bank, q: RequisiteQuery): IdFilter | undefined {
  if (!hasConditions(q)) return undefined;
  const idx = indexOf(bank);
  const sets: IdFilter[] = [];

  const byValue = (field: RequisiteField, wanted: string, whole: boolean): void => {
    const needle = fold(wanted);
    sets.push(idx.idsWhere(field, whole ? (v) => v === needle : (v) => v.includes(needle)));
  };
  if (q.number) sets.push(idx.numberIds(q.number));
  if (q.party) sets.push(idx.parties.find(parseParty(q.party)));
  if (q.judge) sets.push(idx.idsWhere('judge', judgeTest(q.judge)));
  if (q.firstCourt) sets.push(idx.idsWhere('first_court', courtTest(q.firstCourt)));
  if (q.kind) byValue('kind', q.kind, false);
  if (q.authority) byValue('authority', q.authority, false);

  for (const c of q.codes ?? []) {
    const ids = idx.codeIds(c.fields, c.codes);
    for (const own of c.own?.[bank.name] ?? []) for (const id of idx.codeIds(own.fields, own.codes)) ids.add(id);
    sets.push(ids);
  }

  if (q.dateFrom || q.dateTo) {
    const from = q.dateFrom ? packDate(q.dateFrom) : 0;
    const to = q.dateTo ? packDate(q.dateTo) : 0xffff;
    // Any of a document's dates in the range counts.
    const { dates, otherDates } = idx.requisites();
    const ids = new IdSet(dates.length);
    for (let id = 1; id < dates.length; id++) if (dates[id] >= from && dates[id] <= to) ids.add(id);
    for (let k = 0; k < otherDates.ids.length; k++) if (otherDates.codes[k] >= from && otherDates.codes[k] <= to) ids.add(otherDates.ids[k]);
    sets.push(ids);
  }

  sets.sort((a, b) => a.size - b.size);
  const [first, ...rest] = sets;
  const out = new IdSet();
  for (const id of first) if (rest.every((s) => s.has(id))) out.add(id);
  return out;
}

/** Values of a requisite containing `part`, most used first: lets a caller discover exact names. */
export function listValues(bank: Bank, field: RequisiteField, part: string, limit: number): { value: string; documents: number }[] {
  const needle = fold(part);
  return indexOf(bank)
    .values(field)
    .filter((v) => v.folded.includes(needle))
    .map((v) => ({ value: v.value, documents: v.ids.length }))
    .sort((a, b) => b.documents - a.documents)
    .slice(0, limit);
}
