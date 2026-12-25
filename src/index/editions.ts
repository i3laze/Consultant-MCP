import type { Bank } from '../base/bank.js';
import { IndexFile, readPostings } from './indexfile.js';

/**
 * Editions of one act.
 *
 * Every edition is a separate document. Card field 19 holds the id of the
 * first edition (0 on the first edition itself and on acts that have a single
 * edition), and the requisites index NX1 has a section for field 19 keyed by
 * that "family" id (uint32) listing all its members, the first edition
 * included - so a chain is one index page plus one card per edition.
 *
 * Card fields used:
 *   17  date of the last amending act included in the edition ("ред. от")
 *   67  edition in force from        77  ... from, for separate provisions
 *   97  edition in force until       87  ... until, for separate provisions
 *   53  place in the chain: 100 current, 110 superseded, 118 not yet in force
 *   56  status of the act: 2 in force, 1 no longer in force, 3 not yet in
 *       force, 61 lost force in fact (no formal repeal)
 *
 * Dates are 2-byte packed values; 0x0101 means "not set". A year past 2037
 * does not fit and is written as 4 bytes: the packed date with the year
 * truncated to 7 bits, then the full year as uint16. 2099-12-31 (4-byte form)
 * and 2035-12-31 (2-byte form) both mean "no end date".
 */

const F_EDITION_DATE = 17;
const F_FAMILY = 19;
const F_DATE = 6;
export const F_PLACE = 53;
const F_STATUS = 56;
const F_FROM = 67;
const F_FROM_PARTIAL = 77;
const F_UNTIL_PARTIAL = 87;
const F_UNTIL = 97;

const NOT_SET = 0x0101;
export const OPEN_ENDED: ReadonlySet<string> = new Set(['2035-12-31', '2099-12-31']);

export type EditionPlace = 'current' | 'superseded' | 'future' | 'unknown';
export type ActStatus = 'in force' | 'no longer in force' | 'not yet in force' | 'lost force in fact' | 'no longer applied' | 'unknown';

const PLACES: Record<number, EditionPlace> = { 100: 'current', 110: 'superseded', 118: 'future' };
const STATUSES: Record<number, ActStatus> = { 1: 'no longer in force', 2: 'in force', 3: 'not yet in force', 33: 'no longer applied', 61: 'lost force in fact' };

export interface Edition {
  id: number;
  /** Date of the last amending act included ("ред. от"); the act's own date for the first edition. */
  editionDate: string | null;
  /** First day in force; null when the card does not state it (common for old editions). */
  from: string | null;
  /** Last day in force; null when open-ended or not stated - see `openEnded`. */
  to: string | null;
  /** True when the card says the edition has no end date. */
  openEnded: boolean;
  /** Separate start / end for part of the provisions, when the card has them. */
  partialFrom: string | null;
  partialTo: string | null;
  place: EditionPlace;
  /** The edition the database presents as the current text of the act. */
  current: boolean;
  /** In force on the requested date; null when the card has no dates to tell. */
  inForce: boolean | null;
  /** Raw codes of card fields 53 and 56. */
  placeCode: number | null;
  statusCode: number | null;
}

export interface EditionChain {
  bank: string;
  /** Id of the first edition, which identifies the act. */
  family: number;
  /** Status of the act as a whole, taken from the current edition. */
  status: ActStatus;
  /** Date the `inForce` flags and `inForceId` refer to. */
  onDate: string;
  /** Edition in force on that date, or null when it cannot be told. */
  inForceId: number | null;
  /**
   * How inForceId was chosen: 'validity' from the from/until dates;
   * 'edition date' (approximate) = latest edition whose amending act is not
   * later than the date, used when the cards carry no validity dates.
   */
  basis: 'validity' | 'edition date' | 'none';
  currentId: number | null;
  /** False when the index of editions is not available and only the requested document is listed. */
  complete: boolean;
  /** Oldest first. */
  editions: Edition[];
}

