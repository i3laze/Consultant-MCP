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

/** Endings that verbs and names share: "требую" and "статью", "плати" and "статьи". */
const SHARED = new Set(['У', 'Ю', 'И', 'Й', 'Ь', 'ЕМ', 'ИМ']);
/** "Судья", "семья", "соглашенье": not endings of a word without the soft sign ("суд", "семь"). */
const SOFT = new Set(['ЬЯ', 'ЬЕ', 'ЬИ', 'ЬЮ', 'ЬЯМ', 'ЬЯМИ', 'ЬЯХ', 'ЬЕВ']);
/** Nouns in -ие and -ия. */
const NOUN_IE = new Set(['ИЯ', 'ИЮ', 'ИИ', 'ИЕМ', 'ИЯМ', 'ИЯМИ', 'ИЯХ', 'ИЕВ']);
/** Full adjectives. */
const FULL = new Set(['ЫЙ', 'ОЕ', 'ЕЕ', 'АЯ', 'ЯЯ', 'ЫЕ', 'ЫХ', 'ИХ', 'ЫМ', 'ИМ', 'ЫМИ', 'ИМИ', 'ОГО', 'ЕГО', 'ОМУ', 'ЕМУ', 'УЮ', 'ЮЮ', 'ОЙ', 'ЕЙ']);
/** After these letters an adjective has -ий, -ие instead of -ый, -ые. */
const I_FOR_Y = /[ГКХЖШЧЩ]$/;

const isVerbal = (ending: string): boolean => ending.endsWith('СЯ') || ending.endsWith('СЬ') || (VERBAL.has(ending) && !SHARED.has(ending));
const VERBAL = new Set(VERB);

/** Whether one word can have both endings after this stem: "верн-уть" is not "верн-ый", "плат-ит" is not "плат-а". */
export function samePattern(stem: string, a: string, b: string): boolean {
  if (a === b) return true;
  const verbs = Number(isVerbal(a)) + Number(isVerbal(b));
  if (verbs === 2) return true;
  if (verbs === 1) {
    const other = isVerbal(a) ? b : a;
    // "требу-я", "возвраща-я".
    return SHARED.has(other) || (other === 'Я' && VOWEL.includes(stem[stem.length - 1]));
  }
  if (SOFT.has(a) || SOFT.has(b)) return pair(a, b, (x, y) => SOFT.has(x) && (SOFT.has(y) || y === 'ЕЙ' || (x === 'ЬЮ' && (y === 'Ь' || y === 'И'))));
  if (NOUN_IE.has(a) || NOUN_IE.has(b)) return pair(a, b, (x, y) => NOUN_IE.has(x) && (NOUN_IE.has(y) || y === 'ИЕ' || y === 'ИЙ'));
  // "предложен-ие" is not "предложен-ы", "тяжк-ие" is "тяжк-и".
  if (!I_FOR_Y.test(stem)) {
    if (pair(a, b, (x, y) => (x === 'ИЕ' || x === 'ИЙ') && y !== 'ИЕ' && y !== 'ИЙ' && !(FULL.has(y) && !y.startsWith('Ы')))) return false;
  }
  return true;
}
const pair = (a: string, b: string, test: (x: string, y: string) => boolean): boolean => test(a, b) || test(b, a);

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

/** Three letters that are a noun as a rule: "суд", "дом", "муж"; not a pronoun, a preposition or an abbreviation without a vowel. */
const SHORT_NOUN = /^(?:[БВГДЖЗКЛМНПРСТФХЦЧШЩ][АЕИОУЫЭЮЯ][БВГДЖЗКЛМНПРСТФХЦЧШЩ]|АКТ|ИСК)$/;
const NOT_A_NOUN = new Set(['ТОМ', 'ТЕМ', 'ЧЕМ', 'КЕМ', 'КОМ', 'ТЕХ', 'НИХ', 'НИМ', 'НЕМ', 'НАС', 'ВАС', 'НАМ', 'ВАМ', 'ПОД', 'НАД', 'БЕЗ', 'КАК', 'ТАК', 'ТАМ', 'ТУТ', 'ВОТ', 'НЕТ', 'БЫЛ', 'МОГ', 'ДАЛ', 'ВЕЛ', 'НЕС', 'РАЗ', 'ЛЕТ']);
const COMMON_CASES = ['А', 'У', 'Е', 'АМ', 'АМИ', 'АХ'];

