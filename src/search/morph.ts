/**
 * A small dictionary-free Russian inflection model for search.
 *
 * The native program has a morphological dictionary; this server does not. Instead a word is cut into
 * candidate stems by every inflectional ending it may carry, and a form of the bank's own dictionary is
 * accepted when it is one of those stems plus an inflectional ending. A fleeting vowel in the regular
 * suffixes -ок/-ек/-ец/-ем is handled by alternateStems; other alternating stems are not joined.
 * Words are upper case with Ё folded to Е.
 */

const NOUN_ADJ = [
  'А', 'Я', 'О', 'Е', 'Ь', 'Й', 'Ы', 'И', 'У', 'Ю',
  'ОМ', 'ЕМ', 'ОЙ', 'ЕЙ', 'ОЮ', 'ЕЮ', 'АМ', 'ЯМ', 'АМИ', 'ЯМИ', 'АХ', 'ЯХ', 'ОВ', 'ЕВ', 'МИ',
  'ИЙ', 'ИЯ', 'ИЕ', 'ИЮ', 'ИИ', 'ИЕМ', 'ИЯМ', 'ИЯМИ', 'ИЯХ', 'ИЕВ',
  'ЬЮ', 'ЬЯ', 'ЬЕ', 'ЬИ', 'ЬЯМ', 'ЬЯМИ', 'ЬЯХ', 'ЬЕВ',
  'ЫЙ', 'ОЕ', 'ЕЕ', 'АЯ', 'ЯЯ', 'ЫЕ', 'ЫХ', 'ИХ', 'ЫМ', 'ИМ', 'ЫМИ', 'ИМИ', 'ОГО', 'ЕГО', 'ОМУ', 'ЕМУ', 'УЮ', 'ЮЮ',
];

const VERB = [
  'ТЬ', 'ТИ', 'ЧЬ', 'Л', 'ЛА', 'ЛО', 'ЛИ', 'ЕШЬ', 'ИШЬ', 'ЕТ', 'ИТ', 'ЕТЕ', 'ИТЕ', 'УТ', 'ЮТ', 'АТ', 'ЯТ', 'ЙТЕ',
  'ИТЬ', 'АТЬ', 'ЯТЬ', 'ЕТЬ', 'УТЬ', 'ЫТЬ',
];

const ENDINGS = new Set<string>([...NOUN_ADJ, ...VERB]);
const LONGEST = Math.max(...[...ENDINGS].map((e) => e.length)) + 2;

/** Shortest stem the model will cut a word down to. Shorter stems match too many unrelated words. */
export const MIN_STEM = 3;

const CYRILLIC_WORD = /^[А-Я]+$/;

/** True for '' and for every inflectional ending, with or without the reflexive СЯ / СЬ. */
export function isInflection(suffix: string): boolean {
  if (suffix === '' || ENDINGS.has(suffix)) return true;
  if (suffix.endsWith('СЯ') || suffix.endsWith('СЬ')) {
    const base = suffix.slice(0, -2);
    return base === '' || ENDINGS.has(base);
  }
  return false;
}

/** Whether the model applies to the word at all: Cyrillic letters only, longer than the shortest stem. */
export function inflectable(word: string): boolean {
  return CYRILLIC_WORD.test(word) && word.length > MIN_STEM;
}

/** Candidate stems of a word, longest first; the word itself is the first. Empty for words the model does not cover. */
export function stems(word: string): string[] {
  if (!inflectable(word)) return [];
  const out = [word];
  for (let n = 1; n <= Math.min(LONGEST, word.length - MIN_STEM); n++) {
    if (isInflection(word.slice(-n))) out.push(word.slice(0, -n));
  }
  return out;
}

const VOWEL = 'АЕИОУЫЭЮЯ';
const isConsonant = (c: string | undefined): boolean => !!c && !VOWEL.includes(c) && c !== 'Ь' && c !== 'Ъ' && c !== 'Й';