/** Decode a 2-byte or 4-byte card date. */
export function cardDate(v: Buffer | undefined): string | null {
  if (!v || (v.length !== 2 && v.length !== 4)) return null;
  const n = v.readUInt16LE(0);
  if (n === NOT_SET) return null;
  const year = v.length === 4 ? v.readUInt16LE(2) : 1910 + (n >> 9);
  const month = (n >> 5) & 15;
  const day = n & 31;
  if (!month || month > 12 || !day || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const code = (v: Buffer | undefined): number | null => (v?.length === 2 ? v.readUInt16LE(0) : null);

const indexes = new WeakMap<Bank, IndexFile>();

/**
 * Ids of all editions of a family from NX1 field 19, or undefined when the
 * bank has no such index. Pages cover ascending key ranges and the page table
 * states each page's lowest key, so one page is read.
 */
export function familyMembers(bank: Bank, family: number): number[] | undefined {
  if (!bank.hasFile('NX1')) return undefined;
  let index = indexes.get(bank);
  if (!index) indexes.set(bank, (index = new IndexFile(bank.file('NX1'))));
  const section = index.section(F_FAMILY);
  if (!section || section.keyLength !== 4 || section.pages.some((p) => p.lowKey === null)) return undefined;
  let lo = 0;
  let hi = section.pages.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (section.pages[mid].lowKey! <= family) lo = mid;
    else hi = mid - 1;
  }
  const body = index.pageBody(section, lo);
  // Entries: [id list][uint32 key], keys descending.
  for (let i = 0; i < body.length; ) {
    const { ids, next } = readPostings(body, i);
    const key = body.readUInt32LE(next);
    if (key === family) return ids;
    if (key < family) break;
    i = next + 4;
  }
  return [];
}

/** Today by the clock of this computer, YYYY-MM-DD. */
export function today(now = new Date()): string {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

/** A code has hundreds of editions, each a card to unpack, and one answer asks for the same chain many times. */
const KEPT_CHAINS = 48;
type Listed = Omit<Edition, 'inForce'> & { sort: string };
interface Family {
  family: number;
  complete: boolean;
  list: Listed[];
}
const chains = new WeakMap<Bank, { version: string; of: Map<number, number>; families: Map<number, Family> }>();

/** What the cards say of every edition of the act, whatever the day; kept until the bank changes. */
function familyOf(bank: Bank, id: number): Family {
  const version = bank.version;
  let kept = chains.get(bank);
  if (kept?.version !== version) chains.set(bank, (kept = { version, of: new Map(), families: new Map() }));
  const known = kept.of.get(id);
  const hit = known === undefined ? undefined : kept.families.get(known);
  if (hit) {
    kept.families.delete(known!);
    kept.families.set(known!, hit);
    return hit;
  }
  const read = readFamily(bank, id);
  // Without the index every document is a chain of its own.
  const key = read.complete ? read.family : -id;
  kept.families.set(key, read);
  for (const e of read.complete ? read.list : [{ id }]) kept.of.set(e.id, key);
  if (kept.families.size > KEPT_CHAINS) {
    const [oldest, { list }] = kept.families.entries().next().value!;
    kept.families.delete(oldest);
    for (const e of list) if (kept.of.get(e.id) === oldest) kept.of.delete(e.id);
  }
  return read;
}

/**
 * The chain of editions the document belongs to, oldest first, with the
 * edition in force on `onDate` (default: today) marked.
 */
export function editions(bank: Bank, id: number, onDate: string = today()): EditionChain {
  if (!/^\d{4}-\d\d-\d\d$/.test(onDate)) throw new Error(`date must be YYYY-MM-DD, got "${onDate}"`);
  const { family, complete, list: listed } = familyOf(bank, id);
  const list = listed.map((e): Edition & { sort: string } => {
    let inForce: boolean | null = null;
    if (e.from !== null) {
      if (onDate < e.from) inForce = false;
      else if (e.openEnded) inForce = true;
      else if (e.to !== null) inForce = onDate <= e.to;
    } else if (e.to !== null && onDate > e.to) inForce = false;
    return { ...e, inForce };
  });
  return chainOf(bank, id, onDate, family, complete, list);
}

function readFamily(bank: Bank, id: number): Family {
  const own = bank.cardFields(id);
  const first = own.get(F_FAMILY);
  const family = first?.length === 4 && first.readUInt32LE(0) ? first.readUInt32LE(0) : id;

  let members = familyMembers(bank, family);
  // A bank without the index, or one whose cards have no field 19 at all, yields just this document.
  const complete = members !== undefined || !first;
  if (!members || !members.includes(id)) members = [...new Set([...(members ?? []), id])];

  const list: Listed[] = [];
  for (const member of members) {
    let f: Map<number, Buffer>;
    if (member === id) f = own;
    else {
      try {
        f = bank.cardFields(member);
      } catch {
        continue; // listed in the index but its card cannot be read
      }
    }
    const until = cardDate(f.get(F_UNTIL));
    const openEnded = until !== null && OPEN_ENDED.has(until);
    const placeCode = code(f.get(F_PLACE));
    const from = cardDate(f.get(F_FROM));
    const to = openEnded ? null : until;
    const editionDate = cardDate(f.get(F_EDITION_DATE)) ?? cardDate(f.get(F_DATE));
    const place = placeCode === null ? 'unknown' : (PLACES[placeCode] ?? 'unknown');
    list.push({
      id: member,
      editionDate,
      from,
      to,
      openEnded,
      partialFrom: cardDate(f.get(F_FROM_PARTIAL)),
      partialTo: cardDate(f.get(F_UNTIL_PARTIAL)),
      place,
      current: place === 'current',
      placeCode,
      statusCode: code(f.get(F_STATUS)),
      sort: `${editionDate ?? '0000-00-00'}|${from ?? '0000-00-00'}|${String(member).padStart(10, '0')}`,
    });
  }
  list.sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0));
  return { family, complete, list };
}

