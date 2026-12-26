/**
 * Norms that changed after a consultation was written. No field of the databases tells it: the links of the consultation
 * lead to paragraphs of acts, and the text in force on its day is compared with the present one.
 */
import type { Bank } from '../base/bank.js';
import type { Base } from '../base/base.js';
import { outline, type Heading } from '../outline.js';
import { editions } from './editions.js';
import { outgoingLinks, paragraphOfLabel } from './links.js';

export interface ChangedNorm {
  bank: Bank;
  /** The edition in force now. */
  id: number;
  /** "Статья 223.2". */
  article: string;
  /** Paragraph of the edition in force that the consultation refers to. */
  paragraph: number;
  label: number;
  /** Day of the latest act that amended this very place, after the consultation; "" when its notes name none. */
  amended: string;
  /** First day of the present text of the place: a law of July may work from September of the next year. */
  from?: string;
  /** The article or chapter lost force, or the paragraph is not there any more. */
  gone?: 'article' | 'paragraph';
  /** The act as a whole lost force after the consultation: the last day, and what the database says of it. */
  ended?: { last: string; reason: string | null };
}

interface Act {
  id: number;
  paragraphs: string[];
  articles: Heading[];
}

/** "(в ред. Федерального закона от 04.08.2023 N 474-ФЗ)", "(п. 5 введен ...)": a note, not the text. */
const NOTE = /^\s*\(.*(?:в ред|введен)/;
/** "Статья 55.1. Утратила силу. - ..." */
const REPEALED = /^\s*(?:Статья\s+[\d.-]+\.?\s*)?(?:Утратил[аи]?|Исключен[аы]?)(?:\s+силу)?(?!\p{L})/iu;
const NOTE_OR_REPEAL = /^\s*\(.*(?:в ред|введен)|утратил/;
const DAY = /от (\d\d)\.(\d\d)\.(\d{4})/g;
/** Texts of acts kept while several consultations are looked at: they refer to the same codes. */
const KEPT_ACTS = 6;
/** A book refers to hundreds of norms. */
const MOST_LINKS = 60;
/** A law adopted before the consultation may have come into force after it: notes of this many days before are looked at too. */
const ADOPTED_BEFORE = 730;
const daysBefore = (day: string, days: number): string => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

/** "2.", "4)", "4.1)", "а)": the number of a part or a point. */
const NUMBERED = /^\s*(?:\d+(?:[.-]\d+)*([.)])|[а-я](\)))\s/;
/** How deep a numbered paragraph stands: a part "2.", a point "4)", a letter "а)". */
const depthOf = (text: string): number => {
  const m = NUMBERED.exec(text);
  return !m ? 0 : m[2] ? 3 : m[1] === ')' ? 2 : 1;
};

/** End of what a paragraph leads: a part or point with all below it, "...:" with its list, and the notes after it. */
export function endOfPlace(paragraphs: string[], at: number, end: number): number {
  const depth = depthOf(paragraphs[at]);
  let to = at + 1;
  if (depth) while (to < end && !(depthOf(paragraphs[to]) && depthOf(paragraphs[to]) <= depth)) to++;
  else if (/:\s*$/.test(paragraphs[at])) {
    // A list without numbers ends with the first paragraph that does not end with ";".
    let last = false;
    for (; to < end && !depthOf(paragraphs[to]); to++) {
      if (NOTE.test(paragraphs[to]) || !paragraphs[to].trim()) continue;
      if (last) break;
      last = !/;\s*$/.test(paragraphs[to]);
    }
    if (to < end && depthOf(paragraphs[to]) > 1) for (const first = depthOf(paragraphs[to]); to < end && !(depthOf(paragraphs[to]) && depthOf(paragraphs[to]) < first); to++);
  } else while (to < end && (NOTE.test(paragraphs[to]) || !paragraphs[to].trim())) to++;
  return to;
}

const essence = (text: string): string => (NOTE.test(text) ? '' : text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''));

/** Looks at consultations one after another; make a new one for every answer. */
export class NormChecker {
  private readonly acts = new Map<number, Act | null>();
  private readonly inForce = new Map<string, number | null>();
  private readonly ends = new Map<string, { id: number; last: string; reason: string | null } | null>();
  private readonly deadline: number;
  private readonly law: Bank | undefined;
  /** Norms the last consultation refers to, by links. */
  looked = 0;
  /** Whether the time was over before all links of the last consultation were looked at. */
  ranOut = false;
  /** Whether links of the last consultation were left out, for want of time or as too many. */
  partly = false;

  constructor(
    private readonly base: Base,
    timeLimit: number,
  ) {
    this.deadline = performance.now() + timeLimit;
    this.law = base.bank('LAW');
  }

