/**
 * Numbers in the ways documents write them. "50000 рублей" is also "50 000 рублей", "50 тыс. руб.", "пятидесяти тысяч
 * рублей"; "13%" is "13 процентов". A number is never found inside of a longer one: "50 000" is not in "250 000".
 */

const HUNDREDS = ['', '(?:сто|ста)', '(?:двести|двухсот|двумстам)', '(?:триста|трехсот|тремстам)', '(?:четыреста|четырехсот|четыремстам)', ...['пят', 'шест', 'сем', 'восем', 'девят'].map((s) => `(?:${s}ьсот|${s === 'восем' ? 'восьм' : s}исот|${s === 'восем' ? 'восьм' : s}истам)`)];
const TENS = ['', '', 'двадцат[ьи]', 'тридцат[ьи]', '(?:сорок|сорока)', ...['пят', 'шест', 'сем'].map((s) => `${s}(?:ь|и)десяти?`), '(?:восемьдесят|восьмидесяти)', '(?:девяносто|девяноста)'];
const TEENS = ['десят[ьи]', ...['один', 'две', 'три', 'четыр', 'пят', 'шест', 'сем', 'восем', 'девят'].map((s) => `${s}надцат[ьи]`)];
const UNITS = ['', '(?:один|одна|одно|одного|одной|одну|одному)', '(?:два|две|двух|двум)', '(?:три|трех|трем)', '(?:четыре|четырех|четырем)', 'пят[ьи]', 'шест[ьи]', 'сем[ьи]', '(?:восемь|восьми)', 'девят[ьи]'];

/** A number below a thousand in words, in the cases acts use. */
function below1000(n: number): string {
  const [h, rest] = [Math.floor(n / 100), n % 100];
  return [HUNDREDS[h], ...(rest >= 10 && rest < 20 ? [TEENS[rest - 10]] : [TENS[Math.floor(rest / 10)], UNITS[rest % 10]])].filter(Boolean).join(' ');
}

const ANY_WORD = [...HUNDREDS, ...TENS, ...TEENS, ...UNITS].filter(Boolean).join('|');
/** Not the end of a longer number in words, nor its beginning. */
const WORDS_FROM = `(?<!\\p{L})(?<!(?<!\\p{L})(?:${ANY_WORD}|тысяч\\p{L}?|миллион\\p{L}*|целых и|целых) )`;
const WORDS_TO = `(?!\\p{L}|\\.?[ ](?:${ANY_WORD}|тысяч\\p{L}*|миллион\\p{L}*|миллиард\\p{L}*|тыс|млн|млрд|целы[хй]|целая|десят(?:ая|ой|ых)|сот(?:ая|ой|ых))(?!\\p{L}))`;

/** A whole number in words, or nothing for those no act writes so. */
function inWords(value: number): string | undefined {
  if (!Number.isInteger(value) || value <= 0 || value >= 1e12) return undefined;
  const out: string[] = [];
  let rest = value;
  for (const [size, name] of [[1e9, 'миллиард\\p{L}*'], [1e6, 'миллион\\p{L}*'], [1e3, 'тысяч\\p{L}*']] as const) {
    const n = Math.floor(rest / size);
    if (n) out.push(n === 1 && size === 1e3 && !out.length ? `(?:${UNITS[1]} )?(?<!\\d[  ]?)${name}` : `${below1000(n)} ${name}`);
    rest %= size;
  }
  if (rest) out.push(below1000(rest));
  return out.join(' ');
}

/** "0,5" as "ноль целых пять десятых", "пять десятых"; "1,5" also as "полутора". */
function partsInWords(whole: number, parts: string): string | undefined {
  if (parts.length > 2 || !Number(parts)) return undefined;
  const of = parts.length === 1 ? 'десят\\p{L}+' : 'сот\\p{L}+';
  const few = below1000(Number(parts)).replace('(?:один|одна|одно|одного|одной|одну|одному)', '(?:одна|одной|одну)');
  const main = whole ? `${below1000(whole % 1000)} цел\\p{L}+(?: и)? ${few} ${of}` : `(?:ноль целых(?: и)? )?${few} ${of}`;
  if (!whole && parts === '5') return `(?:половин\\p{L}+|${main})`;
  return whole === 1 && parts === '5' ? `(?:полтора|полутора|${main})` : main;
}

