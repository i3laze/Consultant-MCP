// The acts and articles that consultations rest on, by their links: the way from the words of a user to the norm.
import type { Bank } from '../base/bank.js';
import type { Base } from '../base/base.js';
import { outline } from '../outline.js';
import { editions } from './editions.js';
import { outgoingLinks, paragraphOfLabel } from './links.js';

export interface CitedPlace {
  label: number;
  /** "Статья 71. Результат испытания при приеме на работу", or the beginning of the point. */
  text: string;
  paragraph: number;
}

export interface CitedAct {
  bank: Bank;
  /** The edition in force now. */
  id: number;
  /** How many of the consultations refer to it. */
  by: number;
  places: CitedPlace[];
}

/** Banks of norms: rulings and books are no norms. */
const OF_NORMS = new Set(['LAW', 'BELAW', 'MLAW', 'MOB', 'SPB', 'STR']);
/** Rulings and letters of the bank of acts. */
const NO_NORM = /^[<"]*(?:Постановление (?:Пленума|Президиума|Конституционного)|Обзор|\S*письмо|Определение|Решение|Информаци|Разъяснени|Справочная)/iu;
/** A reference to a whole code beside one to its article tells nothing. */
const WHOLE = 0.3;
/** Links looked at in one consultation. */
const MOST_LINKS = 80;
const TEXT_CHARS = 160;
/** An act with less than this share of the weight of the first one is named by the way. */
const WORTH = 0.35;

/** The first consultation is the closest to the question. */
const weightOfPlace = (k: number): number => 1 / (1 + 0.35 * k);

/** `from`: the consultations, the closest first; `within` limits a long one to its paragraphs. */
export function actsCited(base: Base, from: { bank: Bank; id: number }[], most: number, places: number, timeLimit: number): CitedAct[] {
  const until = performance.now() + timeLimit;
  interface Found {
    bank: Bank;
    id: number;
    score: number;
    by: Set<number>;
    labels: Map<number, number>;
  }
  const found = new Map<string, Found>();
  const present = new Map<string, number | null>();
  /** The edition in force; null for an act that is not in force or is no norm. */
  const nowOf = (bank: Bank, target: number): number | null => {
    const key = `${bank.name}/${target}`;
    let id = present.get(key);
    if (id === undefined) {
      try {
        const chain = editions(bank, target);
        id = chain.status === 'in force' || chain.status === 'unknown' ? (chain.inForceId ?? chain.currentId ?? target) : null;
        if (id !== null && NO_NORM.test(bank.card(id).title ?? '')) id = null;
      } catch {
        id = null;
      }
      present.set(key, id);
    }
    return id;
  };
  from.forEach(({ bank, id }, k) => {
    const own = new Map<string, { bank: Bank; id: number; labels: Map<number, number>; links: number }>();
    let looked = 0;
    try {
      for (const link of outgoingLinks(base, bank, id)) {
        if (performance.now() > until || looked >= MOST_LINKS) break;
        if (!link.inText || !link.targetBank || !OF_NORMS.has(link.targetBank)) continue;
        looked++;
        const target = base.bank(link.targetBank);
        const now = target && !target.problem() ? nowOf(target, link.targetId) : null;
        if (now === null) continue;
        const key = `${link.targetBank}/${now}`;
        const act = own.get(key) ?? { bank: target!, id: now, labels: new Map<number, number>(), links: 0 };
        act.links += link.targetLabel === null ? WHOLE : 1;
        if (link.targetLabel !== null) act.labels.set(link.targetLabel, (act.labels.get(link.targetLabel) ?? 0) + 1);
        own.set(key, act);
      }
    } catch {
      return; // a consultation that cannot be read cites nothing
    }
    const all = [...own.values()].reduce((n, a) => n + a.links, 0);
    for (const [key, a] of own) {
      const act = found.get(key) ?? { bank: a.bank, id: a.id, score: 0, by: new Set<number>(), labels: new Map<number, number>() };
      // The norm the answer turns on is referred to again and again.
      act.score += weightOfPlace(k) * (0.5 + a.links / all);
      act.by.add(k);
      for (const [label, n] of a.labels) act.labels.set(label, (act.labels.get(label) ?? 0) + (weightOfPlace(k) * n) / a.links);
      found.set(key, act);
    }
  });
  const best = [...found.values()].sort((x, y) => y.score - x.score);
  return best
    .filter((a) => a.score >= best[0].score * WORTH)
    .slice(0, most)
    .map((a) => ({ bank: a.bank, id: a.id, by: a.by.size, places: performance.now() > until ? [] : placesOf(a.bank, a.id, a.labels, places) }));
}

/** The articles the labels stand in, the most cited first; points of an act without articles. */
function placesOf(bank: Bank, id: number, labels: Map<number, number>, most: number): CitedPlace[] {
  if (!labels.size) return [];
  try {
    const paragraphs = bank.paragraphs(id);
    const articles = outline(paragraphs).filter((h) => h.unit === 'article');
    const out = new Map<number, CitedPlace & { score: number }>();
    for (const [label, score] of labels) {
      const at = paragraphOfLabel(bank, id, label);
      if (at === null) continue;
      const heading = articles.findLast((h) => h.paragraph <= at);
      const paragraph = heading?.paragraph ?? at;
      const known = out.get(paragraph);
      if (known) known.score += score;
      else out.set(paragraph, { label, paragraph, score, text: cut((heading?.text ?? paragraphs[at]).trim()) });
    }
    return [...out.values()].sort((x, y) => y.score - x.score || x.paragraph - y.paragraph).slice(0, most).map(({ score: _score, ...p }) => p);
  } catch {
    return [];
  }
}

const cut = (s: string): string => (s.length > TEXT_CHARS ? `${s.slice(0, TEXT_CHARS).replace(/\s+\S*$/, '')} …` : s);
