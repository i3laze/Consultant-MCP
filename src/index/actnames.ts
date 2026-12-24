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
  /** What to say of the reference besides its place. */
  remark?: string;
  bank: string;
  /** Id of the first edition. */
  id: number;
  /** Label of the paragraph of an article or chapter; 0 = the whole act. */
  label: number;
  name: string;
  /** Number of an article the file does not list; the rest names the act. */
  article?: string;
  /** What `article` is the number of, when not of an article. */
  unit?: 'chapter' | 'section';
  /** A point of an act without articles, to be found in its text: "12.4". */
  point?: string;
  /** The point or part asked for, when the file knows only its article. */
  unmatched?: string;
  /** Places the request names besides: an annex, a note to the article by its number, a § of the chapter, a subpoint of the point. */
  annex?: string;
  note?: string;
  sign?: string;
  subpoint?: string;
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
  'правила содержания общего имущества': '491',
  'правила содержания общего имущества в многоквартирном доме': '491',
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
  const about = short.replace(/^(?:федеральный )?закон (?=об? |(?:n )?\d+ фз$)/, '').replace(/^n (?=\d+ фз$)/, '');
  // "О порядке рассмотрения обращений граждан" is a law, though an article in it is called much the same.
  const whole = /^об? /.test(short) ? (names.get(`${bare} российской федерации`) ?? names.get(`${bare} рф`)) : undefined;
  if (whole && !whole.label) return whole;
  for (const p of [phrase, short, `${short} рф`, bare, ALIASES[bare], about, ...(/\d/.test(short) ? [] : CODES.map((c) => `${short} ${c}`))]) {
    const act = p && names.get(p);
    if (act) return act.label && WHOLE_ACT.test(short) ? { ...act, label: 0 } : act;
  }
  const both = NAME_AND_NUMBER.exec(short);
  if (both) {
    const byNumber = names.get(both[2] ?? both[3]);
    const byName = lookUp(names, both[1] ?? `закон ${both[4]}`);
    // The number tells the law, unless the name is that of another one.
    if (byNumber && !byNumber.label && (!byName || byName.id === byNumber.id)) return byNumber;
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

const UNIT = '(?:ст(?:ать\\p{L}*)?|гл(?:ав\\p{L}*)?|разд(?:ел\\p{L}*)?) ';
/** "ч 2", "п 6 1", "п ж". */
const BELOW = '(?:пп|подп\\p{L}*|п|пункт\\p{L}*|ч|част\\p{L}*|абз\\p{L}*) (?:\\d+|[а-я](?= |$))';
const POINT = new RegExp(`^(?:${BELOW}(?: \\d+)* )+(?=ст(?:ать\\p{L}*)? \\d)`, 'u');
/** "закон об осаго п 1 ст 12", "нк рф глава 26 2", "коап рф ст 12 9 ч 4": the act first. */
const ACT_FIRST = new RegExp(`^(\\P{L}*\\p{L}.*?) ((?:${BELOW}(?: \\d+)* )*)(${UNIT}\\d+(?: \\d+)*)((?: ${BELOW}(?: \\d+)*)*)$`, 'u');
/** "ст 105 ч 2 ук": the part after the article. */
const PART_AFTER = new RegExp(`^(${UNIT}\\d+(?: \\d+)*?)((?: ${BELOW}(?: \\d+)*?)+) (.*\\p{L}.*)$`, 'u');
/** "ст 30 1 коап ч 3": the part after the act. */
const PART_LAST = new RegExp(`^(${UNIT}\\d+(?: \\d+)*) (\\P{L}*\\p{L}.*?)((?: ${BELOW}(?: \\d+)*)+)$`, 'u');
const SHORT_CODE = '(?:тк еаэс|тк тс|гк|тк|ук|нк|жк|ск|зк|бк|кас|апк|гпк|упк|уик|коап)';
const ONLY_CODE = new RegExp(`^(?!тк еаэс|тк тс)${SHORT_CODE}$`, 'u');
/** "коап 20 1", "пдд 13 9", "коап 12 15 ч 4": a code and a bare number, which is no year. */
const BARE_NUMBER = new RegExp(`^((?:${SHORT_CODE}|пдд|\\S+(?: \\S+)? кодекс)(?: рф)?) (?!(?:19|20)\\d\\d(?: |$))(\\d+(?: \\d+)*)((?: ${BELOW}(?: \\d+)*)*)$`, 'u');
/** "ст 333 гк рф уменьшение неустойки": an article of a code among other words. */
const AMONG_WORDS = new RegExp(
  `(?<=^| )(?:(?:${BELOW}(?: \\d+)* )*ст(?:ать\\p{L}*)? \\d+(?: \\d+)*(?: ${BELOW}(?: \\d+)*)* ${SHORT_CODE}(?: рф)?|${SHORT_CODE}(?: рф)? ст(?:ать\\p{L}*)? \\d+(?: \\d+)*(?: ${BELOW}(?: \\d+)*)*)(?= |$)`,
  'gu',
);
/** "закупка у единственного поставщика 44 фз": a law among other words. */
const LAW_AMONG = new RegExp(
  `(?<=^| )(?:(?:${BELOW}(?: \\d+)* )*ст(?:ать\\p{L}*)? \\d+(?: \\d+)*? )?(?:федеральн\\p{L}+ закон\\p{L}* |закон\\p{L}* |фз )?\\d+ фз(?= |$)`,
  'gu',
);
/** "гпк 131 содержание искового заявления": an article by its bare number, and what it is about; not "ук 500 рублей". */
const CODE_FIRST = new RegExp(`^${SHORT_CODE}(?: рф)? \\d+(?: \\d+)*(?: ${BELOW}(?: \\d+)*)*(?= (?!рубл|процент|лет|год|дн|месяц|тыс|млн|стат|част|пункт|подп|глав|раздел)\\p{L}{3})`, 'gu');
/** "12 9 коап ч 7": the number first. */
const NUMBER_FIRST = new RegExp(`^(?!(?:19|20)\\d\\d )(\\d+(?: \\d+)*) (${SHORT_CODE}(?: рф)?)((?: ${BELOW}(?: \\d+)*)*)$`, 'u');
/** "п 12 4 пдд". */
const RULE_POINT = /^п(?:ункт\p{L}*)? (\d+(?: \d+)+) (?:пдд|правил\p{L}* дорожного движения)(?: рф| россии)?$/u;
/** "п 148 пп 354", "п 53 правил пп рф 2464", "п 38 пленума 25": a point of an act without articles. */
const ACT_POINT = /^п(?:ункт\p{L}*)? (\d+(?: \d+)*) (?!ст(?:ать\p{L}*)? )(\p{L}.*)$/u;
/** The same, the act first. */
const POINT_LAST = /^(\P{L}*\p{L}.*?) (п(?:ункт\p{L}*)? \d+(?: \d+)*)$/u;
/** "закон о банкротстве 127 фз", "127 фз о банкротстве": the name and the number of one law. */
const NAME_AND_NUMBER = /^(?:((?:федеральн\p{L}+ )?закон\p{L}*(?: рф)? об? \D+?) (?:n )?(\d+ фз)|(\d+ фз) (об? \D+))$/u;
/** Codes of another country, region or time. */
const OTHER_CODE = /^ ?(?:(?:г(?:ород\p{L}*)? )?москв|(?:г(?:ород\p{L}*)? )?санкт|спб|\p{L}+(?:ого|его) кра|рсфср|ссср|рб|рк|снг|республик|казахстан|беларус|украин|\p{L}+ области)/u;
/** Words of every day that the file has as names. */
const NO_NAMES = new Set(['договор', 'договоры', 'срок', 'сроки', 'связь']);
/** "глава x", "глава iii 2", "раздел vi" (the letter х may be a Cyrillic one). */
const ROMAN = /(?<=(?:^| )(?:гл(?:ав\p{L}*)?|разд(?:ел\p{L}*)?) )[ivxlх]+(?= |$)/u;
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
  if (bare) out.push(`${bare[3] ? `${bare[3].trim()} ` : ''}${bare[1].startsWith('пдд') ? 'п' : 'ст'} ${bare[2]} ${bare[1]}`);
  const first = NUMBER_FIRST.exec(phrase);
  if (first) out.push(`${first[3] ? `${first[3].trim()} ` : ''}ст ${first[1]} ${first[2]}`);
  const last = PART_LAST.exec(phrase);
  if (last) out.push(`${last[3].trim()} ${last[1]} ${last[2]}`);
  const pointed = POINT_LAST.exec(phrase);
  if (pointed) out.push(`${pointed[2]} ${pointed[1]}`);
  return out;
}