const GROUPED = (n: number): string => String(n).replace(/\B(?=(?:\d{3})+$)/g, '[  ]?');
const FROM = '(?<!\\d[.,]?)(?<!\\d[  ](?=\\d{3}(?!\\d)))';
const TO = '(?!\\d|,\\d|[  ]\\d{3}(?!\\d))';
const SCALE = '(?:тыс(?:яч\\p{L}*|\\.)?|млн\\.?|млрд\\.?|миллион\\p{L}*|миллиард\\p{L}*)(?!\\p{L})';
const SIZES: [number, string, RegExp][] = [
  [1e3, 'тыс(?:яч\\p{L}*|\\.)?', /^тыс/],
  [1e6, '(?:млн\\.?|миллион\\p{L}*)', /^(?:млн|миллион)/],
  [1e9, '(?:млрд\\.?|миллиард\\p{L}*)', /^(?:млрд|миллиард)/],
];

/** All the ways to write a number; `scaled` = it had a word such as "тыс." after it. */
function written(whole: number, parts: string, scale: number, counted: boolean): string {
  const ways: string[] = [];
  const value = Math.round(Number(`${whole}.${parts || 0}`) * scale * 1000) / 1000;
  const digits = (n: number): string => {
    const [a, b] = String(n).split('.');
    return `${FROM}${GROUPED(Number(a))}${b ? `[,.]${b}0?${TO}` : `(?:,0+(?!\\d))?${TO}`}`;
  };
  // Of a bare number a longer sum may follow: "50" stands before "тыс." as well.
  ways.push(digits(value) + (counted ? `(?![  ]?${SCALE})` : ''));
  for (const [size, name] of SIZES) {
    const n = value / size;
    if (n >= 0.1 && Number.isInteger(Math.round(n * 1e6) / 1000)) ways.push(`${digits(Math.round(n * 1000) / 1000)}[  ]?${name}(?!\\p{L})`);
  }
  const words = parts && scale === 1 ? partsInWords(whole, parts) : inWords(value);
  if (words && (counted || scale > 1 || value >= 1000)) ways.push(`${WORDS_FROM}${words}${WORDS_TO}`);
  return `(?:${ways.join('|')})`;
}

const VALUES = new Map<string, number>();
for (const [list, step, from] of [[HUNDREDS, 100, 0], [TENS, 10, 0], [TEENS, 1, 10], [UNITS, 1, 0]] as const) list.forEach((p, i) => p && VALUES.set(p, i * step + from));
const WORD_VALUES = [...VALUES].map(([p, v]) => [new RegExp(`^${p}$`, 'u'), v] as const);
const valueOf = (word: string): number | undefined => WORD_VALUES.find(([re]) => re.test(word))?.[1];
const COUNTED = /^(?:раз|лет|год|месяц|недел|дн|ден|час|минут|рабоч|календарн|руб|процент|мрот|кратн|базов)/u;

/** Numbers in words as figures, "шестисот тысяч рублей" as "600000 рублей"; a small one only when it counts something. */
function withFigures(text: string): string {
  const words = text.split(' ');
  const out: string[] = [];
  for (let i = 0; i < words.length; ) {
    let [sum, part, j, sized] = [0, 0, i, false];
    for (; j < words.length; j++) {
      const v = valueOf(words[j]);
      if (v !== undefined) part += v;
      else if (j > i && /^тысяч\p{L}{0,2}$/u.test(words[j])) [sum, part, sized] = [sum + (part || 1) * 1e3, 0, true];
      else if (j > i && /^миллион\p{L}{0,2}$/u.test(words[j])) [sum, part, sized] = [sum + (part || 1) * 1e6, 0, true];
      else break;
    }
    if (j > i && (sized || COUNTED.test(words[j] ?? ''))) {
      out.push(String(sum + part));
      i = j;
    } else out.push(words[i++]);
  }
  return out.join(' ');
}

