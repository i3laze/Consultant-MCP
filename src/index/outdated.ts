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
  /** Day of the latest act that amended the article, after the consultation. */
  amended: string;
}

interface Act {
  id: number;
  paragraphs: string[];
  articles: Heading[];
}

/** "(в ред. Федерального закона от 04.08.2023 N 474-ФЗ)", "(п. 5 введен ...)": a note, not the text. */
const NOTE = /^\s*\(.*(?:в ред|введен)/;
const NOTE_OR_REPEAL = /^\s*\(.*(?:в ред|введен)|утратил/;
const DAY = /от (\d\d)\.(\d\d)\.(\d{4})/g;
/** Texts of acts kept while several consultations are looked at: they refer to the same codes. */
const KEPT_ACTS = 6;
/** A book refers to hundreds of norms. */
const MOST_LINKS = 60;

const essence = (text: string): string => (NOTE.test(text) ? '' : text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''));

/** Looks at consultations one after another; make a new one for every answer. */
export class NormChecker {
  private readonly acts = new Map<number, Act | null>();
  private readonly inForce = new Map<string, number | null>();
  private readonly deadline: number;
  private readonly law: Bank | undefined;

  constructor(
    private readonly base: Base,
    timeLimit: number,
  ) {
    this.deadline = performance.now() + timeLimit;
    this.law = base.bank('LAW');
  }

  /** The norms of a consultation that changed since; only a changed paragraph itself or an article referred to as a whole. */
  changedSince(bank: Bank, id: number): ChangedNorm[] {
    const law = this.law;
    const day = bank.card(id).date;
    if (!law || law.problem() || !day) return [];
    const out = new Map<string, ChangedNorm>();
    const seen = new Set<string>();
    for (const link of outgoingLinks(this.base, bank, id, { resolve: true })) {
      if (performance.now() > this.deadline || seen.size >= MOST_LINKS) break;
      if (link.targetBank !== 'LAW' || link.targetLabel === null || !link.inText) continue;
      const key = `${link.targetId}#${link.targetLabel}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const now = this.edition(link.targetId);
      const place = now && this.article(now, link.targetLabel);
      if (!now || !place || out.has(`${now.id}#${place.number}`)) continue;
      const amended = latestNote(now.paragraphs.slice(place.from, place.to));
      if (amended <= day || !this.textChanged(link.targetId, link.targetLabel, day, now)) continue;
      out.set(`${now.id}#${place.number}`, { bank: law, id: now.id, article: `Статья ${place.number}`, paragraph: place.at, label: link.targetLabel, amended });
    }
    return [...out.values()];
  }

  private textChanged(target: number, label: number, day: string, now: Act): boolean {
    const then = this.edition(target, day);
    if (!then || then.id === now.id) return false;
    const [a, b] = [this.article(then, label), this.article(now, label)];
    if (!a || !b) return false;
    const text = (act: Act, from: number, to: number): string => act.paragraphs.slice(from, to).map(essence).join('');
    // A reference to the heading is one to the whole article.
    if (a.at === a.from) return text(then, a.from, a.to) !== text(now, b.from, b.to);
    return essence(then.paragraphs[a.at]) !== essence(now.paragraphs[b.at]);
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
    if (id === null) return undefined;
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
