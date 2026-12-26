// The order of acts for a question in the words of the law: which of the acts with these words holds the rule asked for.
import type { Bank } from '../base/bank.js';

export interface NormCandidate {
  id: number;
  /** Positions of every word group in the text. */
  lists: number[][];
  /** How many word groups stand in the title. */
  inTitle: number;
}

export interface NormContext {
  bank: Bank;
  /** Width of the narrowest place that has a position of every list. */
  spanOf: (lists: number[][]) => number;
  /** Every form of each word group, upper case. */
  forms: string[][];
  /** Codes and laws, those that only change or enact others left out. */
  isLaw: (id: number) => boolean;
  isAmending: (id: number) => boolean;
  isBudget: (id: number) => boolean;
  /** Positions of the words "Статья", "Глава". */
  headings: (id: number) => number[] | undefined;
  /** Packed dates of the documents. */
  dates: ArrayLike<number | undefined>;
}

/** An occurrence beyond this many tells nothing of what the act is about. */
const COUNTED = 16;
/** Words from "Статья" to the end of a heading with the words asked for, besides those words: its number and the small ones. */
const HEADING_REST = 9;
/** What an article adds whose heading is the words asked for and no more. */
const HEADING = 13;
/** Acts whose titles are read: the best by the text, and the best by the number of words in the title. */
const READ_TITLES = 200;
/** Years of a packed date, whatever they are counted from. */
const yearOf = (packed = 0): number => packed >> 9;
/** What an act loses whose title was not looked at. */
const NOT_READ = 6;

