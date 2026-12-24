/**
 * Names of the classification codes: SYSTEM\RUBRICATOR.CFG, next to the BASE folder.
 *
 * Header: "RC=", u16 count of dictionaries at 0x31, u32 at 0x33 = offset of the table of their offsets (u32 each).
 * At a dictionary's offset + 10, eight u32: name | count | codes | levels | - | names | - | parents, the last ones being
 * offsets of arrays with one entry per rubric: u16 code, u8 level, u32 offset of the name, u16 index of the parent
 * (0xffff = none), a parent before its children. A name is u16 length, u8 255 - length, CP866 text, 0.
 *
 * The codes stand in the cards and in NX1 as u16, by field:
 *   73        subject of any document (NX1 only)
 *   196       kind of dispute; 210 dispute category, courts of general jurisdiction; 211 the same, commercial courts
 *   193, 269  outcome of a court case; of a case of the competition authority (FAS)
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { alternateForm, alternateStems, sameLexeme, stems } from '../search/morph.js';

export const FACETS = ['topic', 'dispute', 'outcome'] as const;
export type Facet = (typeof FACETS)[number];

export const FACET_FIELDS: Record<Facet, readonly number[]> = { topic: [73], dispute: [210, 211, 196], outcome: [193, 269] };
/** First code of the dictionaries of each facet. The kinds of dispute (196) are the top level of both categories. */
const FACET_ROOTS: Record<Facet, readonly number[]> = { topic: [30001], dispute: [10001, 50001], outcome: [40000, 60000] };

const COUNT_AT = 0x31;
const TABLE_AT = 0x33;
const NONE = 0xffff;

export interface Rubric {
  code: number;
  level: number;
  name: string;
  /** Names from the top level down, this one included. */
  path: string[];
}

export type Rubricator = Record<Facet, Map<number, Rubric>>;

const cp866 = new TextDecoder('ibm866');

/** Every dictionary of a file of this format; `type` = byte 2 of its head (in <BANK>.KUB: 2 = subjects). */
export function parseDictionaries(b: Buffer): { type: number; rubrics: Rubric[] }[] {
  if (b.toString('latin1', 0, 2) !== 'RC') throw new Error('not a rubricator file');
  const out: { type: number; rubrics: Rubric[] }[] = [];
  const table = b.readUInt32LE(TABLE_AT);
  for (let i = 0; i < b.readUInt16LE(COUNT_AT); i++) {
    const head = b.readUInt32LE(table + i * 4);
    const at = head + 10;
    const [, counts, codes, levels, , names, , parents] = Array.from({ length: 8 }, (_, k) => b.readUInt32LE(at + k * 4));
    const count = counts & 0xffff;
    if (!count) continue;
    const rubrics: Rubric[] = [];
    for (let k = 0; k < count; k++) {
      const name = b.readUInt32LE(names + k * 4);
      const text = cp866.decode(b.subarray(name + 3, name + 3 + b.readUInt16LE(name))).replace(/\s+/g, ' ').trim();
      const parent = b.readUInt16LE(parents + k * 2);
      rubrics.push({
        code: b.readUInt16LE(codes + k * 2),
        level: b[levels + k],
        name: text,
        path: parent !== NONE && parent < k ? [...rubrics[parent].path, text] : [text],
      });
    }
    out.push({ type: b[head + 2], rubrics });
  }
  return out;
}

export function parseRubricator(b: Buffer): Rubricator {
  const out: Rubricator = { topic: new Map(), dispute: new Map(), outcome: new Map() };
  const dictionaries: { facet: Facet; depth: number; rubrics: Rubric[] }[] = [];
  for (const { rubrics } of parseDictionaries(b)) {
    const facet = FACETS.find((f) => FACET_ROOTS[f].includes(rubrics[0].code));
    if (facet) dictionaries.push({ facet, depth: Math.max(...rubrics.map((r) => r.level)), rubrics });
  }
  // The categories come three times: as a tree, as its top level and as a flat list. The trees go first and hold every code.
  for (const { facet, rubrics } of dictionaries.sort((x, y) => y.depth - x.depth)) {
    for (const r of rubrics) if (!out[facet].has(r.code)) out[facet].set(r.code, r);
  }
  return out;
}

export const wordsOf = (s: string): string[] => s.toUpperCase().replace(/Ё/g, 'Е').match(/[\p{L}\d]+/gu) ?? [];
/** "3.12.4.1. Неустойка" -> "3.12.4.1" */
const numberOf = (name: string): string | undefined => /^(\d+(?:\.\d+)*)\.?\s/.exec(name)?.[1];

