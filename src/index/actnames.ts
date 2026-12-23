/**
 * What people call an act or an article ("пдд", "тк еаэс", "491", "ст 81 тк рф"): SYSTEM\SM3.CFG, next to the BASE folder.
 *
 * A short binary header, then every byte XOR 0xba: CP1251 JSON
 *   {"SM":[{"HINT":act of an article,"LINK":name,"REFS":[{"LAW":[[id of the first edition, paragraph label or 0]]}],"SYNS":[{"P":phrase,"W":weight}]}]}
 * A phrase is in small letters with spaces for punctuation ("N" excepted) and stands once in the file.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface NamedAct {
  bank: string;
  /** Id of the first edition. */
  id: number;
  /** Label of the paragraph of an article or chapter; 0 = the whole act. */
  label: number;
  name: string;
  /** Number of an article the file does not list; the rest names the act. */
  article?: string;
  /** What `article` is the number of, when not of an article. */
  unit?: 'chapter';
  /** The point or part asked for, when the file knows only its article. */
  unmatched?: string;
}

export type ActNames = Map<string, NamedAct>;

const KEY = 0xba;

/** The spelling of a phrase in the file, but for the case and ё. */
export function phraseOf(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е').replace(/№/g, ' n ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function parseActNames(b: Buffer): ActNames {
  const plain = Buffer.from(b);
  for (let i = 0; i < plain.length; i++) plain[i] ^= KEY;
  const start = plain.indexOf('{"SM":');
  if (start < 0) throw new Error('no list of names');
  const { SM } = JSON.parse(new TextDecoder('windows-1251').decode(plain.subarray(start))) as {
    SM: { LINK: string; REFS: Record<string, [number, number][]>[]; SYNS: { P: string }[] }[];
  };
  const names: ActNames = new Map();
  for (const { LINK, REFS, SYNS } of SM) {
    const [bank, places] = Object.entries(REFS[0] ?? {})[0] ?? [];
    if (!bank || !places?.length) continue;
    // The sign § is lost in the file: " 3. Поставка товаров".
    const act = { bank, id: places[0][0], label: places[0][1], name: LINK.replace(/^\s+(?=\d)/, '§ ') };
    for (const { P } of SYNS) {
      const phrase = phraseOf(P);
      if (!names.has(phrase)) names.set(phrase, act);
    }
  }
  return names;
}

/** "жк рф", "конституция": the file may lead to the part of the act that is read most; the name is that of the whole act. */
const WHOLE_ACT = /^(?:конституция|\S+(?: \S+)? кодекс|[а-я]{1,4}к(?=(?: рф)$))(?: рф| россии)?$/;

/** Short names the file has only together with an article or a code. */
const ALIASES: Record<string, string> = {
  гк: 'гражданский кодекс рф',
  'жилищный кодекс': 'жилищный кодекс российской федерации',
  коап: 'кодекс об административных правонарушениях',
  'упрощенная система налогообложения': 'усн нк рф',
};
/** The codes a chapter is looked up in when its name stands alone: "усн нк рф", "аренда гк рф". */
const CODES = ['нк рф', 'гк рф'];

function lookUp(names: ActNames, phrase: string): NamedAct | undefined {
  const short = phrase
    .replace(/(?<!\p{L})российской федерации(?!\p{L})/u, 'рф')
    .replace(/^стать[яиюе] (?=\d)/, 'ст ')
    .replace(/^федерального закона(?!\p{L})/u, 'федеральный закон')
    .replace(/^закона(?!\p{L})/u, 'закон');
  const bare = short.replace(/ рф$/, '');
  const about = short.replace(/^(?:федеральный )?закон (?=об? )/, '');
  // "О порядке рассмотрения обращений граждан" is a law, though an article in it is called much the same.
  const whole = /^об? /.test(short) ? (names.get(`${bare} российской федерации`) ?? names.get(`${bare} рф`)) : undefined;
  if (whole && !whole.label) return whole;
  for (const p of [phrase, short, `${short} рф`, bare, ALIASES[bare], about, ...(/\d/.test(short) ? [] : CODES.map((c) => `${short} ${c}`))]) {
    const act = p && names.get(p);
    if (act) return act.label && WHOLE_ACT.test(short) ? { ...act, label: 0 } : act;
  }
  // "Об основах охраны здоровья": the beginning of one name only.
  if (!/^об? \S+ \S+ \S+/.test(about)) return undefined;
  let only: NamedAct | undefined;
  for (const [p, act] of names) {
    if (act.label || !p.startsWith(`${about} `)) continue;
    if (only && only.id !== act.id) return undefined;
    only = act;
  }
  return only;
}

const POINT = /^(?:(?:пп|подп|подпункт\p{L}*|п|пункт\p{L}*|ч|част\p{L}*|абз|абзац\p{L}*) \d+(?: \d+)* )+(?=ст(?:ать\p{L}*)? \d)/u;

const UNIT = '(?:ст(?:ать\\p{L}*)?|гл(?:ав\\p{L}*)?) ';
const BELOW = '(?:пп|подп\\p{L}*|п|пункт\\p{L}*|ч|част\\p{L}*|абз\\p{L}*) \\d+';
/** "закон об осаго п 1 ст 12", "нк рф глава 26 2", "коап рф ст 12 9 ч 4": the act first. */
const ACT_FIRST = new RegExp(`^(.*\\p{L}.*?) ((?:${BELOW}(?: \\d+)* )*)(${UNIT}\\d+(?: \\d+)*)((?: ${BELOW}(?: \\d+)*)*)$`, 'u');
/** "ст 105 ч 2 ук": the part after the article. */
const PART_AFTER = new RegExp(`^(${UNIT}\\d+(?: \\d+)*?)((?: ${BELOW}(?: \\d+)*?)+) (.*\\p{L}.*)$`, 'u');
/** "коап 20 1", "пдд 13 9": a code and a bare number, which is no year. */
const BARE_NUMBER = /^((?:гк|тк|ук|нк|жк|ск|зк|бк|кас|апк|гпк|упк|уик|коап|пдд|\S+(?: \S+)? кодекс)(?: рф)?) (?!(?:19|20)\d\d(?: |$))(\d+(?: \d+)*)$/u;
/** "глава x", "глава iii 2" (the letter х may be a Cyrillic one). */
const ROMAN = /(?<=(?:^| )гл(?:ав\p{L}*)? )[ivxlх]+(?= |$)/u;
const ROMAN_DIGITS: Record<string, number> = { i: 1, v: 5, x: 10, х: 10, l: 50 };

export function fromRoman(text: string): number {
  const digits = [...text.toLowerCase()].map((c) => ROMAN_DIGITS[c] ?? 0);
  return digits.reduce((n, d, i) => (d < (digits[i + 1] ?? 0) ? n - d : n + d), 0);
}

export function toRoman(n: number): string {
  let out = '';
  for (const [value, sign] of [[50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as const) for (; n >= value; n -= value) out += sign;
  return out;
}

/** The orders in which people name an act and its place, the one of the file first. */
function wordings(phrase: string): string[] {
  const out = [phrase];
  const act = ACT_FIRST.exec(phrase);
  if (act) out.push(`${act[2]}${act[4] ? `${act[4].trim()} ` : ''}${act[3]} ${act[1]}`);
  const after = PART_AFTER.exec(phrase);
  if (after) out.push(`${after[2].trim()} ${after[1]} ${after[3]}`);
  const bare = BARE_NUMBER.exec(phrase);
  if (bare) out.push(`${bare[1].startsWith('пдд') ? 'п' : 'ст'} ${bare[2]} ${bare[1]}`);
  return out;
}

/** The act or article a query is the name of, whole: "статья 81 тк" is written "ст 81 тк рф" in the file. */
export function actNamed(names: ActNames, text: string): NamedAct | undefined {
  // Operators of the search make it no name.
  if (/[*|]/.test(text)) return undefined;
  const phrase = phraseOf(text).replace(ROMAN, (r) => String(fromRoman(r)));
  if (!phrase) return undefined;
  for (const wording of wordings(phrase)) {
    const act = lookUp(names, wording) ?? placeIn(names, wording);
    if (act) return act;
  }
  return undefined;
}

function placeIn(names: ActNames, phrase: string): NamedAct | undefined {
  // "п 2 ст 1064 гк рф": the file lists some points only.
  const point = POINT.exec(phrase)?.[0];
  const rest = point ? phrase.slice(point.length) : phrase;
  const article = point ? lookUp(names, rest) : undefined;
  const found = article ?? articleOf(names, rest);
  return found && (point ? { ...found, unmatched: point.trim() } : found);
}

/** "ст 99 закона об исполнительном производстве": the act by its name, the article to be found in its text. */
function articleOf(names: ActNames, phrase: string): NamedAct | undefined {
  const m = /^(?:ст(?:ать\p{L}*)?|(гл(?:ав\p{L}*)?)) (\d.*)$/u.exec(phrase);
  if (!m) return undefined;
  const words = m[2].split(' ');
  // "ст 5 44 фз": the first number that leaves a name.
  for (let n = 1; n < words.length && /^\d+$/.test(words[n - 1]); n++) {
    const act = lookUp(names, words.slice(n).join(' '));
    if (act && !act.label) return { ...act, article: words.slice(0, n).join('.'), ...(m[1] ? { unit: 'chapter' as const } : {}) };
  }
  return undefined;
}

const loaded = new Map<string, { stamp: string; names: ActNames | undefined }>();

/** The names of the installation whose BASE folder is `baseDir`; undefined when it has none that can be read. */
export function actNamesOf(baseDir: string): ActNames | undefined {
  const file = path.join(path.dirname(baseDir), 'SYSTEM', 'SM3.CFG');
  let stamp = '';
  try {
    const st = fs.statSync(file);
    stamp = `${st.size}:${st.mtimeMs}`;
  } catch {
    return undefined;
  }
  const known = loaded.get(file);
  if (known?.stamp === stamp) return known.names;
  let names: ActNames | undefined;
  try {
    names = parseActNames(fs.readFileSync(file));
  } catch (e) {
    process.stderr.write(`consultant-mcp: ${file}: ${(e as Error).message}\n`);
  }
  loaded.set(file, { stamp, names });
  return names;
}