/** Explains or decides a case: the rule itself is elsewhere, and may have changed since. */
const NO_RULE = /^[<"]*(?:Совместное )?(?:\S*письмо|Информаци|Разъяснени|Телеграмма|Решение (?:Судебной|Верховн|ВАС|Высшего Арб)|(?:Кассационное |Апелляционное )?[Оо]пределение|Обзор|Доклад|Справочная|Протокол|КонсультантПлюс|Методические|Тематический|Памятка|Паспорт|План|Заключение|Выписка|Рекомендаци)|Обзор\p{L}* (?:судебн|практик)|"О(?: проекте закона| Законе| проведении мониторинга| мониторинге| докладе|б итогах|б отзыве|б отчете)|руководств\p{L}+ по соблюдению|проверочн\p{L}+ лист|типов\p{L}+ (?:дополнительн\p{L}+ )?(?:профессиональн|образовательн)|профессионального стандарта|квалификационн\p{L}+ (?:экзамен|требовани)/iu;
/** "Изменение N 3 к СП 4.13130.2013": the rules themselves are another document. */
const CHANGES_A_STANDARD = /Изменени\p{L}*(?: N ?\d+)? (?:N ?\d+ )?к (?:СП|СНиП|ГОСТ|своду правил)(?!\p{L})/iu;
/** Lists of materials and prices: every material is named there with its sizes, which reads like a rule. */
const PRICES = /классификатор\p{L}* строительн|строительн\p{L}+ ресурс|сметн\p{L}+ (?:норм|расцен|цен)|расценк|(?<!\p{L})(?:ГЭСН|ФЕР|ТЕР|ФССЦ)(?!\p{L})/iu;
/** Whether it explains, reports or decides, by its title. */
export const holdsNoRule = (title: string): boolean => NO_RULE.test(title) || CHANGES_A_STANDARD.test(title) || PRICES.test(title);
const CONSTITUTIONAL = /^Постановление Конституционного/iu;
/** Binds one agency, one company or one trade. */
const NARROW = /(?<!\p{L})(?:(?:Отраслев|Межотраслев|Региональн)\p{L}+ (?:тарифн\p{L}+ )?соглашени\p{L}+|Банк\p{L}* России|Вооруженн\p{L}+ Сил|РЖД|Госкорпораци\p{L}*|Росатом|Роскосмос|(?:в|при) (?:систем|орган|центральн\p{L}+ аппарат|учреждени|организаци|министерств|федеральн\p{L}+ (?:служб|агентств|казначейств|орган)|федеральном медико|управлени|следственн|войск|сельск)\p{L}*|подведомственн\p{L}+|ГОСТ|Арктическ\p{L}+|Министра обороны|(?<=^Приказ (?:Росгвардии|МВД|ФСИН|ФСБ|ФСО|МЧС|СВР|Минобороны)[^"]*)(?:Росс|N)|(?<=^Приказ )(?:Росгвардии|МВД|ФСИН|ФСБ|ФСО|МЧС|СВР)|образующихся в (?:процессе )?деятельности(?! государственных органов)|Административн\p{L}+ регламент\p{L}*|(?:Совет\p{L}* депутатов|администраци\p{L}*|глав\p{L}) [^"]*?(?:городск|муниципальн|сельск|район)\p{L}*[^"]*|федеральн\p{L}+ государственн\p{L}+ (?:гражданск\p{L}+ )?служащ\p{L}+)/iu;
/** What is taught at schools and universities: every subject of life is named there, none is ruled. */
const CURRICULUM = /(?:федеральн|примерн|типов|образовательн|рабоч)\p{L}+ (?:[\p{L}]+ ){0,3}(?:образовательн\p{L}+ |рабоч\p{L}+ |учебн\p{L}+ )?(?:программ|план)\p{L}* [^"]{0,60}(?:образовани|учебн|предмет)|образовательн\p{L}+ (?:программ|стандарт)|учебн\p{L}+ предмет/iu;
const ASKS_FOR_TEACHING = /^(?:ШКОЛ|УЧЕБ|УЧЕНИ|УРОК|УЧИТЕЛ|ПЕДАГОГ|ОБУЧ|ОБРАЗОВА|СТУДЕНТ|ВУЗ|ЭКЗАМЕН|ФГОС|ПРОГРАММ|СТАНДАРТ|ПРЕПОДАВА)/;
/** Rules for everybody beside the laws: decrees of the Government, sanitary rules, the fire codes. */
const FOR_ALL = /^Постановление (?:Правительства|Пленума)|^Постановление Главного государственного санитарного врача[^"]*"Об? утверждении (?:санитарн|СанПиН|СП)|^Приказ МЧС России[^"]*"Об утверждении свода правил/iu;
/** Words of titles that tell nothing of the subject; those of the second list tell little. */
const EMPTY = /^(?:УТВЕРЖДЕНИИ|РОССИЙСКОЙ|ФЕДЕРАЦИИ|РОССИИ|НЕКОТОР\p{L}+|ОТДЕЛЬН\p{L}+|ВОПРОС\p{L}*|ТАКЖЕ|СФЕРЕ|ОБЛАСТИ|КОДЕКС|ФЕДЕРАЛЬН\p{L}+)$/u;
const COMMON = /^(?:ПОРЯД\p{L}+|ПРАВИЛ\p{L}*|ФОРМ\p{L}*|ТРЕБОВАНИ\p{L}+|ПРОВЕДЕНИ\p{L}+|ОСУЩЕСТВЛЕНИ\p{L}+|ОБЕСПЕЧЕНИ\p{L}+|ПЕРЕЧ\p{L}+|РАЗМЕР\p{L}*|СРОК\p{L}*|ОСНОВ\p{L}*)$/u;
export const weightOf = (word: string): number => (word.length < 4 && !/\d/.test(word) ? 0 : EMPTY.test(word) ? 0 : COMMON.test(word) ? 0.4 : 1);

const wordsOf = (text: string): string[] => text.toUpperCase().replace(/Ё/g, 'Е').match(/[\p{L}\d]+/gu) ?? [];

/** The name of an act without its kind, date and number: what stands in the quotes. */
export function nameOf(title: string): string {
  const own = title.split(/ \(вместе с /)[0].replace(/ \((?:ред\.|с изм|зарегистрировано|утв\.|подготовлен|материал)[^)]*\)?/giu, '');
  const from = own.search(/["<]/);
  return from < 0 ? own : own.slice(from + 1).replace(/[">]\s*(?:от \d.*)?$/u, '').replace(/,? и о (?:внесении изменений|признании).*$/u, '');
}

/** How well a title fits: the share of the words asked for that it has, and the share of its own words that were asked for. */
export function titleFit(title: string, forms: string[][]): { asked: number; own: number } {
  const groups = forms.map((f) => new Set(f));
  const words = wordsOf(nameOf(title));
  const have = new Set(words);
  let [all, held] = [0, 0];
  for (const g of forms) {
    const w = Math.max(0, ...g.slice(0, 8).map(weightOf));
    all += w;
    if (g.some((f) => have.has(f))) held += w;
  }
  let [total, asked] = [0, 0];
  for (const w of have) {
    const weight = weightOf(w);
    total += weight;
    if (groups.some((g) => g.has(w))) asked += weight;
  }
  return { asked: all ? held / all : 0, own: total ? asked / total : 0 };
}

/** What the title says of an act: whether it is about the question, a rule at all, and a rule for everybody. */
export function titleScore(title: string, forms: string[][]): { score: number; devoted: boolean } {
  const fit = titleFit(title, forms);
  let devoted = fit.asked >= 0.6 || fit.own >= 0.8;
  let score = 9 * fit.asked ** 2 + 7 * fit.own ** 2;
  if (NO_RULE.test(title) || CONSTITUTIONAL.test(title)) {
    score -= NO_RULE.test(title) ? 7 : 3;
    devoted = false;
  }
  if (CHANGES_A_STANDARD.test(title) || (PRICES.test(title) && !forms.some((f) => f.some((w) => /^(?:СМЕТ|РАСЦЕНК|РЕСУРС|КЛАССИФИКАТОР)/.test(w))))) {
    score -= 8;
    devoted = false;
  }
  if (CURRICULUM.test(title) && !forms.some((f) => f.some((w) => ASKS_FOR_TEACHING.test(w)))) {
    score -= 8;
    devoted = false;
  }
  const narrow = NARROW.exec(title)?.[0];
  // Unless it is the one asked about.
  if (narrow && !wordsOf(narrow).some((w) => w.length > 3 && forms.some((f) => f.includes(w)))) {
    score -= 8;
    devoted = false;
  }
  return { score, devoted };
}

/** The words of a rule stand within this many others. */
const CLOSE = 12;
/** The share of the words asked for that a heading has to have. */
const MOST = 0.7;
/** How much a heading has to fit to be about them. */
const HEADING_ABOUT = 0.35;

/** The scores of the candidates, and those with the subject asked for in their name, in the heading of an article or in one place of a law. */
export function rankNorms(candidates: NormCandidate[], ctx: NormContext): { scores: Map<number, number>; devoted: Set<number> } {
  const devoted = new Set<number>();
  const scores = new Map<number, number>();
  // "без", "при" stand anywhere: they tell nothing of the place.
  const telling = ctx.forms.map((f, i) => (f.some((w) => w.length > 3 || /\d/.test(w)) ? i : -1)).filter((i) => i >= 0);
  const kept = telling.length ? telling : ctx.forms.map((_, i) => i);
  const n = kept.length;
  const newest = candidates.reduce((m, c) => Math.max(m, yearOf(ctx.dates[c.id])), 0);
  for (const { id, lists: all } of candidates) {
    const lists = kept.map((i) => all[i]);
    const span = n > 1 ? ctx.spanOf(lists) : 0;
    let score = 0;
    for (const l of lists) score += 0.3 * Math.log2(1 + Math.min(l.length, COUNTED));
    if (n > 1) score += (4 + 2 * n) * Math.sqrt(n / Math.max(n, span + 1));
    if (ctx.isAmending(id)) score -= 9;
    else if (ctx.isLaw(id)) {
      score += span <= n + CLOSE ? 5 : 3;
      let best = 0;
      for (const p of ctx.headings(id) ?? []) {
        const within = lists.map((l) => after(l, p) - p).filter((d) => d < n + HEADING_REST);
        // Most of the words will do: "восстановление срока принятия наследства" is «Принятие наследства по истечении установленного срока».
        if (within.length < 2 && n > 1) continue;
        if (within.length < n * MOST) continue;
        // Its number is a word or two.
        const fit = (within.length / n) ** 3 * Math.min(1, (within.length + 2) / Math.max(...within));
        if (fit > best) best = fit;
      }
      if (best >= HEADING_ABOUT || (n > 2 && span <= n + CLOSE)) devoted.add(id);
      score += HEADING * best;
    }
    if (ctx.isBudget(id)) score -= 5;
    // An order of twenty years ago is seldom the one that governs.
    else if (!ctx.isLaw(id)) score -= Math.min(4, Math.max(0, newest - yearOf(ctx.dates[id])) / 5);
    scores.set(id, score);
  }
  const best = (by: (c: NormCandidate) => number): NormCandidate[] => [...candidates].sort((a, b) => by(b) - by(a)).slice(0, READ_TITLES);
  const read = new Set([...best((c) => scores.get(c.id)!), ...best((c) => c.inTitle * 100 + scores.get(c.id)!)].map((c) => c.id));
  for (const { id } of candidates) {
    if (!read.has(id)) {
      scores.set(id, scores.get(id)! - NOT_READ);
      continue;
    }
    let title = '';
    try {
      title = ctx.bank.card(id).title ?? '';
    } catch {
      // the card cannot be read: the text alone counts
    }
    const named = titleScore(title, ctx.forms);
    if (named.devoted && !ctx.isAmending(id)) devoted.add(id);
    scores.set(id, scores.get(id)! + named.score + (FOR_ALL.test(title) ? 1.5 : 0));
  }
  return { scores, devoted };
}

/** The first number of an ascending list that is greater. */
function after(list: number[], from: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] <= from) lo = mid + 1;
    else hi = mid;
  }
  return list[lo] ?? Infinity;
}