/** Whether a word is another form of the given one. */
export function wordMatcher(word: string): (w: string) => boolean {
  const wordStems = stems(word);
  const alternates = alternateStems(word, wordStems);
  const known = new Map<string, boolean>();
  return (w) => {
    let ok = known.get(w);
    if (ok === undefined) known.set(w, (ok = sameLexeme(word, w, wordStems) || alternateForm(w, alternates)));
    return ok;
  };
}

/** The words as beginnings, then as stems: what to try when no rubric holds them as written ("списание" - "списанной"). */
export function looserTexts(text: string): string[] {
  if (/["«*]|\d\.\d/.test(text)) return [];
  const words = text.split(/\s+/).filter(Boolean);
  const begin = (cut: number): string => words.map((w) => (w.length < 4 ? w : `${w.slice(0, Math.max(4, w.length - cut))}*`)).join(' ');
  return [begin(0), begin(4)];
}

/** Rubrics that hold the most telling of the words, when none holds them all, and the words no rubric has. */
export function withMostWords(rubrics: Map<number, Rubric>, text: string): { rubrics: Rubric[]; unknown: string[] } {
  if (/["«*]/.test(text)) return { rubrics: [], unknown: [] };
  const legal = text.replace(/(?:долг\p{L}*\s+)?по расписк\p{L}*|расписк\p{L}*/iu, 'долг договор займа').replace(/водительск\p{L}*\s+прав\p{L}*/iu, 'право управления транспортным');
  const words = [...new Set(legal.match(/\p{L}{4,}/gu) ?? [])].filter((w) => !/^(?:между|физическ\p{L}+|лица\p{L}*|дело|спор)$/iu.test(w));
  const scores = new Map<Rubric, number>();
  const unknown: string[] = [];
  for (const w of words) {
    const has = findRubrics(rubrics, w);
    if (!has.length) unknown.push(w);
    for (const r of has) scores.set(r, (scores.get(r) ?? 0) + Math.log(rubrics.size / has.length));
  }
  const best = Math.max(0, ...scores.values());
  return { rubrics: [...scores].filter(([, s]) => s >= best * 0.95).map(([r]) => r), unknown };
}

/**
 * Rubrics whose path holds every word of `text`, in any inflected form, so that a rubric brings all below it.
 * A trailing `*` matches any ending; a dotted number ("3.12.4") is the number of a rubric. In the order of the tree.
 * Words in quotes are the whole name of one rubric of the path: «"поставка" неустойка» leaves out "Поставка электроэнергии".
 * Quotes around words that are no such name (a name copied with the quotes inside it) mean nothing.
 */
export function findRubrics(rubrics: Map<number, Rubric>, text: string): Rubric[] {
  const article = ARTICLE.exec(text);
  if (article) {
    const [part, number] = [article[1] ?? article[5], article[2] ?? article[3]];
    const rest = text.replace(article[0], ` ${article[4] ?? ''} `);
    const of = (re: RegExp): Rubric[] => findRubrics(rubrics, rest.trim() || 'ст*').filter((r) => r.path.some((name) => re.test(name)));
    const place = `(?<!\\p{L})ст(?:ать\\p{L}*|\\.)?\\s*${number.replaceAll('.', '\\.')}(?!\\d|[.-]\\d)`;
    const exact = part ? of(new RegExp(`(?<!\\p{L})ч(?:аст\\p{L}*|\\.)?\\s*(?:[\\d., и-]+[, и-])?${part.replaceAll('.', '\\.')}(?!\\d|\\.\\d)(?:[, и-]+[\\d.]+)*\\s*${place}`, 'iu')) : [];
    const found = exact.length ? exact : of(new RegExp(place, 'iu'));
    if (found.length || /\./.test(number)) return found;
  }
  /** One per word: whether the name of a rubric holds it. */
  const tests: ((name: string, words: string[]) => boolean)[] = [];
  const names = new Set([...rubrics.values()].map((r) => r.name));
  const rest = text.replace(/["«“„]([^"«»“”„]+)["»”]/g, (whole, quoted: string) => {
    const matchers = wordsOf(quoted).map(wordMatcher);
    if (!matchers.length) return whole;
    const isName = (name: string): boolean => {
      const words = wordsOf(name.replace(/^\d+(\.\d+)*\.?\s+/, ''));
      return words.length === matchers.length && matchers.every((m, i) => m(words[i]));
    };
    if (![...names].some(isName)) return whole;
    tests.push(isName);
    return ' ';
  });
  for (const token of rest.split(/\s+/).filter(Boolean)) {
    if (/^\d+(\.\d+)+\.?$/.test(token)) {
      const number = token.replace(/\.$/, '');
      tests.push((name) => numberOf(name) === number);
      continue;
    }
    const parts = wordsOf(token);
    parts.forEach((word, i) => {
      if (i === parts.length - 1 && token.endsWith('*')) {
        tests.push((_, words) => words.some((w) => w.startsWith(word)));
        return;
      }
      const matches = wordMatcher(word);
      tests.push((_, words) => words.some(matches));
    });
  }
  if (!tests.length) return [];
  // "Споры в сфере брачных отношений, в т.ч. в связи с взысканием алиментов": a remark, all below it is not about alimony.
  const strict = holding(rubrics, tests, (name) => name.replace(REMARK, ''));
  return strict.length ? strict : holding(rubrics, tests, (name) => name);
}

const REMARK = /,?\s*в т\.\s?ч\. в связи с .*$/iu;

function holding(rubrics: Map<number, Rubric>, tests: ((name: string, words: string[]) => boolean)[], shown: (name: string) => string): Rubric[] {
  // The names above are shared by many rubrics: each is looked at once.
  const holds = new Map<string, boolean[]>();
  const heldBy = (name: string): boolean[] => {
    let held = holds.get(name);
    if (!held) {
      const words = wordsOf(shown(name));
      holds.set(name, (held = tests.map((t) => t(name, words))));
    }
    return held;
  };
  return [...rubrics.values()].filter((r) => {
    const held = r.path.map(heldBy);
    return tests.every((_, i) => held.some((h) => h[i]));
  });
}

/** "ч. 1 ст. 12.8 КоАП", "12.15 КоАП": an article, whose number is not that of a rubric. */
const ARTICLE = /(?:(?<!\p{L})ч(?:аст\p{L}*|\.)?\s*(\d+(?:\.\d+)*)\s*,?\s*)?(?:(?<!\p{L})ст(?:ать\p{L}*|\.)?\s*(\d+(?:\.\d+)*)|(?<![\d.])(\d+(?:\.\d+)*)(?=\s*(?:КоАП|УК|ГК|ТК|НК)(?!\p{L})))(\s*(?:КоАП|УК|НК|ТК|ГК)(?:\s*РФ)?)?(?:\s*,?\s*ч(?:аст\p{L}*|\.)?\s*(\d+(?:\.\d+)*))?/iu;

const PREPOSITION = /\s(?:за|по|в|на|о|об|от|с|из|при|без|для|к)\s/iu;
/**
 * "увольнение за прогул" is one thing: when rubrics have all of it in one name, those where the words come from several levels
 * ("Увольнение" with "Оплата за вынужденный прогул" below) are about something else.
 */
export function inOneName(rubrics: Rubric[], text: string): Rubric[] {
  // One rubric that says it in these very words shows that it is one thing; the others may put words between:
  // "О привлечении генерального директора ... к субсидиарной ответственности".
  if (!PREPOSITION.test(text) || /["«*\d]/.test(text)) return rubrics;
  const matchers = wordsOf(text).map(wordMatcher);
  const known = new Map<string, boolean>();
  let literal = false;
  const whole = rubrics.filter((r) =>
    r.path.some((name) => {
      let has = known.get(name);
      if (has === undefined) {
        const words = wordsOf(name);
        // One after another: "О взыскании неустойки по договору купли-продажи (поставки)" is of leasing.
        literal ||= words.some((_, i) => matchers.every((m, k) => i + k < words.length && m(words[i + k])));
        known.set(name, (has = matchers.every((m) => words.some(m))));
      }
      return has;
    }),
  );
  return literal ? whole : rubrics;
}

/** Words that turn a result round: "отказано", "не выявлено". */
const REFUSAL = /(?<!\p{L})(?:не|отказ\p{L}*)(?!\p{L})/iu;

/**
 * Results without those that say the opposite of what was asked: "удовлетворены" stands in "В удовлетворении ... отказано"
 * as another form of the word. When nothing else is left the words did mean the refusal.
 */
export function sameSense(rubrics: Rubric[], text: string): Rubric[] {
  if (REFUSAL.test(text)) return rubrics;
  const kept = rubrics.filter((r) => !REFUSAL.test(r.name));
  return kept.length ? kept : rubrics;
}

const loaded = new Map<string, { stamp: string; rubricator: Rubricator | undefined }>();

/** The rubricator of the installation whose BASE folder is `baseDir`; undefined when it has none that can be read. */
export function rubricatorOf(baseDir: string): Rubricator | undefined {
  const file = path.join(path.dirname(baseDir), 'SYSTEM', 'RUBRICATOR.CFG');
  let stamp = '';
  try {
    const st = fs.statSync(file);
    stamp = `${st.size}:${st.mtimeMs}`;
  } catch {
    return undefined;
  }
  const known = loaded.get(file);
  if (known?.stamp === stamp) return known.rubricator;
  let rubricator: Rubricator | undefined;
  try {
    rubricator = parseRubricator(fs.readFileSync(file));
  } catch (e) {
    process.stderr.write(`consultant-mcp: ${file}: ${(e as Error).message}\n`);
  }
  loaded.set(file, { stamp, rubricator });
  return rubricator;
}