/** Endings of a noun of three letters; undefined for another word. */
function shortEndings(word: string): ReadonlySet<string> | undefined {
  if (!SHORT_NOUN.test(word) || NOT_A_NOUN.has(word)) return undefined;
  const last = word[2];
  const own = 'ЖШЧЩ'.includes(last) ? ['ЕМ', 'И', 'ЕЙ'] : last === 'Ц' ? ['ЕМ', 'Ы', 'ЕВ'] : ['ОМ', 'ГКХ'.includes(last) ? 'И' : 'Ы', 'ОВ'];
  if (word === 'МУЖ') own.push('ЬЯ', 'ЬЯМ', 'ЬЯМИ', 'ЬЯХ');
  if (word === 'ДЕЛ' || word === 'ЛИЦ') own.push('О');
  return new Set([...COMMON_CASES, ...own]);
}

/** Common nouns whose forms the endings cannot tell from other words ("мать" / "мат", "пеня" / "пена") or whose stem changes ("день" / "дня"). */
const E_FUTURE = ['У', 'ЕШЬ', 'ЕТ', 'ЕМ', 'ЕТЕ', 'УТ'];
const ADJECTIVE = ['ЫЙ', 'АЯ', 'ОЕ', 'ЫЕ', 'ОГО', 'ОМУ', 'ЫМ', 'ОМ', 'ОЙ', 'УЮ', 'ЫХ', 'ЫМИ'];
/** Forms of a verb whose stem changes: "украсть", "укра-л", "украд-ет", "украден". */
function verb(infinitive: string, past: string, future: string, passive: string): string {
  return [
    infinitive,
    ...['Л', 'ЛА', 'ЛО', 'ЛИ', 'В', 'ВШИЙ', 'ВШЕГО', 'ВШЕМУ', 'ВШИЕ', 'ВШИХ'].map((e) => past + e),
    ...E_FUTURE.map((e) => future + e),
    ...['', 'А', 'О', 'Ы'].map((e) => passive + e),
    ...ADJECTIVE.map((e) => passive + (passive.endsWith('Н') ? 'Н' : '') + e),
  ].join(' ');
}
/** "Дать", "передать", "продать": "данный" is a word of its own. */
function given(p: string): string {
  const present = ['ДАЕТ', 'ДАЮТ', 'ДАЕТСЯ', 'ДАЮТСЯ'];
  return ['ДАТЬ', 'ДАЛ', 'ДАЛА', 'ДАЛО', 'ДАЛИ', 'ДАВ', 'ДАМ', 'ДАШЬ', 'ДАСТ', 'ДАДИМ', 'ДАДИТЕ', 'ДАДУТ', 'ДАН', 'ДАНА', 'ДАНО', 'ДАНЫ', ...present, ...(p ? ADJECTIVE.map((e) => `ДАНН${e}`) : [])]
    .map((f) => p + f)
    .join(' ');
}
/** "Найти", "прийти", "выйти". */
function gone(p: string): string {
  const stem = p === 'ПРИ' ? 'ПРИД' : `${p}ЙД`;
  const passive = ['НА', 'ПРО'].includes(p) ? ['', 'А', 'О', 'Ы'].map((e) => `${stem}ЕН${e}`).concat(ADJECTIVE.map((e) => `${stem}ЕНН${e}`)) : [];
  return [`${p}ЙТИ`, ...['ШЕЛ', 'ШЛА', 'ШЛО', 'ШЛИ', 'ШЕДШИЙ', 'ШЕДШЕГО', 'ШЕДШИЕ', 'ШЕДШИХ'].map((f) => p + f), ...E_FUTURE.map((e) => stem + e), `${stem}Я`, ...passive].join(' ');
}

