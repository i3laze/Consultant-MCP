/**
 * Questions and guides whose titles are close to a question in everyday words. A text search wants every word in one
 * document, and only thick books have them all; here most of the rare words in a title are enough.
 */
import type { Bank } from '../base/bank.js';
import { decodeKey, encodeKey, isWordKey } from '../index/keys.js';
import { indexOf } from './bankindex.js';
import { alternateForm, alternateStems, sameLexeme, stems } from './morph.js';
import { packDate } from './requisites.js';

export interface Similar {
  bank: Bank;
  id: number;
  score: number;
}

/** Banks of answers and guides with a question or a subject for a title. */
export const ANSWER_BANKS = /^(?:CJI|KGL|GRKO|GRKPP|PBI|PKBO|QUEST|KOR)$/;
const MAX_FORMS = 5000;
/** Titles whose cards are read to choose among them. */
const READ = 40;
/** Share of the weight of the words a title must hold. */
const ENOUGH = 0.4;
/** The same for a guide of «Азбука права»: its title names the subject alone ("Как взыскать алименты?"). */
const ENOUGH_FOR_GUIDE = 0.25;
/** Words of any question; they say nothing about the subject. */
export const COMMON = /^(?:ЧТО|КАК|ГДЕ|КОГДА|КТО|ПОЧЕМУ|ЗАЧЕМ|КУДА|ДЕЛАТЬ|СДЕЛАТЬ|МОЖНО|НУЖНО|НАДО|ЛИ|ЕСЛИ|ЕСТЬ|БЫТЬ|БЫЛ|БЫЛО|ИМЕЕТ|ИМЕЮ|ПРАВО|МЕНЯ|МНЕ|МОЙ|МОЯ|МОИ|ОНА|ОНИ|ЕГО|ЭТО|ЭТОТ|ДЛЯ|ПРИ|БЕЗ|ИЛИ|КАКОЙ|КАКИЕ|КАКАЯ|СКОЛЬКО)$/;
/** Titles longer than this tell a story, and hold many words by chance. */
const PLAIN_TITLE = 160;
const OLD_YEARS = 5;
const WORDS_OF_A_QUESTION = 10;

export function similarTitles(banks: Bank[], query: string, limit: number): Similar[] {
  const words = [...new Set(query.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{3,}/g) ?? [])].filter((w) => !COMMON.test(w));
  if (words.length < 2) return [];
  const lately = packDate(new Date(Date.now() - OLD_YEARS * 365 * 86_400_000).toISOString().slice(0, 10));
  const lastYear = packDate(new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10));
  const found: Similar[] = [];
  const guides: Similar[] = [];
  for (const bank of banks) {
    const idx = indexOf(bank);
    if (!idx.searchable) continue;
    const titles = idx.titleWords();
    const { dates, hidden, nonCurrent, notInForce } = idx.requisites();
    const documents = bank.documentCount();
    const scores = new Map<number, { score: number; words: number }>();
    const weights: number[] = [];
    for (const word of words) {
      const ids = new Set<number>();
      const wordStems = stems(word);
      const alternates = alternateStems(word, wordStems);
      const prefixes = new Set([wordStems[wordStems.length - 1] ?? word, ...alternates.map((a) => a.stem)]);
      for (const prefix of prefixes) {
        for (const k of titles.keysWithPrefix(encodeKey(prefix)!, MAX_FORMS)) {
          if (!isWordKey(k.key)) continue;
          const form = decodeKey(k.key);
          if (form === word || sameLexeme(word, form, wordStems) || alternateForm(form, alternates)) for (const id of titles.lookup(k.key).ids) ids.add(id);
        }
      }
      // A word no title has weighs as the rarest one.
      const weight = Math.log(documents / Math.max(1, ids.size));
      weights.push(Math.min(weight, 8));
      for (const id of ids) {
        const s = scores.get(id);
        if (s) [s.score, s.words] = [s.score + weight, s.words + 1];
        else scores.set(id, { score: weight, words: 1 });
      }
    }
    // Of a long story no title has most of the words: as many as a question has are enough.
    const whole = weights.sort((x, y) => y - x).slice(0, WORDS_OF_A_QUESTION).reduce((x, y) => x + y, 0);
    for (const [id, s] of scores) {
      if (s.score < whole * ENOUGH_FOR_GUIDE || hidden.has(id) || nonCurrent.has(id) || notInForce.has(id)) continue;
      // The guides are kept up to date, the answers next to them are years old.
      if (bank.name === 'CJI' && (dates[id] ?? 0) >= lastYear) guides.push({ bank, id, score: s.score });
      if (s.words < 2 || s.score < whole * ENOUGH) continue;
      found.push({ bank, id, score: s.score * ((dates[id] ?? 0) >= lately ? 1 : 0.7) });
    }
  }
  const top = (list: Similar[]): Similar[] => list.sort((x, y) => y.score - x.score).slice(0, READ);
  const best = top(guides);
  const known = new Set(best.map((s) => s.id));
  best.push(...top(found).filter((s) => s.bank.name !== 'CJI' || !known.has(s.id)));
  for (const s of best) {
    const title = s.bank.card(s.id).title ?? '';
    // A guide to the very situation before one more question.
    if (/^(?:Ситуация|Готовое решение|Типовая ситуация)/.test(title)) s.score *= 1.5;
    s.score *= Math.sqrt(PLAIN_TITLE / Math.max(PLAIN_TITLE, title.length));
  }
  return best.sort((x, y) => y.score - x.score).slice(0, limit);
}