/** Endings that follow a stem which lost its fleeting vowel (убытк-а, продавц-ом, сделк-ой). */
const AFTER_DROP = new Set(['А', 'Я', 'У', 'Ю', 'Е', 'И', 'Ы', 'ОМ', 'ЕМ', 'ОЙ', 'ЕЙ', 'ОЮ', 'ЕЮ', 'ОВ', 'ЕВ', 'АМ', 'ЯМ', 'АМИ', 'ЯМИ', 'АХ', 'ЯХ']);
/** Endings that follow a stem which gained one: the nominative or the genitive plural (убыток, сделок, продавец). */
const AFTER_INSERT = new Set(['']);

/** Another stem of the same word, with the endings it takes. */
export interface AlternateStem {
  stem: string;
  endings: ReadonlySet<string>;
}

/**
 * Stems with a fleeting vowel added or removed, for the suffixes where it is regular: -ок/-ек (убыток / убытка,
 * сделка / сделок), -ец (продавец / продавца, владелец / владельца, боец / бойца) and -ем after a vowel
 * (заем / займа). Other alternations (день / дня, пакет is not пакт) are left out: a general rule joins
 * unrelated words. A stem is used only when the bank's dictionary holds a form built on it.
 */
export function alternateStems(word: string, wordStems = stems(word)): AlternateStem[] {
  const out = new Map<string, ReadonlySet<string>>();
  const add = (stem: string, endings: ReadonlySet<string>): void => {
    if (stem.length >= MIN_STEM && stem !== word && !wordStems.includes(stem)) out.set(stem, endings);
  };
  for (const s of wordStems) {
    const n = s.length;
    const last = s[n - 1];
    const vowel = s[n - 2];
    const before = s[n - 3];
    // Drop: убыток → убытк, продавец → продавц, владелец → владельц, боец → бойц, заем → займ.
    if ((last === 'К' || last === 'Ц') && (vowel === 'О' || vowel === 'Е') && isConsonant(before)) {
      add(s.slice(0, -2) + last, AFTER_DROP);
      if (before === 'Л' && vowel === 'Е') add(s.slice(0, -2) + 'Ь' + last, AFTER_DROP);
    }
    if ((last === 'К' || last === 'Ц' || last === 'М') && vowel === 'Е' && before && VOWEL.includes(before)) {
      add(s.slice(0, -2) + 'Й' + last, AFTER_DROP);
    }
    // Insert: убытк → убыток, сделк → сделок, продавц → продавец, владельц → владелец, займ → заем.
    if (s === word) continue; // only a stem cut from an ending: "банк" itself is not a genitive plural
    if ((last === 'К' || last === 'Ц') && isConsonant(vowel)) {
      add(s.slice(0, -1) + 'О' + last, AFTER_INSERT);
      add(s.slice(0, -1) + 'Е' + last, AFTER_INSERT);
    }
    if ((last === 'К' || last === 'Ц') && vowel === 'Ь' && before === 'Л') add(s.slice(0, -2) + 'Е' + last, AFTER_INSERT);
    if ((last === 'К' || last === 'Ц' || last === 'М') && vowel === 'Й' && before && VOWEL.includes(before)) {
      add(s.slice(0, -2) + 'Е' + last, AFTER_INSERT);
    }
  }
  return [...out].map(([stem, endings]) => ({ stem, endings }));
}

/** True when `form` is an alternate stem plus one of its endings. */
export function alternateForm(form: string, alternates: AlternateStem[]): boolean {
  for (const a of alternates) if (form.startsWith(a.stem) && a.endings.has(form.slice(a.stem.length))) return true;
  return false;
}

/** True when `form` is a stem of `word` plus an inflectional ending. */
export function sameLexeme(word: string, form: string, wordStems = stems(word)): boolean {
  if (form === word) return true;
  for (const s of wordStems) if (form.startsWith(s) && isInflection(form.slice(s.length))) return true;
  return false;
}