const PARADIGMS = [
  'МАТЬ МАТЕРИ МАТЕРЬЮ МАТЕРЕЙ МАТЕРЯМ МАТЕРЯМИ МАТЕРЯХ',
  'ДОЧЬ ДОЧЕРИ ДОЧЕРЬЮ ДОЧЕРЕЙ ДОЧЕРЯМ ДОЧЕРЯМИ ДОЧЕРЬМИ ДОЧЕРЯХ',
  'СЫН СЫНА СЫНУ СЫНОМ СЫНЕ СЫНОВЬЯ СЫНОВЕЙ СЫНОВЬЯМ СЫНОВЬЯМИ СЫНОВЬЯХ',
  'БРАТ БРАТА БРАТУ БРАТОМ БРАТЕ БРАТЬЯ БРАТЬЕВ БРАТЬЯМ БРАТЬЯМИ БРАТЬЯХ',
  'ДРУГ ДРУГА ДРУГУ ДРУГОМ ДРУГЕ ДРУЗЬЯ ДРУЗЕЙ ДРУЗЬЯМ ДРУЗЬЯМИ ДРУЗЬЯХ',
  'ДЕНЬ ДНЯ ДНЮ ДНЕМ ДНЕ ДНИ ДНЕЙ ДНЯМ ДНЯМИ ДНЯХ',
  'ПЕНЯ ПЕНИ ПЕНЕ ПЕНЮ ПЕНЕЙ ПЕНЕЮ ПЕНЯМ ПЕНЯМИ ПЕНЯХ',
  'ДОЛГ ДОЛГА ДОЛГУ ДОЛГОМ ДОЛГЕ ДОЛГИ ДОЛГОВ ДОЛГАМ ДОЛГАМИ ДОЛГАХ',
  'КРАЙ КРАЯ КРАЮ КРАЕМ КРАЕ КРАИ КРАЕВ КРАЯМ КРАЯМИ КРАЯХ',
  'БАНК БАНКА БАНКУ БАНКОМ БАНКЕ БАНКИ БАНКОВ БАНКАМ БАНКАМИ БАНКАХ',
  'ВИНА ВИНЫ ВИНЕ ВИНУ ВИНОЙ ВИНОЮ',
  'ДЕЛО ДЕЛА ДЕЛУ ДЕЛОМ ДЕЛЕ ДЕЛ ДЕЛАМ ДЕЛАМИ ДЕЛАХ',
  'СУД СУДА СУДУ СУДОМ СУДЕ СУДЫ СУДОВ СУДАМ СУДАМИ СУДАХ',
  'ЛЕД ЛЬДА ЛЬДУ ЛЬДОМ ЛЬДЕ ЛЬДЫ ЛЬДОВ ЛЬДАМ ЛЬДАМИ ЛЬДАХ',
  'ОГОНЬ ОГНЯ ОГНЮ ОГНЕМ ОГНЕ ОГНИ ОГНЕЙ ОГНЯМ ОГНЯМИ ОГНЯХ',
  'ВРЕМЯ ВРЕМЕНИ ВРЕМЕНЕМ ВРЕМЕНА ВРЕМЕН ВРЕМЕНАМ ВРЕМЕНАМИ ВРЕМЕНАХ',
  'ИМЯ ИМЕНИ ИМЕНЕМ ИМЕНА ИМЕН ИМЕНАМ ИМЕНАМИ ИМЕНАХ',
  'БРЕМЯ БРЕМЕНИ БРЕМЕНЕМ БРЕМЕНА БРЕМЕН БРЕМЕНАМ БРЕМЕНАМИ БРЕМЕНАХ',
  'СЕМЯ СЕМЕНИ СЕМЕНЕМ СЕМЕНА СЕМЯН СЕМЕНАМ СЕМЕНАМИ СЕМЕНАХ',
  'ЗНАМЯ ЗНАМЕНИ ЗНАМЕНЕМ ЗНАМЕНА ЗНАМЕН ЗНАМЕНАМ ЗНАМЕНАМИ ЗНАМЕНАХ',
  'СУДЬЯ СУДЬИ СУДЬЕ СУДЬЮ СУДЬЕЙ СУДЬЕЮ СУДЕЙ СУДЬЯМ СУДЬЯМИ СУДЬЯХ',
  'СЕМЬЯ СЕМЬИ СЕМЬЕ СЕМЬЮ СЕМЬЕЙ СЕМЬЕЮ СЕМЕЙ СЕМЬЯМ СЕМЬЯМИ СЕМЬЯХ',
  'КУПИТЬ КУПИЛ КУПИЛА КУПИЛО КУПИЛИ КУПЛЮ КУПИТ КУПИШЬ КУПИМ КУПИТЕ КУПЯТ КУПИВ КУПИВШИЙ КУПИВШЕГО КУПИВШЕМУ КУПИВШИЕ КУПИВШИХ КУПЛЕН КУПЛЕНА КУПЛЕНО КУПЛЕНЫ',
  'ЧАСТО',
  'ЧАЩЕ',
  'ЧАСТЬ ЧАСТИ ЧАСТЬЮ ЧАСТЕЙ ЧАСТЯМ ЧАСТЯМИ ЧАСТЯХ',
  'ЧАСТЫЙ ЧАСТАЯ ЧАСТОЕ ЧАСТЫЕ ЧАСТОГО ЧАСТОМУ ЧАСТЫМ ЧАСТОМ ЧАСТОЙ ЧАСТОЮ ЧАСТУЮ ЧАСТЫХ ЧАСТЫМИ',
  'ПИСЬМО ПИСЬМА ПИСЬМУ ПИСЬМОМ ПИСЬМЕ ПИСЕМ ПИСЬМАМ ПИСЬМАМИ ПИСЬМАХ',
  'ЗЕМЛЯ ЗЕМЛИ ЗЕМЛЕ ЗЕМЛЮ ЗЕМЛЕЙ ЗЕМЛЕЮ ЗЕМЕЛЬ ЗЕМЛЯМ ЗЕМЛЯМИ ЗЕМЛЯХ',
  'ДЕНЬГИ ДЕНЕГ ДЕНЬГАМ ДЕНЬГАМИ ДЕНЬГАХ',
  'СЕСТРА СЕСТРЫ СЕСТРЕ СЕСТРУ СЕСТРОЙ СЕСТРОЮ СЕСТЕР СЕСТРАМ СЕСТРАМИ СЕСТРАХ',
  'ДЕТИ ДЕТЕЙ ДЕТЯМ ДЕТЬМИ ДЕТЯХ',
  'ЛЮДИ ЛЮДЕЙ ЛЮДЯМ ЛЮДЬМИ ЛЮДЯХ',
  'СРЕДА СРЕДЫ СРЕДЕ СРЕДУ СРЕДОЙ СРЕДОЮ СРЕД СРЕДАМ СРЕДАМИ СРЕДАХ',
  'СРЕДИ',
  'СЕЛО СЕЛА СЕЛУ СЕЛОМ СЕЛЕ СЕЛ СЕЛАМ СЕЛАМИ СЕЛАХ',
  'КАМЕНЬ КАМНЯ КАМНЮ КАМНЕМ КАМНЕ КАМНИ КАМНЕЙ КАМНЯМ КАМНЯМИ КАМНЯХ',
  'ИДТИ ИДУ ИДЕШЬ ИДЕТ ИДЕМ ИДЕТЕ ИДУТ ШЕЛ ШЛА ШЛО ШЛИ ИДЯ ШЕДШИЙ',
  ...['НА', 'ПРИ', 'У', 'ВЫ', 'ПРО', 'ПЕРЕ', 'ЗА', 'ПО', 'ДО'].map((p) => gone(p)),
  ...['', 'ПЕРЕ', 'ПРО', 'ОТ', 'ВЫ', 'С', 'ИЗ', 'СОЗ', 'ПО', 'ПРИ', 'ЗА', 'ВОЗ'].map((p) => given(p)),
  verb('УКРАСТЬ', 'УКРА', 'УКРАД', 'УКРАДЕН'),
  verb('НАНЯТЬ', 'НАНЯ', 'НАЙМ', 'НАНЯТ'),
].map((p) => p.split(' '));
/** "Другом" is "другой" as well. */
const OF_TWO_WORDS = new Set(['ДРУГОМ']);
const paradigmOf = new Map(PARADIGMS.flatMap((p) => p.filter((f) => !OF_TWO_WORDS.has(f)).map((f): [string, string[]] => [f, p])));
const WHOLE: ReadonlySet<string> = new Set(['']);