/** The act or article a query is the name of, whole: "статья 81 тк" is written "ст 81 тк рф" in the file. */
export function actNamed(names: ActNames, text: string): NamedAct | undefined {
  // Operators of the search make it no name.
  if (/[*|]/.test(text)) return undefined;
  // "п. 60(1)": the brackets are part of the number.
  const phrase = withoutDate(names, phraseOf(text.replace(/(?<=\d)\((\d+)\)/g, '.$1')))
    .replace(ROMAN, (r) => String(fromRoman(r)))
    .replace(/^(?:закон\p{L}* )?(?:n )?2300 1(?= (?:ст|п|ч))/u, 'закон о защите прав потребителей')
    .replace(/таможенн\p{L}+ кодекс\p{L}* (?:евразийск\p{L}+ (?:экономическ\p{L}+ )?союза|еаэс)(?!\p{L})/gu, 'тк еаэс')
    // "ст81 тк рф", "семейным кодексом ст 81".
    .replace(/(?<![\p{L}\p{N}])(ст|гл|пп|п|ч)(?=\d)/gu, '$1 ')
    .replace(/(\p{L}{3,}?)(?:ым|им|ому|ом)(?= (?:\p{L}+ )?кодекс(?:ом|у|е)(?!\p{L}))/gu, '$1ого')
    .replace(/(?<=ого )кодекс(?:ом|у|е)(?!\p{L})/gu, 'кодекса');
  if (!phrase || NO_NAMES.has(phrase)) return undefined;
  const found = (p: string): NamedAct | undefined => {
    for (const wording of wordings(p)) {
      const act = lookUp(names, wording) ?? placeIn(names, wording);
      if (act) return act;
    }
    return undefined;
  };
  const whole = found(phrase);
  if (whole) return whole;
  const [place, ...more] = [AMONG_WORDS, LAW_AMONG, CODE_FIRST].map((re) => [...phrase.matchAll(re)]).find((m) => m.length) ?? [];
  if (more.length) return undefined;
  if (place && place[0] !== phrase && !/\d/.test(phrase.replace(place[0], ''))) {
    return OTHER_CODE.test(phrase.slice(place.index + place[0].length)) ? undefined : found(place[0]);
  }
  return amongWords(phrase, found);
}

