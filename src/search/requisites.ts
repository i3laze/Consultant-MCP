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
  /** Judges of a court case, all of them: surname, with or without the initials. */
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

/** "Судьи Ивановой": what may stand before the name. */
const BEFORE_A_JUDGE = /^(?:(?:МИРОВ[А-Я]+|ПРЕДСЕДАТЕЛЬСТВУЮЩ[А-Я]+|СУДЬ[А-Я]+|СУДЕЙ|СУДЬЯ-ДОКЛАДЧИК)[\s:]+)+/;

/** The nominative of a surname in another case, where its ending leaves no doubt: "ИВАНОВОЙ" is no man's name. */
function nominativeSurname(s: string): string | undefined {
  if (/(?:ОВ|ЕВ|ИН|ЫН)ОЙ$/.test(s)) return `${s.slice(0, -2)}А`;
  if (/(?:ОВ|ЕВ|ИН|ЫН)ЫМ$/.test(s)) return s.slice(0, -2);
  if (/(?:СК|ЦК)(?:ОГО|ОМУ)$/.test(s)) return `${s.slice(0, -3)}ИЙ`;
  if (/(?:СК|ЦК)ИМ$/.test(s)) return `${s.slice(0, -2)}ИЙ`;
  if (/(?:СК|ЦК)ОЙ$/.test(s)) return `${s.slice(0, -2)}АЯ`;
  return undefined;
}

/** One test for every judge named: "Осинова Ю.А., Дубрава Д.И." asks for both. */
export function judgeTests(text: string): ((folded: string) => boolean)[] {
  const names: string[] = [];
  for (const s of fold(text).replace(BEFORE_A_JUDGE, '').split(/[,;]|\sИ\s/)) {
    const name = s.trim().replace(BEFORE_A_JUDGE, '');
    if (!name) continue;
    // "Иванова, А.Б."
    if (names.length && !/[А-Я]{2}/.test(name)) names[names.length - 1] += ` ${name}`;
    // "Иванова А.Б. Петрова В.Г."
    else names.push(...name.split(/(?<=\s[А-Я]\.\s?[А-Я]\.)\s+(?=[А-Я]{2})/));
  }
  return (names.length ? names : ['']).map((n) => judgeTest(n, text));
}

/** "Осинова И.В.", "Осинова Ирина Викторовна", "Осинова", "Осин*": the surname first, any initials known must agree. */
function judgeTest(name: string, text: string): (folded: string) => boolean {
  const [surname, ...given] = name.match(/[А-Я]+(?:-[А-Я]+)*/g) ?? [];
  if (!surname || surname.length < 2) throw new Error(`judge "${text}": give the surname first, then the initials: "Иванова А.Б."`);
  const initials = given.slice(0, 2).map((g) => g[0]).join('');
  const other = nominativeSurname(surname);
  const begins = name.startsWith(`${surname}*`);
  return (v) => {
    // "АРБИТРАЖНЫЙ СУД ... / ЛАЗАРЕВА И.В."
    const name = v.slice(v.lastIndexOf(' / ') + 1).trim().replace(/^\/ /, '');
    const [own, ...rest] = name.match(/[А-Я]+(?:-[А-Я]+)*/g) ?? [];
    if (!own) return false;
    return (begins ? own.startsWith(surname) : own === surname || own === other) && rest.map((r) => r[0]).join('').startsWith(initials);
  };
}

const COURT_WORDS = /[А-Я0-9]+/g;
/** "Город", "г." and words that only join others. */
const CITY_SIGN = /^(?:Г|ГОР|ГОРОД(?:А|Е|У|ОМ)?)$/;
const REGION_WORD = /^(?:ОБЛАСТ[ЬИ]|ОБЛ$|РЕСП|КРА[ЙЯЕЮ]$|ОКРУГ)/;
const KIND_OF_COURT = /^(?:РАЙОНН|ГОРОДСК|МЕЖРАЙОНН|АРБИТРАЖН|ГАРНИЗОНН|СУД)/;
const isMagistrate = (words: string[]): boolean => words.some((w) => /^МИРОВ(?:ОЙ|ОГО|ОМУ|ЫМ|ОМ)$/.test(w));