function chainOf(bank: Bank, id: number, onDate: string, family: number, complete: boolean, list: (Edition & { sort: string })[]): EditionChain {
  // The places in the cards are those of the day of the last update. When the current edition has ended since then, the
  // one that has come into force is current.
  const now = today();
  const ended = (e: Edition): boolean => e.to !== null && !e.openEnded && e.to < now;
  const coded = list.filter((e) => e.current).pop();
  if (coded && ended(coded)) {
    const next = list.filter((e) => e.place === 'future' && e.from !== null && e.from <= now && !ended(e)).pop();
    if (next) {
      for (const e of list) if (e === coded || (e.place === 'future' && ended(e))) Object.assign(e, { place: 'superseded', current: false });
      Object.assign(next, { place: 'current', current: true });
    }
  }
  const current = list.filter((e) => e.current).pop() ?? null;
  const statusCode = (current ?? list.find((e) => e.id === id))?.statusCode ?? null;

  let inForceId: number | null = null;
  let basis: EditionChain['basis'] = 'none';
  const dated = list.filter((e) => e.inForce === true);
  if (dated.length) {
    inForceId = dated.reduce((a, b) => ((b.from ?? '') >= (a.from ?? '') ? b : a)).id;
    basis = 'validity';
  } else if (list.every((e) => e.from === null)) {
    const candidates = list.filter((e) => e.place !== 'future' && e.editionDate !== null && e.editionDate <= onDate);
    if (candidates.length) {
      inForceId = candidates[candidates.length - 1].id;
      basis = 'edition date';
    }
  }

  return {
    bank: bank.name,
    family,
    status: statusCode === null ? 'unknown' : (STATUSES[statusCode] ?? 'unknown'),
    onDate,
    inForceId,
    basis,
    currentId: current?.id ?? null,
    complete,
    editions: list.map(({ sort: _sort, ...e }) => e),
  };
}
