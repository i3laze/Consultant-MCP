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

/**
 * The nominatives a surname in another case may have, where its ending leaves no doubt: "ИВАНОВОЙ" is no man's name.
 * After "судьи" the name stands in the genitive, and "ИВАНОВА" is then a man.
 */
function nominatives(s: string, oblique: boolean): string[] {
  if (/(?:ОВ|ЕВ|ИН|ЫН)ОЙ$/.test(s)) return [`${s.slice(0, -2)}А`];
  if (/(?:ОВ|ЕВ|ИН|ЫН)ЫМ$/.test(s)) return [s.slice(0, -2)];
  if (/(?:ОВ|ЕВ|ИН|ЫН)У$/.test(s)) return [s.slice(0, -1), `${s.slice(0, -1)}А`];
  if (/(?:СК|ЦК)(?:ОГО|ОМУ)$/.test(s)) return [`${s.slice(0, -3)}ИЙ`];
  if (/(?:СК|ЦК)ИМ$/.test(s)) return [`${s.slice(0, -2)}ИЙ`];
  if (/(?:СК|ЦК)ОЙ$/.test(s)) return [`${s.slice(0, -2)}АЯ`];
  // "ДУБРАВЫ", "ДУБРАВУ", "ДУБРАВОЙ".
  const a = /^(.{2,}[БВГДЖЗКЛМНПРСТФХЦЧШЩ])(?:Ы|У|ОЙ)$/.exec(s);
  if (a) return [`${a[1]}А`, ...(oblique && s.endsWith('У') ? [a[1]] : [])];
  return oblique && /[БВГДЖЗКЛМНПРСТФХЦЧШЩ]А$/.test(s) ? [s.slice(0, -1)] : [];
}

/** The same for the two halves of "ОСИНОВЫМ-КОВАЛЕНКО". */
function readings(surname: string, oblique: boolean): string[] {
  return surname.split('-').reduce<string[]>((done, half) => done.flatMap((d) => [half, ...nominatives(half, oblique)].map((h) => (d ? `${d}-${h}` : h))), ['']);
}

/** Whether two names differ by one letter at most: changed, missing or put in. */
function oneLetterApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y;
}

/** The judges named: "Осинова Ю.А., Дубрава Д.И." are two. */
export function judgeNames(text: string): string[] {
  const names: string[] = [];
  for (const s of fold(text).replace(BEFORE_A_JUDGE, '').split(/[,;]|\sИ\s/)) {
    const name = s.trim().replace(BEFORE_A_JUDGE, '');
    if (!name) continue;
    // "Иванова, А.Б."
    if (names.length && !/[А-Я]{2}/.test(name)) names[names.length - 1] += ` ${name}`;
    // "Иванова А.Б. Петрова В.Г."
    else names.push(...name.split(/(?<=\s[А-Я]\.\s?[А-Я]\.)\s+(?=[А-Я]{2})/));
  }
  return names.length ? names : [''];
}

/** One test for every judge named. A name after "~" stands for those a letter apart, and for half of a double one. */
export function judgeTests(text: string): ((folded: string) => boolean)[] {
  const oblique = /(?<![А-Я])СУДЬ(?:И|Е|Ю|ЕЙ)\s(?!.*:)/.test(fold(text));
  return judgeNames(text).map((n) => judgeTest(n, text, oblique));
}

