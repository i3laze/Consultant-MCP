import type { Base } from '../base/base.js';
import type { Bank } from '../base/bank.js';
import { outgoingLinks } from './links.js';

/** Acts of the supreme courts that court decisions refer to stand in these banks, the same act often in both. */
const ACT_BANKS = ['ARB', 'LAW'];
const SUPREME = /Конституционного Суда|Верховного Суда|ВАС РФ|Высшего Арбитражного Суда/i;
/** How to run a case, whatever it is about: cited everywhere, says nothing about the subject. */
const PROCEDURE = /процессуальн\S+ кодекс|рассмотрени\S+ дел в суде|кассационной инстанции|апелляционной инстанции|судебном решении/i;
/** An act this old, in months, is no news to the courts. */
const RECENT_MONTHS = 18;
/** Cases that must refer to a recent act: one may do it in passing, unless it is a case of a supreme court. */
const RECENT_CASES = 2;
/** Share of the cases that must refer to a main act; general acts of the Plenum are below it unless they matter. */
const MAIN_SHARE = 0.25;
const MAIN_CASES = 3;
const SHOWN_RECENT = 5;
const SHOWN_MAIN = 3;
/** Links are read in a millisecond each; a disk that is asleep must not hold the answer up. */
const TIME = 3000;

export interface CitedAct {
  bank: Bank;
  id: number;
  title: string;
  date: string | null;
  /** How many of the cases refer to it. */
  cases: number;
  /** One of them is a case of a supreme court. */
  bySupreme?: boolean;
}

export interface HigherCourts {
  /** Cases whose links were read. */
  cases: number;
  recent: CitedAct[];
  main: CitedAct[];
}

/**
 * One act under one name. The copies in two banks are titled differently: kind, date and number tell an act of a supreme
 * court; the editions of a Plenum without a number differ in the note on the edition only.
 */
export function actKey(title: string): string {
  const act = /^(\S+) .{0,200}?от (\d\d\.\d\d\.\d{4}) N ([^\s"<>,]+)/.exec(title);
  if (act && SUPREME.test(title.slice(0, 200))) return act.slice(1).join(' ').toLowerCase();
  return title.replace(/\s*\((?:ред\.|с изм\.|вместе с)[^()]*(?:\([^()]*\)[^()]*)*\)/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** `day` minus `months`, as YYYY-MM-DD (day of the month kept: only compared as text). */
export function monthsBefore(day: string, months: number): string {
  const [y, m] = day.split('-').map(Number);
  const n = y * 12 + (m - 1) - months;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}${day.slice(7)}`;
}

/** Which acts are recent and which are the main ones for `cases` decisions. */
export function rankActs(acts: CitedAct[], cases: number, since: string): { recent: CitedAct[]; main: CitedAct[] } {
  const order = [...acts].sort((a, b) => b.cases - a.cases || (b.date ?? '').localeCompare(a.date ?? ''));
  const recent = order.filter((a) => (a.cases >= RECENT_CASES || a.bySupreme) && (a.date ?? '') >= since).slice(0, SHOWN_RECENT);
  const main = order
    .filter((a) => a.cases >= Math.max(MAIN_CASES, cases * MAIN_SHARE) && !recent.includes(a) && !PROCEDURE.test(a.title))
    .slice(0, SHOWN_MAIN);
  return { recent, main };
}

/** Acts of the supreme courts that the given court decisions refer to; `asOf` = the day the database is current as of. */
export function higherCourts(base: Base, found: { bank: string; id: number }[], asOf: string): HigherCourts {
  const until = performance.now() + TIME;
  const targets = new Map<string, Set<number>>();
  let cases = 0;
  for (const [n, h] of found.entries()) {
    if (performance.now() > until) break;
    const bank = base.bank(h.bank);
    if (!bank) continue;
    try {
      for (const l of outgoingLinks(base, bank, h.id)) {
        if (!l.targetBank || !ACT_BANKS.includes(l.targetBank)) continue;
        const key = `${l.targetBank}#${l.targetId}`;
        const known = targets.get(key);
        if (known) known.add(n);
        else targets.set(key, new Set([n]));
      }
      cases++;
    } catch {
      // a decision whose links cannot be read says nothing
    }
  }
  const acts = new Map<string, CitedAct & { by: Set<number> }>();
  for (const [key, by] of targets) {
    const bySupreme = [...by].some((n) => found[n].bank === ACT_BANKS[0]);
    if (by.size < RECENT_CASES && !bySupreme) continue;
    if (performance.now() > until) break;
    const [name, id] = key.split('#');
    const bank = base.bank(name);
    try {
      const card = bank?.card(Number(id));
      if (!bank || !card?.title || !SUPREME.test(card.title.slice(0, 200))) continue;
      const same = actKey(card.title);
      const known = acts.get(same);
      const merged = new Set([...(known?.by ?? []), ...by]);
      const act = { bank, id: Number(id), title: card.title, date: card.date, cases: merged.size, by: merged, bySupreme: bySupreme || known?.bySupreme };
      // The copy in ARB, and there the latest edition anybody refers to.
      const better = !known || (known.bank === bank ? act.id > known.id : ACT_BANKS.indexOf(name) < ACT_BANKS.indexOf(known.bank.name));
      acts.set(same, better ? act : { ...known, cases: merged.size, by: merged, bySupreme: act.bySupreme });
    } catch {
      // a card that cannot be read
    }
  }
  const list = [...acts.values()].map(({ by: _, ...act }) => act);
  return { cases, ...rankActs(list, cases, monthsBefore(asOf, RECENT_MONTHS)) };
}