/** Words at the beginning of a reference to an act or a place in it. */
const REFERENCE = new RegExp(`^(?:${UNIT}\\d|${BELOW}|(?:федеральн\\p{L}+ )?закон|постановлен|приказ|указ(?!\\p{L}{3})|пленум|правил|положени|конституци|\\p{L}+(?:ый|ого) кодекс|${SHORT_CODE} |пдд |\\d+ фз)`, 'u');
/** The place in it: without one the words around may make it another act. */
const WITH_PLACE = new RegExp(`(?:^| )(?:${UNIT}\\d|п(?:ункт\\p{L}*)? \\d)`, 'u');
const LONGEST = 24;

/** "отпуск 28 дней по статье 115 трудового кодекса": the longest stretch that names one place of one act. */
function amongWords(phrase: string, found: (p: string) => NamedAct | undefined): NamedAct | undefined {
  const words = phrase.split(' ');
  if (words.length > LONGEST * 2 || !WITH_PLACE.test(phrase)) return undefined;
  for (let size = Math.min(LONGEST, words.length - 1); size >= 3; size--) {
    for (let from = 0; from + size <= words.length; from++) {
      const part = words.slice(from, from + size).join(' ');
      if (!REFERENCE.test(part) || !WITH_PLACE.test(part)) continue;
      const act = found(part);
      if (!act) continue;
      const [before, after] = [words.slice(0, from).join(' '), words.slice(from + size).join(' ')];
      // Another article, or the code of another country: not one place.
      return OTHER_CODE.test(after) || /(?:^| )ст(?:ать\p{L}*)? \d/u.test(`${before} ${after}`) ? undefined : act;
    }
  }
  return undefined;
}

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** "5 апреля 2013" as "05 04 2013". */
export const datesInFigures = (phrase: string): string =>
  phrase.replace(new RegExp(`(?<!\\d)(\\d{1,2}) (${MONTHS.join('|')}) (?=\\d{4})`, 'gu'), (_, d: string, m: string) => `${d.padStart(2, '0')} ${String(MONTHS.indexOf(m) + 1).padStart(2, '0')} `);

/** "Федеральный закон от 27 07 2006 n 152 фз" is "152 фз" when that law is of that day; the file has "n 152 фз от 27 07 2006". */
function withoutDate(names: ActNames, phrase: string): string {
  return datesInFigures(phrase).replace(/(?:федеральн\p{L}+ )?(?:закон\p{L}*|фз) от (\d\d \d\d \d{4})(?: г(?:ода)?)? n (\d+ фз)(?!\p{L})/u, (whole, day: string, number: string) => {
    const [dated, short] = [names.get(`n ${number} от ${day}`), names.get(number)];
    return dated && short && dated.id === short.id ? number : whole;
  });
}

/** Levels of what stands below an article, the upper first. */
const LEVELS: [RegExp, number][] = [[/^ч/, 0], [/^(?:пп|подп)/, 2], [/^п/, 1], [/^абз/, 3]];
const levelOf = (word: string): number => LEVELS.find(([re]) => re.test(word))![1];

/**
 * Where in an article "п 1 ч 2" is: the index in `lines`, or `absent` when the article numbers its parts and has no such
 * one; nothing when it does not number them (ТК) or a paragraph is asked for.
 */