/** "Осинова И.В.", "Осинова Ирина Викторовна", "Осинова", "Осин*": the surname first, any initials known must agree. */
function judgeTest(name: string, text: string, oblique: boolean): (folded: string) => boolean {
  const [surname, ...given] = name.match(/[А-Я]+(?:-[А-Я]+)*/g) ?? [];
  if (!surname || surname.length < 2) throw new Error(`judge "${text}": give the surname first, then the initials: "Иванова А.Б."`);
  const initials = given.slice(0, 2).map((g) => g[0]).join('');
  const own = new Set(readings(surname, oblique));
  const near = name.startsWith('~');
  const begins = name.startsWith(`${surname}*`);
  return (v) => {
    // "АРБИТРАЖНЫЙ СУД ... / ЛАЗАРЕВА И.В."
    const name = v.slice(v.lastIndexOf(' / ') + 1).trim().replace(/^\/ /, '');
    const [its, ...rest] = name.match(/[А-Я]+(?:-[А-Я]+)*/g) ?? [];
    if (!its) return false;
    const fits = near ? [its, ...its.split('-')].some((s) => oneLetterApart(s, surname)) : begins ? its.startsWith(surname) : own.has(its);
    return fits && rest.map((r) => r[0]).join('').startsWith(initials);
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
  // "Татарстана", "Карелии": the database has "РЕСПУБЛИКИ ТАТАРСТАН", "РЕСПУБЛИКИ КАРЕЛИЯ".
  if ((h.length > 3 && w === `${h}А`) || (w.endsWith('ИИ') && h === `${w.slice(0, -1)}Я`)) return true;
  const adjective = /^(.{3,})(?:ОГО|ЕГО|ОМУ|ЕМУ|ЫМ|ИМ|ОМ|ЕМ)$/.exec(w);
  if (adjective) return ['ИЙ', 'ЫЙ', 'ОЙ'].some((e) => h === adjective[1] + e);
  return ['РЕСПУБЛИК', 'ОБЛАСТ', 'КРА', 'ОКРУГ'].some((r) => REGION_WORD.test(w) && REGION_WORD.test(h) && w.startsWith(r) && h.startsWith(r));
}

/** Courts as lawyers write them. */
const SHORT_COURTS: [RegExp, string][] = [
  [/(?<![А-Я])МОСГОРСУД[А-Я]*/g, 'МОСКОВСКИЙ ГОРОДСКОЙ СУД'],
  [/(?<![А-Я])АСГМ(?![А-Я])/g, 'АРБИТРАЖНЫЙ СУД Г. МОСКВЫ'],
  [/(?<![А-Я])АС(?![А-Я])/g, 'АРБИТРАЖНЫЙ СУД'],
  [/(?<![А-Я])СПБ(?![А-Я])/g, 'САНКТ-ПЕТЕРБУРГА'],
  [/(?<![А-Я])ЛО(?![А-Я])/g, 'ЛЕНИНГРАДСКОЙ ОБЛАСТИ'],
  [/(?<![А-Я])ХМАО(?![А-Я])/g, 'ХАНТЫ-МАНСИЙСКОГО АВТОНОМНОГО ОКРУГА'],
  [/(?<![А-Я])ЯНАО(?![А-Я])/g, 'ЯМАЛО-НЕНЕЦКОГО АВТОНОМНОГО ОКРУГА'],
];

/**
 * All the words of the name, as beginnings: "перовский районный". The database writes a court in its own way: "г." for
 * "города", no city for the district courts of Moscow, the region in brackets or not at all.
 */
export function courtTest(text: string): (folded: string) => boolean {
  const given = SHORT_COURTS.reduce((s, [short, full]) => s.replace(short, full), fold(text)).match(COURT_WORDS) ?? [];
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
    // The region is left out for a city that was named: "Московская область" is not the city of Moscow, nor is any other.
    const city = has.some((h, i) => CITY_SIGN.test(h) && words.some((x) => !region.has(x) && !KIND_OF_COURT.test(x.w) && isCourtWord(x.w, has[i + 1] ?? '')));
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

/** What people call an authority, and what the cards have: compared with whole requests only. */
const CALLED: [RegExp, string][] = [
  [/^(?:ЦБ|ЦЕНТРОБАНК|ЦЕНТРАЛЬНЫЙ БАНК)(?: РФ| РОССИИ)?$/, 'БАНК РОССИИ'],
  [/^(?:СОЦФОНД|СОЦИАЛЬНЫЙ ФОНД)(?: РФ| РОССИИ)?$/, 'СФР'],
  [/^(?:МОСГОРДУМА|МГД)$/, 'МОСКОВСКАЯ ГОРОДСКАЯ ДУМА'],
  [/^МОСОБЛДУМА$/, 'МОСКОВСКАЯ ОБЛАСТНАЯ ДУМА'],
  [/^(?:ГОСДУМА|ГОСУДАРСТВЕННАЯ ДУМА)(?: РФ| РОССИИ)?$/, 'ГД ФС РФ'],
  [/^СОВФЕД$/, 'СОВЕТ ФЕДЕРАЦИИ'],
  [/^(?:КС|КОНСТИТУЦИОННЫЙ СУД)(?: РФ| РОССИИ)?$/, 'КОНСТИТУЦИОННЫЙ СУД'],
  [/^(?:ВС|ВЕРХОВНЫЙ СУД)(?: РФ| РОССИИ)?$/, 'ВЕРХОВНЫЙ СУД РФ'],
  [/^НАЛОГОВАЯ(?: СЛУЖБА| ИНСПЕКЦИЯ)?$/, 'ФНС РОССИИ'],
  [/^МВД$/, 'МВД РОССИИ'],
];
/** An authority as the cards may write it: «область» is «обл.» there, «Минфин РФ» is «Минфин России». */
export function authorityForms(text: string): string[] {
  const own = fold(text.replace(/[«»"]/g, ' '));
  const called = CALLED.find(([re]) => re.test(own))?.[1];
  const forms = new Set([fold(text), own, ...(called ? [called] : [])]);
  for (const f of [...forms]) forms.add(f.replace(/(?<![А-Я])ОБЛАСТ(?:Ь|И)(?![А-Я])/g, 'ОБЛ.').replace(/(?<![А-Я])ГОРОДА (?=[А-Я])/g, 'Г. '));
  for (const f of [...forms]) {
    if (/(?<![А-Я])(?:ГОРОДА |Г\. ?)МОСКВЫ$/.test(f)) forms.add(f.replace(/(?:ГОРОДА |Г\. ?)МОСКВЫ$/, 'МОСКВЫ'));
    const country = / (?:РФ|РОССИИ|РОССИЙСКОЙ ФЕДЕРАЦИИ)$/;
    if (country.test(f)) for (const c of ['РФ', 'РОССИИ', 'РОССИЙСКОЙ ФЕДЕРАЦИИ']) forms.add(f.replace(country, ` ${c}`));
  }
  return [...forms].filter(Boolean);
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
  if (q.judge) for (const test of judgeTests(q.judge)) sets.push(idx.idsWhere('judge', test));
  if (q.firstCourt) sets.push(idx.idsWhere('first_court', courtTest(q.firstCourt)));
  if (q.kind) byValue('kind', q.kind, false);
  if (q.authority) {
    const forms = authorityForms(q.authority);
    sets.push(idx.idsWhere('authority', (v) => forms.some((f) => v.includes(f))));
  }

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
  const needles = field === 'authority' && part ? authorityForms(part) : [fold(part)];
  const index = indexOf(bank);
  // The index has the judges and courts of the decisions the program never lists too.
  const { hidden } = index.requisites();
  const documents = (ids: number[]): number => (field === 'judge' || field === 'first_court' ? ids.reduce((n, id) => (hidden.has(id) ? n : n + 1), 0) : ids.length);
  return index
    .values(field)
    .filter((v) => needles.some((n) => v.folded.includes(n)))
    .map((v) => ({ value: v.value, documents: documents(v.ids) }))
    .filter((v) => v.documents > 0)
    .sort((a, b) => b.documents - a.documents)
    .slice(0, limit);
}
