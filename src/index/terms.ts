/**
 * Terms with the acts that define them: a dictionary the editors keep in the bank LAW (NX1 field 72, 53,000 terms).
 *
 * It names the acts, not the paragraph, and not every act that defines a term is there. It is read from the disk on
 * every call (0.5 s): kept in memory it would take 70 MB for a question asked now and then.
 */
import type { Bank } from '../base/bank.js';
import { DataFile } from '../format/file.js';
import { wordMatcher, wordsOf } from './rubricator.js';
import { stringEntries } from './strings.js';

const F_TERM = 72;

export interface Term {
  name: string;
  ids: number[];
}

type Matcher = (word: string) => boolean;

/** Words of the law whose plural has another stem: [singular, plural]. */
const IRREGULAR = [
  [/^СУДН(О|А|У|ОМ|Е)$/, /^СУД(А|ОВ|АМ|АМИ|АХ)$/],
  [/^РЕБЕН(ОК|КА|КУ|КОМ|КЕ)$/, /^ДЕТ(И|ЕЙ|ЯМ|ЬМИ|ЯХ)$/],
  [/^ЧЕЛОВЕК(А|У|ОМ|Е)?$/, /^ЛЮД(И|ЕЙ|ЯМ|ЬМИ|ЯХ)$/],
];

function formsOf(word: string): Matcher {
  const regular = wordMatcher(word);
  const pair = IRREGULAR.find((forms) => forms.some((f) => f.test(word)));
  return pair ? (w) => pair.some((f) => f.test(w)) : regular;
}

/** Whether every matcher has a word of its own. */
function covers(words: string[], matchers: Matcher[]): boolean {
  const free = [...words];
  return matchers.every((m) => {
    const k = free.findIndex(m);
    if (k < 0) return false;
    free.splice(k, 1);
    return true;
  });
}

/** Terms that hold all the words, in any form and order; those of these words alone first, then the shorter ones. */
export function pickTerms(entries: Iterable<{ value: string; ids: number[] }>, text: string): { exact: Term[]; others: Term[] } {
  const matchers = wordsOf(text).map(formsOf);
  const found = new Map<string, Set<number>>();
  if (!matchers.length) return { exact: [], others: [] };
  for (const { value, ids } of entries) {
    const known = found.get(value);
    if (!known && !covers(wordsOf(value), matchers)) continue;
    const all = known ?? new Set<number>();
    for (const id of ids) all.add(id);
    found.set(value, all);
  }
  const terms = [...found].map(([name, ids]) => ({ name, ids: [...ids] }));
  const size = (t: Term): number => wordsOf(t.name).length;
  terms.sort((a, b) => size(a) - size(b) || b.ids.length - a.ids.length);
  return { exact: terms.filter((t) => size(t) === matchers.length), others: terms.filter((t) => size(t) !== matchers.length) };
}

export function findTerms(bank: Bank, text: string): { exact: Term[]; others: Term[] } {
  const file = new DataFile(bank.file('NX1'));
  try {
    return pickTerms(stringEntries(file, F_TERM), text);
  } finally {
    file.close();
  }
}

/**
 * The terms of one word that some of the words are, in any form: "дронов" is «Дрон», "спам" is «Спам при оказании
 * телематических услуг связи» (the field is of the editors), but not «Спам-фильтр». Terms that only begin with the word,
 * "майнинг" in «Майнинг цифровых валют», are `longer`.
 */
export function termsNamed(bank: Bank, words: string[]): { word: string; term: Term; longer?: boolean }[] {
  const matchers = words.map((word) => ({ word, letter: word[0]?.toUpperCase().replace('Ё', 'Е'), fits: wordMatcher(word.toUpperCase().replace(/Ё/g, 'Е')) }));
  const found = new Map<string, { word: string; term: Term; longer?: boolean }>();
  const short = shortTerms(bank);
  for (const letter of new Set(matchers.map((m) => m.letter))) {
    for (const line of (short.get(letter) ?? '').split('\n')) {
      const [first, longer, ids, value] = line.split('\t');
      const word = value && matchers.find((m) => m.fits(first))?.word;
      if (!word) continue;
      const known = found.get(value);
      const all = ids.split(',').map(Number);
      if (known) known.term.ids.push(...all.filter((id) => !known.term.ids.includes(id)));
      else found.set(value, { word, term: { name: value, ids: all }, ...(longer ? { longer: true } : {}) });
    }
  }
  return [...found.values()];
}