/** Candidate stems of a word, longest first; the word itself is the first. Empty for words the model does not cover. */
export function stems(word: string): string[] {
  if (paradigmOf.has(word)) return [word];
  if (!inflectable(word)) return shortEndings(word) ? [word] : [];
  const out = [word];
  for (let n = 1; n <= Math.min(LONGEST, word.length - MIN_STEM); n++) {
    const stem = word.slice(0, -n);
    // A stem without a vowel is an abbreviation: ФСБУ is not ФСБ.
    if (isInflection(word.slice(-n)) && HAS_VOWEL.test(stem)) out.push(stem);
  }
  return out;
}

const VOWEL = 'АЕИОУЫЭЮЯ';
const HAS_VOWEL = new RegExp(`[${VOWEL}]`);
const isConsonant = (c: string | undefined): boolean => !!c && !VOWEL.includes(c) && c !== 'Ь' && c !== 'Ъ' && c !== 'Й';

/** Endings that follow a stem which lost its fleeting vowel (убытк-а, продавц-ом, сделк-ой). */
const AFTER_DROP = new Set(['А', 'Я', 'У', 'Ю', 'Е', 'И', 'Ы', 'ОМ', 'ЕМ', 'ОЙ', 'ЕЙ', 'ОЮ', 'ЕЮ', 'ОВ', 'ЕВ', 'АМ', 'ЯМ', 'АМИ', 'ЯМИ', 'АХ', 'ЯХ']);
/** Endings that follow a stem which gained one: the nominative or the genitive plural (убыток, сделок, продавец). */
const AFTER_INSERT = new Set(['']);

