/**
 * Articles of codes and laws whose headings are close to a question. The text search wants every word in one document
 * and brings thick books; the heading of the right article often holds most of the words ("Размер алиментов, взыскиваемых ...").
 *
 * NX3 / RX3 field 243: the words of the contents of every document, laid out as the text index. A position is
 * (place << 5) | level of the heading; the words of one heading stand close together.
 */
import type { Bank } from '../base/bank.js';
import { contentsOf } from '../index/annotations.js';
import { DeltaIndex } from '../index/delta.js';
import { decodeKey, encodeKey, isWordKey } from '../index/keys.js';
import { PostingIndex } from '../index/postings.js';
import { indexOf } from './bankindex.js';
import { alternateForm, alternateStems, sameLexeme, stems } from './morph.js';
import { COMMON } from './similar.js';

export interface HeadingHit {
  id: number;
  paragraph: number;
  text: string;
  score: number;
}

const F_CONTENTS_WORDS = 243;
const MAX_FORMS = 3000;
/** Words farther apart belong to different headings. */
const ONE_HEADING = 60;
/** Weight a word can have at most in the whole: that of one no heading has. */
const TOP_WEIGHT = 9;
/** Share of the weight of the words a heading must hold, and how many of them: one common word is chance ("задержка" of a ship). */
const ENOUGH = 0.45;
const WORDS_ENOUGH = 2;
/** Documents whose cards are read, and laws whose contents are read. */
const CARDS = 400;
const ACTS = 15;
const PLAIN_HEADING = 9;
const LAW_KINDS = /^(?:Кодекс|Закон|Федеральный|Конституция)/i;

/** Words of speech that no law has, in the words of the law. */
const IN_LAW: [RegExp, string][] = [
  [/^ЗАРПЛАТ/, 'ЗАРАБОТНОЙ ПЛАТЫ'],
  [/^(?:РАЗВОД(?:А|Е|ОМ|У)?|РАЗВЕСТИСЬ|РАЗВОДИТЬСЯ)$/, 'РАСТОРЖЕНИЕ БРАКА'],
];

const indexes = new WeakMap<Bank, { main: PostingIndex; delta?: DeltaIndex }>();
function contentsWords(bank: Bank): { main: PostingIndex; delta?: DeltaIndex } | undefined {
  if (!bank.hasFile('NX3') || !bank.hasFile('NX1')) return undefined;
  let found = indexes.get(bank);
  if (!found) {
    found = { main: PostingIndex.open(bank.file('NX3'), F_CONTENTS_WORDS), ...(bank.hasFile('RX3') ? { delta: DeltaIndex.open(bank.file('RX3'), F_CONTENTS_WORDS) } : {}) };
    indexes.set(bank, found);
  }
  return found;
}

/** The words of a question that a heading may hold; "статья" is in every one. */
export function headingWords(query: string): string[] {
  const words = (query.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{3,}/g) ?? []).filter((w) => !COMMON.test(w) && !/^СТАТ(?:ЬЯ|ЬИ|ЬЕ|ЬЮ|ЕЙ)$/.test(w));
  return [...new Set(words.flatMap((w) => IN_LAW.find(([re]) => re.test(w))?.[1].split(' ') ?? [w]))];
}

/** Whether a form is one of the word, for one word asked many times. */
function matcher(word: string): { prefixes: string[]; same: (form: string) => boolean } {
  const wordStems = stems(word);
  const alternates = alternateStems(word, wordStems);
  return {
    prefixes: [...new Set([wordStems[wordStems.length - 1] ?? word, ...alternates.map((a) => a.stem)])],
    same: (form) => form === word || sameLexeme(word, form, wordStems) || alternateForm(form, alternates),
  };
}

/** Articles of the laws in force by the words of their headings, the closest first. */
export function headingsLike(bank: Bank, query: string, limit: number): HeadingHit[] {
  const words = headingWords(query).map(matcher);
  const index = words.length >= WORDS_ENOUGH ? contentsWords(bank) : undefined;
  if (!index) return [];
  const { notInForce, nonCurrent, hidden } = indexOf(bank).requisites();
  const wanted = (id: number): boolean => !notInForce.has(id) && !nonCurrent.has(id) && !hidden.has(id);
  const places = new Map<number, [number, number][]>();
  const weights = words.map(({ prefixes, same }, n) => {
    const keys = new Map<string, Buffer>();
    for (const prefix of prefixes) {
      const from = encodeKey(prefix);
      if (!from) continue;
      for (const list of [index.main.keysWithPrefix(from, MAX_FORMS), index.delta?.keysWithPrefix(from, MAX_FORMS) ?? []]) {
        for (const k of list) if (isWordKey(k.key) && same(decodeKey(k.key))) keys.set(decodeKey(k.key), k.key);
      }
    }
    const documents = new Set<number>();
    for (const key of keys.values()) {
      const main = index.main.lookup(key, true, wanted);
      const p = index.delta ? index.delta.overlay(main, key, wanted) : main;
      p.ids.forEach((id, i) => {
        documents.add(id);
        let at = places.get(id);
        if (!at) places.set(id, (at = []));
        for (const x of p.positions![i]) at.push([Math.floor(x / 32), n]);
      });
    }
    return Math.log(bank.documentCount() / Math.max(1, documents.size));
  });
  const whole = weights.reduce((sum, w) => sum + Math.min(w, TOP_WEIGHT), 0);
  const weigh = (seen: Set<number>): number => (seen.size < WORDS_ENOUGH ? 0 : [...seen].reduce((sum, n) => sum + weights[n], 0));

  const documents: { id: number; score: number }[] = [];
  for (const [id, at] of places) {
    at.sort((a, b) => a[0] - b[0]);
    let best = 0;
    for (let i = 0; i < at.length; ) {
      const seen = new Set<number>();
      let j = i;
      for (; j < at.length && (j === i || at[j][0] - at[j - 1][0] < ONE_HEADING); j++) seen.add(at[j][1]);
      best = Math.max(best, weigh(seen));
      i = j;
    }
    if (best >= whole * ENOUGH) documents.push({ id, score: best });
  }
  documents.sort((a, b) => b.score - a.score);

  const out: HeadingHit[] = [];
  let acts = 0;
  for (const { id } of documents.slice(0, CARDS)) {
    if (acts === ACTS) break;
    const card = bank.card(id);
    if (!card.kind.some((k) => LAW_KINDS.test(k.trim())) || /внесении изменени/i.test(card.title ?? '')) continue;
    acts++;
    const code = card.kind.some((k) => /^Кодекс/i.test(k.trim())) ? 1.15 : 1;
    for (const h of contentsOf(bank, id)) {
      if (!/^Статья \d/.test(h.text)) continue;
      const own = [...new Set(h.text.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{3,}/g) ?? [])];
      const score = weigh(new Set(words.flatMap((w, n) => (own.some(w.same) ? [n] : []))));
      if (score >= whole * ENOUGH) out.push({ id, paragraph: h.paragraph, text: h.text, score: score * code * Math.sqrt(PLAIN_HEADING / Math.max(PLAIN_HEADING, own.length)) });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