  /** `within`: of a book only the norms these paragraphs refer to. The norms of a consultation that changed since; only a changed paragraph itself or an article referred to as a whole. */
  changedSince(bank: Bank, id: number, within?: [number, number]): ChangedNorm[] {
    this.ranOut = false;
    this.partly = false;
    const law = this.law;
    const day = bank.card(id).date;
    if (!law || law.problem() || !day) return [];
    const out = new Map<string, ChangedNorm>();
    /** How far from the middle of the place asked about a norm is referred to. */
    const away = new Map<string, number>();
    const middle = within ? (within[0] + within[1]) / 2 : 0;
    const seen = new Set<string>();
    for (const link of outgoingLinks(this.base, bank, id, { resolve: true })) {
      if (seen.size >= MOST_LINKS) {
        this.partly = true;
        break;
      }
      if (performance.now() > this.deadline) {
        this.partly = true;
        this.ranOut = true;
        break;
      }
      if (link.targetBank !== 'LAW' || link.targetLabel === null || !link.inText) continue;
      if (within && (link.paragraph === null || link.paragraph < within[0] || link.paragraph > within[1])) continue;
      const key = `${link.targetId}#${link.targetLabel}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const far = Math.abs((link.paragraph ?? middle) - middle);
      const note = (k: string): void => void away.set(k, Math.min(far, away.get(k) ?? far));
      const ended = this.endedSince(link.targetId, day);
      if (ended && !out.has(`${ended.id}`)) out.set(`${ended.id}`, { bank: law, id: ended.id, article: '', paragraph: 0, label: link.targetLabel, amended: '', ended });
      if (ended) {
        note(`${ended.id}`);
        continue;
      }
      const now = this.edition(link.targetId);
      const place = now && this.article(now, link.targetLabel);
      const lost = now && this.lost(link.targetId, link.targetLabel, day, now);
      if (lost) {
        note(`${now.id}#${lost.number}`);
        const old = out.get(`${now.id}#${lost.number}`);
        if (!old || (lost.gone === 'article' && old.gone !== 'article')) out.set(`${now.id}#${lost.number}`, { bank: law, id: now.id, article: `Статья ${lost.number}`, paragraph: lost.at, label: link.targetLabel, amended: '', gone: lost.gone });
        continue;
      }
      // Of several places of one article the one whose notes give the day.
      const known = now && place && out.get(`${now.id}#${place.number}`);
      if (!now || !place || known?.amended) continue;
      if (latestNote(now.paragraphs.slice(place.from, place.to)) <= daysBefore(day, ADOPTED_BEFORE) || !this.textChanged(link.targetId, link.targetLabel, day, now)) continue;
      const noted = this.noted(now, link.targetLabel);
      const before = this.edition(link.targetId, day);
      const amended = noted > day || (before && noted > this.noted(before, link.targetLabel)) ? noted : '';
      if (known && !amended) continue;
      note(`${now.id}#${place.number}`);
      out.set(`${now.id}#${place.number}`, { bank: law, id: now.id, article: `Статья ${place.number}`, paragraph: place.at, label: link.targetLabel, amended });
    }
    this.looked = seen.size;
    // What is no longer in force goes first.
    const rank = (n: ChangedNorm): number => (n.ended || n.gone === 'article' ? 0 : 1);
    if (!within) return [...out.values()].sort((a, b) => rank(a) - rank(b));
    // Of a place in a book the norms of that very paragraph go first.
    return [...out].sort(([k, a], [m, b]) => (away.get(k) ?? 0) - (away.get(m) ?? 0) || rank(a) - rank(b)).map(([, n]) => n);
  }

  /** A place the act had on the day and has no more: the whole article repealed, or the paragraph taken out of it. */
  private lost(target: number, label: number, day: string, now: Act): { number: string; at: number; gone: 'article' | 'paragraph' } | undefined {
    const here = this.article(now, label);
    const repealed = (from: number, to: number): boolean => now.paragraphs.slice(from, Math.min(to, from + 3)).some((p) => REPEALED.test(p));
    // The articles of a repealed chapter lead to its heading.
    if (here && !(here.at === here.from && repealed(here.from, here.to)) && !/^\s*(?:Глава|Раздел|§)/i.test(now.paragraphs[here.at])) return undefined;
    const then = this.edition(target, day);
    const was = then && then.id !== now.id ? this.article(then, label) : undefined;
    if (!was || then!.paragraphs.slice(was.from, was.from + 3).some((p) => REPEALED.test(p))) return undefined;
    const i = now.articles.findIndex((h) => h.number === was.number);
    if (i < 0) return { number: was.number, at: 0, gone: 'article' };
    const [from, to] = [now.articles[i].paragraph, now.articles[i + 1]?.paragraph ?? now.paragraphs.length];
    if (repealed(from, to)) return { number: was.number, at: from, gone: 'article' };
    // The label alone may be lost while the words stand.
    const words = essence(then!.paragraphs[was.at]);
    if (!words || now.paragraphs.slice(from, to).some((p) => essence(p) === words)) return undefined;
    return { number: was.number, at: from, gone: 'paragraph' };
  }

  /** The day the place got its present text; undefined when there is no time to look. */
  changedFrom(norm: ChangedNorm, bank: Bank, id: number): string | undefined {
    const day = bank.card(id).date;
    const now = this.edition(norm.id);
    if (!day || !now) return undefined;
    try {
      const chain = editions(this.law!, norm.id).editions;
      const end = chain.find((e) => e.id === now.id)?.from;
      if (!end) return undefined;
      const between = chain.filter((e) => e.from && e.from > day && e.from <= end).sort((x, y) => x.from!.localeCompare(y.from!));
      const present = this.textOf(now, norm.label);
      let [lo, hi] = [0, between.length - 1];
      while (lo < hi) {
        if (performance.now() > this.deadline) return undefined;
        const mid = (lo + hi) >> 1;
        const act = between[mid].id === now.id ? now : this.read(between[mid].id);
        if (act && this.textOf(act, norm.label) === present) hi = mid;
        else lo = mid + 1;
      }
      return between[lo]?.from ?? undefined;
    } catch {
      return undefined;
    }
  }

  /** An act that was in force on a day and is not in force any more. */
  private endedSince(target: number, day: string): { id: number; last: string; reason: string | null } | undefined {
    const key = `${target}@ended`;
    let found = this.ends.get(key);
    if (found === undefined) {
      found = null;
      try {
        const chain = editions(this.law!, target);
        const id = chain.currentId ?? null;
        const last = id === null ? null : chain.editions.find((e) => e.id === id)?.to;
        if (chain.inForceId === null && id !== null && last && chain.status === 'no longer in force') found = { id, last, reason: this.law!.card(id).statusReason ?? null };
      } catch {
        // nothing is said about it
      }
      this.ends.set(key, found);
    }
    return found && found.last >= day ? found : undefined;
  }

  /** The latest act named by the notes of the place. */
  private noted(act: Act, label: number): string {
    const place = this.article(act, label);
    return place ? latestNote(act.paragraphs.slice(place.at, place.at === place.from ? place.to : endOfPlace(act.paragraphs, place.at, place.to))) : '';
  }

  /** What a reference to the label means: the paragraph with all below it, or the whole article for its heading. */
  private textOf(act: Act, label: number): string | undefined {
    const place = this.article(act, label);
    return place && act.paragraphs.slice(place.at, place.at === place.from ? place.to : endOfPlace(act.paragraphs, place.at, place.to)).map(essence).join('');
  }

  private textChanged(target: number, label: number, day: string, now: Act): boolean {
    const then = this.edition(target, day);
    if (!then || then.id === now.id) return false;
    const [a, b] = [this.article(then, label), this.article(now, label)];
    if (!a || !b) return false;
    const text = (act: Act, from: number, to: number): string => act.paragraphs.slice(from, to).map(essence).join('');
    // A reference to the heading is one to the whole article.
    if (a.at === a.from) return text(then, a.from, a.to) !== text(now, b.from, b.to);
    return text(then, a.at, endOfPlace(then.paragraphs, a.at, a.to)) !== text(now, b.at, endOfPlace(now.paragraphs, b.at, b.to));
  }

  /** The edition in force now or on a day; undefined for an act without articles. */
  private edition(target: number, day?: string): Act | undefined {
    const key = `${target}@${day ?? ''}`;
    let id = this.inForce.get(key);
    if (id === undefined) {
      try {
        const chain = editions(this.law!, target, day);
        id = chain.inForceId ?? (day ? null : (chain.currentId ?? null));
      } catch {
        id = null;
      }
      this.inForce.set(key, id);
    }
    return id === null ? undefined : this.read(id);
  }

  private read(id: number): Act | undefined {
    let act = this.acts.get(id);
    if (act === undefined) {
      try {
        const paragraphs = this.law!.paragraphs(id);
        const articles = outline(paragraphs).filter((h) => h.unit === 'article');
        act = articles.length ? { id, paragraphs, articles } : null;
      } catch {
        act = null;
      }
    } else this.acts.delete(id);
    this.acts.set(id, act);
    if (this.acts.size > KEPT_ACTS) this.acts.delete(this.acts.keys().next().value!);
    return act ?? undefined;
  }

  private article(act: Act, label: number): { number: string; from: number; to: number; at: number } | undefined {
    const at = paragraphOfLabel(this.law!, act.id, label);
    if (at === null) return undefined;
    const i = act.articles.findLastIndex((h) => h.paragraph <= at);
    if (i < 0) return undefined;
    return { number: act.articles[i].number, from: act.articles[i].paragraph, to: act.articles[i + 1]?.paragraph ?? act.paragraphs.length, at };
  }
}

/** Day of the latest amending act that the notes of an article name: "2023-08-04", or "". */
export function latestNote(paragraphs: string[]): string {
  let latest = '';
  for (const p of paragraphs) {
    if (!NOTE_OR_REPEAL.test(p)) continue;
    for (const [, d, m, y] of p.matchAll(DAY)) if (`${y}-${m}-${d}` > latest) latest = `${y}-${m}-${d}`;
  }
  return latest;
}