/** "Перечень", "уровень", "камень" without the vowel: "перечн-я". */
const AFTER_EN = new Set(['Я', 'Ю', 'Е', 'ЕМ', 'И', 'ЕЙ', 'ЯМ', 'ЯМИ', 'ЯХ']);
const SOFT_SIGN = new Set(['Ь']);
const AFTER_SOFTENED = new Set(['У', 'ЕШЬ', 'ЕТ', 'ЕМ', 'ЕТЕ', 'УТ', 'ЕТСЯ', 'УТСЯ']);
const SHORT_ADJECTIVE = new Set(['А', 'О', 'Ы']);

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
  const listed = paradigmOf.get(word);
  if (listed) return listed.filter((f) => f !== word).map((stem) => ({ stem, endings: WHOLE }));
  const out = new Map<string, ReadonlySet<string>>();
  const add = (stem: string, endings: ReadonlySet<string>): void => {
    if (stem.length >= MIN_STEM && stem !== word && !wordStems.includes(stem)) out.set(stem, endings);
  };
  // "Взыскать / взыщет", "отказать / откажет", "подписать / подпишет".
  const hard = /^(.*)(СК|(?<=КА)З|(?<=ПИ)С)АТЬ$/.exec(word);
  if (hard) add(hard[1] + { СК: 'Щ', З: 'Ж', С: 'Ш' }[hard[2]]!, AFTER_SOFTENED);
  // "Должен / должна", "виновен / виновны".
  if (/[БВДЖЗТЧ]ЕН$/.test(word)) add(`${word.slice(0, -2)}Н`, SHORT_ADJECTIVE);
  if (/[БВДЖЗТЧ]Н[АОЫ]$/.test(word)) add(`${word.slice(0, -2)}ЕН`, AFTER_INSERT);
  if (/ЕНЬ$/.test(word) && isConsonant(word[word.length - 4])) add(`${word.slice(0, -3)}Н`, AFTER_EN);
  for (const s of wordStems) {
    if (s.endsWith('Н') && isConsonant(s[s.length - 2]) && AFTER_EN.has(word.slice(s.length))) add(`${s.slice(0, -1)}ЕН`, SOFT_SIGN);
    const n = s.length;
    const last = s[n - 1];
    const vowel = s[n - 2];
    const before = s[n - 3];
    // Drop: убыток → убытк, продавец → продавц, владелец → владельц, боец → бойц, заем → займ.
    // The vowel stands only where nothing follows it: "самокат" is not "самок" with an ending.
    if (s === word && (last === 'К' || last === 'Ц') && (vowel === 'О' || vowel === 'Е') && isConsonant(before)) {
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

/**
 * "Налогов" is the genitive of "налог", and by its letters the beginning of "налоговый" as well: whether to leave the
 * adjective out. `known` tells which forms the dictionary of the bank has. "Готов" / "готовый" is one word: no "готами".
 */
export function isGenitivePlural(word: string, known: (form: string) => boolean): boolean {
  if (!/[ОЕ]В$/.test(word)) return false;
  const noun = word.slice(0, -2);
  return known(`${word}ОГО`) && ['АМИ', 'ЯМИ'].some((e) => known(noun + e));
}

/** True when `form` is an alternate stem plus one of its endings. */
export function alternateForm(form: string, alternates: AlternateStem[]): boolean {
  for (const a of alternates) if (form.startsWith(a.stem) && a.endings.has(form.slice(a.stem.length))) return true;
  return false;
}

/** True when `form` is a stem of `word` plus an inflectional ending of the same kind of word. */
export function sameLexeme(word: string, form: string, wordStems = stems(word)): boolean {
  if (form === word) return true;
  const listed = paradigmOf.get(word);
  if (listed) return listed.includes(form);
  if (word.length === MIN_STEM) return form.startsWith(word) && !!shortEndings(word)?.has(form.slice(MIN_STEM));
  for (const s of wordStems) {
    if (!form.startsWith(s)) continue;
    const ending = form.slice(s.length);
    if (isInflection(ending) && samePattern(s, word.slice(s.length), ending)) return true;
  }
  return false;
}