export function partIn(lines: string[], below: string): { at?: number; absent?: string } {
  const asked = [...below.matchAll(/(\p{L}+) (\d+(?: \d+)*|[а-я])(?= |$)/gu)].map((m) => ({ name: m[0], level: levelOf(m[1]), n: m[2].replace(/ /g, '.') })).sort((a, b) => a.level - b.level);
  const numberOf = (line: string): { n: string; sign: string } | undefined => {
    const m = /^\s*(\d+(?:[.-]\d+)*|[а-я](?=\)))([.)])\s/.exec(line);
    return m ? { n: m[1].replace(/-/g, '.'), sign: /^\d/.test(m[1]) ? m[2] : 'letter' } : undefined;
  };
  let [from, to] = [0, lines.length];
  let at: number | undefined;
  for (const { name, level, n } of asked) {
    if (level === 3) return {};
    const signs = !/^\d/.test(n) ? ['letter'] : level === 0 ? ['.'] : level === 2 || at !== undefined ? [')'] : ['.', ')'];
    let hit = -1;
    let numbered = false;
    for (const sign of signs) {
      if (hit >= 0) break;
      for (let i = from; i < to; i++) {
        const x = numberOf(lines[i]);
        // Of "п 1" and "п а" the article has one kind only.
        if (x && x.sign !== '.' && sign !== '.') numbered = true;
        if (x?.sign !== sign) continue;
        numbered = true;
        if (x.n === n) {
          hit = i;
          break;
        }
      }
    }
    // The parts of an article of the ТК have no numbers: its points stand in the first one as a rule.
    if (hit < 0 && !numbered && level === 0 && n === '1' && asked.length > 1) continue;
    if (hit < 0) return numbered ? { absent: name } : {};
    at = hit;
    const own = numberOf(lines[hit])!.sign;
    from = hit + 1;
    const end = lines.findIndex((l, i) => i > hit && i < to && ['.', ...(own === '.' ? [] : [')']), ...(own === 'letter' ? ['letter'] : [])].includes(numberOf(l)?.sign ?? ''));
    if (end >= 0) to = end;
  }
  return at === undefined ? {} : { at };
}

function placeIn(names: ActNames, phrase: string): NamedAct | undefined {
  // "п 2 ст 1064 гк рф": the file lists some points only.
  const rule = RULE_POINT.exec(phrase);
  const rules = rule && names.get('пдд');
  if (rules) return { ...rules, point: rule[1].replace(/ /g, '.') };
  const pointed = ACT_POINT.exec(phrase);
  if (pointed) {
    const act = pointed[2];
    const nominative = act.replace(/^постановления(?= )/, 'постановление').replace(/^пленума(?= )/, 'пленум').replace(/^приказа(?= )/, 'приказ').replace(/^правил(?= )/, 'правила').replace(/^положения(?= )/, 'положение');
    for (const name of [act, nominative, nominative.replace(/^(пленум (?:n )?\d+) об? .*$/, '$1'), act.replace(/^(?:правил|положени|порядк)\p{L}* /u, '')]) {
      const found = lookUp(names, name);
      if (found && !found.label) return { ...found, point: pointed[1].replace(/ /g, '.') };
    }
  }
  const point = POINT.exec(phrase)?.[0];
  const rest = point ? phrase.slice(point.length) : phrase;
  const article = point ? lookUp(names, rest) : undefined;
  const found = article ?? articleOf(names, rest);
  return found && (point ? { ...found, unmatched: point.trim() } : found);
}

/** "ст 99 закона об исполнительном производстве": the act by its name, the article to be found in its text. */
function articleOf(names: ActNames, phrase: string): NamedAct | undefined {
  const m = /^(ст(?:ать\p{L}*)?|гл(?:ав\p{L}*)?|разд(?:ел\p{L}*)?) (\d.*)$/u.exec(phrase);
  if (!m) return undefined;
  const unit = m[1].startsWith('гл') ? 'chapter' : m[1].startsWith('разд') ? 'section' : undefined;
  const words = m[2].split(' ');
  // "ст 5 44 фз": the first number that leaves a name.
  for (let n = 1; n < words.length && /^\d+$/.test(words[n - 1]); n++) {
    // The number of a law is no part of that of the article.
    if (words[n] === 'фз') break;
    const name = words.slice(n).join(' ');
    const act = lookUp(names, ONLY_CODE.test(name) ? `${name} рф` : name);
    if (act && !act.label) return { ...act, article: words.slice(0, n).join('.'), ...(unit ? { unit } : {}) };
  }
  return undefined;
}

/** The other parts of a code that was adopted in several: "Гражданский кодекс РФ (часть третья)". */
export function otherParts(names: ActNames, act: NamedAct): NamedAct[] {
  const code = act.name.split(' (часть ')[0];
  if (code === act.name) return [];
  const parts = new Map([...names.values()].filter((a) => !a.label && a.id !== act.id && a.name.startsWith(`${code} (часть `)).map((a) => [a.id, a]));
  return [...parts.values()];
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