/** Whether a word of the question is this word of the name: a beginning, or the same word in another case. */
function isCourtWord(w: string, h: string): boolean {
  if (h.startsWith(w)) return true;
  if (/^СУД(?:А|У|ОМ|Е)$/.test(w)) return h === 'СУД';
  const adjective = /^(.{3,})(?:ОГО|ЕГО|ОМУ|ЕМУ|ЫМ|ИМ|ОМ|ЕМ)$/.exec(w);
  if (adjective) return ['ИЙ', 'ЫЙ', 'ОЙ'].some((e) => h === adjective[1] + e);
  return ['РЕСПУБЛИК', 'ОБЛАСТ', 'КРА', 'ОКРУГ'].some((r) => REGION_WORD.test(w) && REGION_WORD.test(h) && w.startsWith(r) && h.startsWith(r));
}

/**
 * All the words of the name, as beginnings: "перовский районный". The database writes a court in its own way: "г." for
 * "города", no city for the district courts of Moscow, the region in brackets or not at all.
 */
export function courtTest(text: string): (folded: string) => boolean {
  const given = fold(text)
    .replace(/(?<![А-Я])МОСГОРСУД[А-Я]*/g, 'МОСКОВСКИЙ ГОРОДСКОЙ СУД')
    .replace(/(?<![А-Я])АС(?![А-Я])/g, 'АРБИТРАЖНЫЙ СУД')
    .match(COURT_WORDS) ?? [];
  if (!given.length) throw new Error(`first_court "${text}": give words of the name of the court`);
  if (isMagistrate(given)) return (v) => v.startsWith('МИРОВОЙ СУДЬЯ');
  const words = given.map((w, i) => ({ w, next: given[i + 1] ?? '' })).filter(({ w }) => !CITY_SIGN.test(w) && w !== 'И' && w !== 'ПО' && w !== 'РФ');
  /** "Московской области": the region with its name. */
  const region = new Set(words.flatMap((x, i) => (REGION_WORD.test(x.w) ? [x, words[/^РЕСП/.test(x.w) && words[i + 1] ? i + 1 : i - 1]] : [])).filter(Boolean));
  const named = words.some(({ w }) => !KIND_OF_COURT.test(w) && !/^МОСК/.test(w));
  return (v) => {
    const has = v.match(COURT_WORDS) ?? [];
    const regional = has.some((h) => REGION_WORD.test(h));
    const bare = !regional && !has.some((h) => CITY_SIGN.test(h)) && has.some((h) => /^РАЙОНН|^ГОРОДСК/.test(h));
    const city = has.some((h) => CITY_SIGN.test(h));
    return words.every((x) => {
      const found = has.some((h, i) => {
        // "Тверской районный" is not a district court of the region of Tver.
        if (/^(?:РАЙОНН|ГОРОДСК)/.test(x.next) && REGION_WORD.test(has[i + 1] ?? '')) return false;
        if (isCourtWord(x.w, h)) return true;
        // "Пензенской области" / "(ПЕНЗЕНСКАЯ ОБЛАСТЬ)".
        return region.has(x) && /[ОЕ]Й$/.test(x.w) && h === `${x.w.slice(0, -2)}АЯ`;
      });
      if (found) return true;
      if (bare && named && /^МОСК(?:ВЫ|ВА|ВЕ|ВСКОЙ)$/.test(x.w)) return true;
      return region.has(x) && !regional && (city || (bare && words.some(({ w }) => w === 'МОСКОВСКОЙ')));
    });
  };
}

/** Of a magistrate the database has the office only, not the number of the court area. */
export const asksOneMagistrate = (text: string): boolean => {
  const words = fold(text).match(COURT_WORDS) ?? [];
  return isMagistrate(words) && words.some((w) => !/^(?:МИРОВ|СУДЬ)/.test(w));
};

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
  if (q.judge) for (const test of judgeTests(q.judge)) sets.push(idx.idsWhere('judge', test));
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
  const index = indexOf(bank);
  // The index has the judges and courts of the decisions the program never lists too.
  const { hidden } = index.requisites();
  const documents = (ids: number[]): number => (field === 'judge' || field === 'first_court' ? ids.reduce((n, id) => (hidden.has(id) ? n : n + 1), 0) : ids.length);
  return index
    .values(field)
    .filter((v) => v.folded.includes(needle))
    .map((v) => ({ value: v.value, documents: documents(v.ids) }))
    .filter((v) => v.documents > 0)
    .sort((a, b) => b.documents - a.documents)
    .slice(0, limit);
}