const literal = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[  ]');
const NUMBER = new RegExp(`(?<![\\d.,/№-])(?<!(?:№|(?<!\\p{L})n) )(\\d{1,3}(?: \\d{3})+|\\d+)(?:,(\\d{1,3}))?(?![\\d/]|[.-]\\d|-\\p{L})(?: ?(${SCALE}))?`, 'gu');
const RUBLES = '[.  ]*(?:\\([^)]{0,90}\\)[  ]*)?(?:руб(?:л\\p{L}*|\\.)?|₽)';
/** "от сорока пяти тысяч до пятидесяти тысяч рублей": the lower end has no rubles; "от 5 до 10 тысяч рублей" is not about 5. */
const RUBLES_LATER = '(?=[  ]до[  ][^.;()]{1,60}?[  ]руб)';
const LOWER_END = 100;
/** The usual fractions in words. */
const NTH: Record<string, string> = {
  2: 'втор\\p{L}+', 3: 'трет\\p{L}+', 4: 'четверт\\p{L}+', 5: 'пят(?:ая|ой|ую|ых)', 6: 'шест(?:ая|ой|ую|ых)', 8: 'восьм(?:ая|ой|ую|ых)', 10: 'десят(?:ая|ой|ую|ых)',
  130: 'сто ?тридцат\\p{L}+', 150: 'сто ?пятидесят\\p{L}+', 300: 'трехсот\\p{L}+', 360: 'трехсот ?шестидесят\\p{L}+',
};
const MANY: Record<string, string> = { 1: 'одн(?:а|ой|у)', 2: 'дв(?:е|ух|умя)', 3: 'тр(?:и|ех|емя)' };
const FRACTION = /^(\d)\/(\d{1,3})(?=$| \p{L})/u;
const TAILS: [RegExp, string][] = [
  [/^ (?:дн(?:ей|я)|день)(?!\p{L})/u, '[  ](?:\\([^)]{0,40}\\)[  ])?(?:(?:календарн|рабоч|банковск)\\p{L}+[  ])?(?:день|дн(?:я|ей|ям|ями|ях))(?!\\p{L})'],
  [/^ ?(?:%|процент\p{L}*)/u, '[  ]?(?:%|процент\\p{L}*)'],
  [/^ ?(?:₽|руб(?:\.|л\p{L}*)?(?!\p{L}))/u, RUBLES],
  [/^ (?:лет|год(?:а|ов)?)(?!\p{L})/u, '[  ](?:лет|год\\p{L}*)'],
];

export const fold = (s: string): string => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\S\n]+/g, ' ');

/** A substring looked for; one with a number in every way to write it. */
export interface Wanted {
  asked: string;
  /** Takes the text in small letters with "е" for "ё". */
  test(low: string): boolean;
  /** What stands there, without repeats. */
  forms(low: string): string[];
}

export function wanted(text: string, exact = false): Wanted {
  const asked = fold(text);
  const source = exact || !/[\d\p{L}]/u.test(asked) ? undefined : patternOf(asked);
  if (!source) return { asked, test: (low) => low.includes(asked), forms: (low) => (low.includes(asked) ? [asked] : []) };
  const one = new RegExp(source, 'u');
  const all = new RegExp(source, 'gu');
  return { asked, test: (low) => one.test(low), forms: (low) => [...new Set([...low.matchAll(all)].map((m) => m[0]))] };
}

/** Any of several substrings. */
export const anyOf = (ways: Wanted[]): Wanted => (ways.length === 1 ? ways[0] : { asked: ways.map((w) => w.asked).join('|'), test: (low) => ways.some((w) => w.test(low)), forms: (low) => ways.flatMap((w) => w.forms(low)).filter((f) => !ways.some((w) => w.asked === f)) });

/** A regular expression for a text with numbers, nothing for one without. */
function patternOf(asked: string): string | undefined {
  const fraction = FRACTION.exec(asked);
  if (fraction && NTH[fraction[2]] && MANY[fraction[1]]) {
    const words = `(?<!\\p{L})${MANY[fraction[1]]} ${NTH[fraction[2]]}(?!\\p{L})`;
    return `(?:(?<!\\d)${literal(fraction[0])}(?!\\d)|${words})${literal(asked.slice(fraction[0].length))}`;
  }
  const text = withFigures(asked);
  let out = '';
  let at = 0;
  let found = false;
  NUMBER.lastIndex = 0;
  for (const m of text.matchAll(NUMBER)) {
    if (m.index < at) continue;
    found = true;
    out += literal(text.slice(at, m.index));
    at = m.index + m[0].length;
    const scale = SIZES.find(([, , re]) => m[3] && re.test(m[3]))?.[0] ?? 1;
    const rest = text.slice(at);
    const whole = Number(m[1].replace(/ /g, ''));
    out += written(whole, m[2] ?? '', scale, /^ ?(?:%|₽|\p{L})/u.test(rest));
    const tail = TAILS.find(([re]) => re.test(rest));
    if (tail) {
      out += tail[1] === RUBLES && whole * scale >= LOWER_END ? `(?:${RUBLES}|${RUBLES_LATER})` : tail[1];
      at += tail[0].exec(rest)![0].length;
    }
  }
  if (found) return `${out}${literal(text.slice(at))}`;
  // "12.21", "44-фз": no sums, but not inside of a longer number either.
  if (!/^\d|\d$/.test(asked)) return undefined;
  return `${/^\d/.test(asked) ? '(?<!\\d)' : ''}${literal(asked)}${/\d$/.test(asked) ? '(?!\\d)' : ''}`;
}
