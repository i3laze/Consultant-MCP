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
/** Acts whose articles are compared with the question. */
const COMPARED = 7;
/** What an act weighs whose articles say nothing of the question: the consultation may be about something else, or refer by the way. */
const UNFIT = 0.15;
/** An act of one consultation only has to have so much of the question in an article. */
const FIT_ALONE = 0.4;
/** One of several consultations, so much of it. */
const FIT_OF_SEVERAL = 0.2;
/** What the text of an article counts beside its heading. */
const IN_TEXT = 0.6;
/** Paragraphs of an article that are looked through. */
const LOOKED_THROUGH = 120;

/** Words of questions that tell nothing of the subject. */
const EMPTY_WORD = /^(?:(?:можно|сколько|долж(?:ен|на|но|ны)|надо|если|чтобы|как(?:ой|ая|ое|ие|ую|ого|им|их)|через|после|перед|могу|может|могут|меня|тебя|себя|него|будет|будут|теперь|есть|этого|того|стать[яиюе]|порядок|прав[аоу]?|дела(?:ть|ю|ет)|куда|когда|почему|такое|такой|только|очень|либо|нуж(?:ен|на|но|ны)|закон(?:а|у|ом|е|ы)?)$|российск|федерац|котор)/u;
/** Abbreviations of questions as the acts write them out. */
const WRITTEN_OUT: Record<string, string> = {
  НДС: 'добавленную', НДФЛ: 'доходы физических', УСН: 'упрощенная', ПСН: 'патентная', НПД: 'профессиональный', ДТП: 'дорожно транспортное', МРОТ: 'минимальный размер оплаты', ОМС: 'обязательное медицинское страхование', СНТ: 'садоводческое',
};
/** "Статья 312 УК РФ мне разъяснена и понятна": a line that begins like the heading of an article and is none. */
export const isArticleHeading = (line: string): boolean => /^\s*Статья\s+\d/iu.test(line) && !/^\s*Статья\s+\d+(?:[.-]\d+)*\s+(?:(?:[А-Я]{2,3}|КоАП)\s+(?:РФ|Росс)|(?:Федеральн|Закон|Конституц)\p{L}*\s)/u.test(line);
/** «испытательный» and «испытания»: letters that forms and near words have in common. */
const STEM = 6;
/** The beginnings of the words that tell the subject of a question. */
export function subjectOf(text: string): string[] {
  // An abbreviation is told by its capitals; a text all in capitals has none.
  const capitals = /\p{Ll}/u.test(text);
  const written = text.replace(/(?<!\p{L})\p{Lu}{3,4}(?!\p{L})/gu, (w) => WRITTEN_OUT[w] ?? w);
  const words = (written.match(/(?<!\p{L})\p{Lu}{3}(?!\p{L})|\p{L}{4,}/gu) ?? []).filter((w) => w.length > 3 || capitals).map((w) => w.toLowerCase().replace(/ё/g, 'е'));
  return [...new Set(words.filter((w) => !EMPTY_WORD.test(w)).map((w) => w.slice(0, Math.min(STEM, Math.max(w.length < 4 ? 3 : 4, w.length - 3)))))];
}
/** The share of the subject a heading and the text below it have. */
export function fitOf(subjects: string[][], heading: string, text: string): number {
  const low = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');
  const [head, body] = [low(heading), low(text)];
  // At the start of a word: «став» is not in «представитель».
  const holds = (where: string, stem: string): boolean => {
    for (let at = where.indexOf(stem); at >= 0; at = where.indexOf(stem, at + 1)) if (!at || !/\p{L}/u.test(where[at - 1])) return true;
    return false;
  };
  return Math.max(0, ...subjects.map((stems) => stems.reduce((n, s) => n + (holds(head, s) ? 1 : holds(body, s) ? IN_TEXT : 0), 0) / stems.length));
}

/** The first consultation is the closest to the question. */
const weightOfPlace = (k: number): number => 1 / (1 + 0.35 * k);

/** `from`: the consultations, the closest first; `about`: the question in its wordings, which the articles are compared with. */
export function actsCited(base: Base, from: { bank: Bank; id: number }[], about: string[], most: number, places: number, timeLimit: number): CitedAct[] {
  const subjects = about.map(subjectOf).filter((s) => s.length > 1);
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
  const best = [...found.values()]
    .sort((x, y) => y.score - x.score)
    .slice(0, COMPARED)
    .map((a) => {
      const late = performance.now() > until;
      const own = late ? [] : placesOf(a.bank, a.id, a.labels, subjects);
      // Not compared for want of time: neither praised nor dropped, when several consultations name it.
      const fit = late ? (a.by.size > 1 ? FIT_OF_SEVERAL : 0) : Math.max(0, ...own.map((p) => p.fit));
      return { ...a, places: own, fit, score: a.score * (subjects.length ? UNFIT + fit : 1) };
    })
    .filter((a) => !subjects.length || a.fit >= (a.by.size > 1 ? FIT_OF_SEVERAL : FIT_ALONE))
    .sort((x, y) => y.score - x.score);
  return best
    .filter((a) => a.score >= best[0].score * WORTH)
    .slice(0, most)
    .map((a) => ({ bank: a.bank, id: a.id, by: a.by.size, places: a.places.slice(0, places).map(({ score: _score, fit: _fit, ...p }) => p) }));
}

/** The articles the labels stand in, those on the subject and the most cited first; points of an act without articles. */
function placesOf(bank: Bank, id: number, labels: Map<number, number>, subjects: string[][]): (CitedPlace & { score: number; fit: number })[] {
  if (!labels.size) return [];
  try {
    const paragraphs = bank.paragraphs(id);
    const articles = outline(paragraphs).filter((h) => h.unit === 'article');
    const out = new Map<number, CitedPlace & { score: number; fit: number }>();
    for (const [label, score] of labels) {
      const at = paragraphOfLabel(bank, id, label);
      if (at === null) continue;
      const h = articles.findLastIndex((a) => a.paragraph <= at);
      const heading = articles[h];
      const paragraph = heading?.paragraph ?? at;
      const known = out.get(paragraph);
      if (known) known.score += score;
      else {
        const text = (heading?.text ?? paragraphs[at]).trim();
        const end = Math.min(articles[h + 1]?.paragraph ?? Infinity, paragraph + LOOKED_THROUGH);
        const fit = subjects.length ? fitOf(subjects, text, heading ? paragraphs.slice(paragraph + 1, end).join('\n') : '') : 0;
        out.set(paragraph, { label, paragraph, score, fit, text: cut(text) });
      }
    }
    const weight = (p: { score: number; fit: number }): number => p.score * (subjects.length ? UNFIT + p.fit : 1);
    return [...out.values()].sort((x, y) => weight(y) - weight(x) || x.paragraph - y.paragraph);
  } catch {
    return [];
  }
}

const cut = (s: string): string => (s.length > TEXT_CHARS ? `${s.slice(0, TEXT_CHARS).replace(/\s+\S*$/, '')} …` : s);