const shortKept = new WeakMap<Bank, { version: string; terms: Map<string, string> }>();
/** The terms of up to three words by their first letter, a line for each: read once, a few MB instead of the whole dictionary at every search. */
function shortTerms(bank: Bank): Map<string, string> {
  const kept = shortKept.get(bank);
  if (kept?.version === bank.version) return kept.terms;
  const lines = new Map<string, string[]>();
  const file = new DataFile(bank.file('NX1'));
  try {
    for (const { value, ids } of stringEntries(file, F_TERM)) {
      const own = wordsOf(FIELD_OF_TERM.exec(value.trim())?.[1] ?? value);
      const longer = own.length > 1;
      if (!own.length || /[\t\n]/.test(value) || (longer && (own.length > 3 || !/^[\p{L}]+\s/u.test(value.trim())))) continue;
      const line = `${own[0]}\t${longer ? 1 : ''}\t${[...ids].join(',')}\t${value}`;
      const same = lines.get(own[0][0]);
      if (same) same.push(line);
      else lines.set(own[0][0], [line]);
    }
  } finally {
    file.close();
  }
  const terms = new Map([...lines].map(([letter, all]) => [letter, all.join('\n')]));
  shortKept.set(bank, { version: bank.version, terms });
  return terms;
}

/** Codes and laws first: a definition in an order is of that order. */
export function actRank(title: string): number {
  if (/^"?[^"]{0,60}кодекс/i.test(title)) return 0;
  if (/^(Федеральный|Закон РФ|Конституция|"Конституция)/i.test(title)) return 1;
  if (/^(Постановление (Правительства|Пленума)|Указ|Договор|Решение (Совета|Коллегии))/i.test(title)) return 2;
  return 3;
}

/** Glossaries of regional banks: lists of terms, not acts. */
export const isGlossary = (title: string): boolean => /^"?Юридический словарь/i.test(title);

/** A term is looked for among this many words of a paragraph. */
const FIRST_WORDS = 40;
/** The verb of a definition stands this near to the term. */
const VERB_WITHIN = 160;

/** "Амортизируемым имуществом признается": what is defined stands in the instrumental case ("детей", "родителей" are the genitive). */
const INSTRUMENTAL = /^(?!(?:дет|люд)ей$|.*телей$).*(?:[ыиоеа]м|[ыиая]ми|[оеё]й|ою|ею|ью)$/i;

/** How much a paragraph looks like the definition of the term: 0 = not at all. */
function definitionScore(paragraph: string, matchers: Matcher[]): number {
  const words = [...paragraph.matchAll(/[\p{L}\d]+/gu)].slice(0, FIRST_WORDS);
  const n = matchers.length;
  let best = 0;
  for (let i = 0; i + n <= words.length; i++) {
    if (!covers(words.slice(i, i + n).map((w) => w[0].toUpperCase().replace(/Ё/g, 'Е')), matchers)) continue;
    const last = words[i + n - 1];
    const before = paragraph.slice(0, words[i].index);
    const after = paragraph.slice(last.index + last[0].length);
    const near = after.slice(0, VERB_WITHIN);
    // "5) term (short name) - text", also in quotes.
    const opens = /^[\s"«(]*(?:(?:ст\. ?)?[\d.]+\)?|[а-я]\))?[\s"«]*$/i.test(before);
    if (opens && /^["»]?,?\s*(?:\([^)]*\)\s*)?[-–—]\s/.test(after)) return 3;
    // Of "конфликтом интересов" one word only is in the case.
    const instrumental = words.slice(i, i + n).some((w) => INSTRUMENTAL.test(w[0]));
    // "Участник рынка, осуществляющий брокерскую деятельность, именуется брокером."
    if (instrumental && /(?:имену|называ)[ею]тся\s+["«]?$/i.test(before) && /^["»]?\s*[.;]?\s*$/.test(after)) return 3;
    // "Судьями являются лица, наделенные ..."
    if (opens && instrumental && /^["»]?(?:\s+[\p{L}]+){0,4}\s+явля[ею]тся(?!\p{L})/iu.test(after) && !/(?<!\p{L})не\s+явля/iu.test(near)) best = Math.max(best, 2);
    // "близкими родственниками (родственниками по прямой линии ...)" in a list of what a norm is about.
    if (opens && instrumental && /^["»]?\s\([^()]{25,}/.test(after)) best = Math.max(best, 1);
    // "Сведения, которые характеризуют ... (биометрические персональные данные)": the name after the description.
    if (n > 1 && i > 4 && /\(\s*(?:далее\s*[-–—]\s*)?["«]?$/i.test(before) && /^["»]?\s*\)/.test(after)) best = Math.max(best, 1);
    // "Under children's placement is understood" defines the placement: the term itself has to be in the case.
    const under = /(^|\s)под\s+(?:(термином|понятием|словом|словами)\s+)?["«]?$/i.exec(before);
    if (under && (instrumental || under[2]) && /понима|подразумева/i.test(paragraph.slice(last.index))) return 3;
    if (i <= 8 && instrumental && /(?<!не )(?:понима|призна)[ею]тся/i.test(near)) best = Math.max(best, 2);
  }
  return best;
}

/** The editors add the field to a name: "Конфликт интересов на государственной службе" is «конфликт интересов» in the act. */
const FIELD_OF_TERM = /^(\S+(?:\s+\S+)*?)\s+(?:на|в|во|по|при|для|о|об)\s/iu;

/** "Беспризорный несовершеннолетний", "неплатежеспособность должника": the act defines the first word alone. */
const FIRST_ALONE = /^(\S+(?:ый|ий|ая|яя|ое|ее|ые|ие|ость))\s/iu;
/** An adjective after the words makes another term of them. */
const ADJECTIVE = /(?:ый|ий|ой|ая|яя|ое|ее|ые|ие)$/iu;

/**
 * The definition of the term `name` that was found by the words `text`: "Конфликт интересов судьи" is «конфликт интересов»
 * in the act, while "неплатежеспособность должника" is not «должник».
 */
export function definitionFor(paragraphs: string[], name: string, text: string): number | undefined {
  const own = definitionIn(paragraphs, name);
  if (own !== undefined) return own;
  const words = name.split(/\s+/);
  const asked = wordsOf(text);
  if (!covers(wordsOf(words.slice(0, asked.length).join(' ')), asked.map(formsOf)) || ADJECTIVE.test(words[asked.length] ?? '')) return undefined;
  return definitionIn(paragraphs, text);
}

/** The paragraph that defines the term, or undefined when none looks like it: a likely one is worse than none. */
export function definitionIn(paragraphs: string[], term: string): number | undefined {
  const short = FIELD_OF_TERM.exec(term)?.[1];
  const first = FIRST_ALONE.exec(term)?.[1];
  return (
    definitionOf(paragraphs, term) ??
    (short ? definitionOf(paragraphs, short) : undefined) ??
    (first ? definitionOf(paragraphs, first, 3) : undefined) ??
    underHeading(paragraphs, term)
  );
}

/** Paragraphs under a heading among which the definition is looked for. */
const UNDER_HEADING = 6;

/** "Статья 45. Заинтересованность в совершении обществом сделки": the article named after the term defines it in other words. */
function underHeading(paragraphs: string[], term: string): number | undefined {
  const matchers = wordsOf(term).map(formsOf);
  if (matchers.length < 2) return undefined;
  for (let i = 0; i < paragraphs.length; i++) {
    const name = /^Статья\s+\S+\s+(.+)$/.exec(paragraphs[i].trim())?.[1];
    if (!name || name.length > 200) continue;
    const words = wordsOf(name);
    if (words.length !== matchers.length || !covers(words, matchers)) continue;
    for (let k = i + 1; k <= i + UNDER_HEADING && k < paragraphs.length; k++) if (/(?<!не )(?:призна|понима)[ею]тся/i.test(paragraphs[k].slice(0, 250))) return k;
  }
  return undefined;
}

function definitionOf(paragraphs: string[], term: string, least = 1): number | undefined {
  const matchers = wordsOf(term).map(formsOf);
  let found: number | undefined;
  let best = 0;
  for (let i = 0; i < paragraphs.length && best < 3; i++) {
    const score = definitionScore(paragraphs[i], matchers);
    if (score > best && score >= least) [found, best] = [i, score];
  }
  return found;
}
