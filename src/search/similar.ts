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
/** Forms whose titles are read to choose among them. */
const FORMS_READ = 300;
/** Forms much further from the request than the first one are others. */
const NEAR_THE_BEST = 0.55;

interface TitleScore {
  score: number;
  words: number;
}

/** Whether a word of a title is a form of the word asked for. */
function matcher(word: string): { prefixes: Set<string>; fits: (form: string) => boolean } {
  const wordStems = stems(word);
  const alternates = alternateStems(word, wordStems);
  return {
    prefixes: new Set([wordStems[wordStems.length - 1] ?? word, ...alternates.map((a) => a.stem)]),
    fits: (form) => form === word || sameLexeme(word, form, wordStems) || alternateForm(form, alternates),
  };
}

/** Documents with a word, in any form, in their titles. */
function withTitleWord(bank: Bank, word: string): Set<number> {
  const titles = indexOf(bank).titleWords();
  const { prefixes, fits } = matcher(word);
  const ids = new Set<number>();
  for (const prefix of prefixes) {
    for (const k of titles.keysWithPrefix(encodeKey(prefix)!, MAX_FORMS)) {
      if (isWordKey(k.key) && fits(decodeKey(k.key))) for (const id of titles.lookup(k.key).ids) ids.add(id);
    }
  }
  return ids;
}

/** Documents by the words of their titles, each word weighed by its rarity. */
function titleScores(bank: Bank, words: string[]): { scores: Map<number, TitleScore>; weights: number[] } {
  const documents = bank.documentCount();
  const scores = new Map<number, TitleScore>();
  const weights: number[] = [];
  for (const word of words) {
    const ids = withTitleWord(bank, word);
    // A word no title has weighs as the rarest one.
    const weight = Math.log(documents / Math.max(1, ids.size));
    weights.push(Math.min(weight, 8));
    for (const id of ids) {
      const s = scores.get(id);
      if (s) [s.score, s.words] = [s.score + weight, s.words + 1];
      else scores.set(id, { score: weight, words: 1 });
    }
  }
  return { scores, weights };
}

/** Papers that people ask to draw up. */
const PAPER =
  '(?:договор|соглашени|контракт|доверенност|приказ|распоряжени|заявлени|иск(?!лю)|жалоб|претензи|ходатайств|акт(?:а|у|ы|ов)?(?!\\p{L})|расписк|уведомлени|письм[оа]|справк|протокол|устав(?!н)|положени[ея] о|инструкци|деклараци|ведомост|отзыв|возражени|согласи[ея]|записк|накладн|оферт|резюме|завещани|анкет|смет|табел|рапорт|характеристик)';
const ASKS_FOR_FORM = new RegExp(
  [
    '(?<!\\p{L})(?:бланк|(?<!установленн\\p{L}+ )образ(?:ец|ц)(?!\\p{L}* (?:подпис|кров|товар|продукц))|шаблон|проформ)',
    '(?<!\\p{L})(?:типов|пример|унифицированн)\\p{L}* (?:форм|договор|контракт)',
    '^форм[ауы] (?!собственност|обучени|вины|правлени|сделк)',
    `(?<!\\p{L})(?:подготов(?:ь|и)|состав(?:ь|и(?!тел))|сдела(?:й|ть)|оформи|напи(?:ши|са)|заполни|набросай|нужен|нужна|нужно)\\p{L}* (?!ли )(?:\\p{L}+ ){0,3}?${PAPER}`,
  ].join('|'),
  'iu',
);
/** A question about a paper: who draws it up, what for want of it. */
const ASKS_ABOUT =
  /^(?:кто|что|когда|почему|зачем|сколько|как(?:ой|ая|ое|ие|ую|им)|чем|где|куда|можно|является|штраф|подделк|срок)(?!\p{L})|^(?:штраф|подделк)|(?<!\p{L})(?:долж(?:ен|на|ны)|обязан\p{L}*|ли)(?!\p{L})|если не |(?:ответственность|срок|судебная практика)\s*\??$/iu;
/** The name of a paper alone: "акт о заливе квартиры". Acts of authorities are called приказ and положение too. */
const PAPER_ALONE = /^(?:заявлени[ея] (?:о|об|на)|исков\p{L}+ заявлени|иск (?:о|об) |жалоба на|претензия|доверенность|расписка|согласие (?:на|супруг)|ходатайство о|акт (?:о|об|при[её]ма)|возражени[ея] на) ?[^\d?]*$/iu;
const WORDS_OF_A_NAME = 8;
/** Whether a request is for a paper to be drawn up, not for the law on it. */
export function asksForForm(text: string): boolean {
  const request = text.trim();
  if (ASKS_ABOUT.test(request)) return false;
  return ASKS_FOR_FORM.test(request) || (PAPER_ALONE.test(request) && request.split(/\s+/).length <= WORDS_OF_A_NAME);
}

/** Words of the request, not of the name of the paper; sums and terms are to be filled in. */
const OF_REQUEST =
  /^(?:БЛАНК|ОБРАЗ(?:ЕЦ|Ц)|ШАБЛОН|ПРОФОРМ|ФОРМ[АУЫ]?$|ФОРМОЙ$|ТИПОВ|ПРИМЕР|УНИФИЦИРОВАНН|ПОДГОТОВ|СОСТАВ(?:Ь|И)|СДЕЛА|ОФОРМИ|НАПИ(?:ШИ|СА)|ЗАПОЛН|НАБРОСА|НУЖ[ЕН]|ПОМОГ|ПОЖАЛУЙСТА|СКАЧА|ХОЧУ|ПРОШУ|ДАЙ|НАЙ[ДТ]И|ПОКАЖИ|РУБ(?:Л|$)|ТЫС|МИЛЛИОН|МЛН|ПРОЦЕНТ|МЕСЯЦ|ГОД(?:А|У|ОМ|ОВ)?$|ЛЕТ$|ДН(?:Я|ЕЙ|И)$|СУММ|МОЕ[ЙГМ]|МОЮ|НАШ|КОТОР|ПОТОМУ|ЧТОБЫ)/;
/** The words of the titles for those of every day. */
const OFFICIAL: [RegExp, string[]][] = [
  [/^(?:МАШИН|АВТО$|АВТОМОБИЛ)/, ['АВТОМОБИЛЬ', 'ТРАНСПОРТНЫЙ']],
  [/^ФИЗЛИЦ/, ['ФИЗИЧЕСКИЙ']],
  [/^ЮРЛИЦ/, ['ЮРИДИЧЕСКИЙ']],
  [/^ИСК(?:А|У|ОМ|И)?$/, ['ИСКОВОЙ']],
  [/^ПРЕТЕНЗИ/, ['ПРЕТЕНЗИЯ', 'ТРЕБОВАНИЕ']],
  [/^ДЕН(?:ЬГ|ЕГ)/, ['ДЕНЬГИ', 'ДЕНЕЖНЫЙ']],
  [/^(?:РЕБЕН|ДЕТ(?:И|ЕЙ|ЯМ|ЬМИ)$)/, ['РЕБЕНОК', 'НЕСОВЕРШЕННОЛЕТНИЙ']],
  [/^МАГАЗИН/, ['МАГАЗИН', 'ПОТРЕБИТЕЛЬ', 'ПРОДАВЕЦ']],
  [/^(?:ТЕЛЕФОН|ТЕЛЕВИЗОР|НОУТБУК|ХОЛОДИЛЬНИК|ОБУВ|ОДЕЖД)/, ['ТОВАР']],
  [/^ПРОСРОЧ/, ['ПРОСРОЧКА', 'НАРУШЕНИЕ']],
  [/^СДАЧ/, ['СДАЧА', 'ПЕРЕДАЧА']],
  [/^КОММУНАЛК/, ['КОММУНАЛЬНЫЙ']],
  [/^РАЗВОД/, ['РАСТОРЖЕНИЕ']],
  [/^(?:ЗАЛИ[ВТ]|ЗАТОП)/, ['ЗАЛИВ', 'ЗАТОПЛЕНИЕ', 'ЗАЛИТИЕ']],
  [/^ГОСПОШЛИН/, ['ПОШЛИНА']],
  [/^СЪЕМ/, ['НАЕМ', 'АРЕНДА']],
];
const officialOf = (word: string): string[] => OFFICIAL.find(([re]) => re.test(word))?.[1] ?? [word];
/** What a paper does to another one; asked for by its name only. */
const ABOUT_A_PAPER = /^(?:ИЗМЕНЕНИ|РАСТОРЖЕНИ|ПРЕКРАЩЕНИ|ОТКАЗ|ОТЗЫВ|ДОПОЛНИТЕЛЬН|ПРЕДВАРИТЕЛЬН|ВОЗРАЖЕНИ|ОТМЕН)/;
/** "до 31 августа 2022 г.", "за 2023 г.": a form of a time that is over. */
const OF_ITS_TIME = /(?:до \d\d?\.?[ \d.]*\p{L}*|за(?: \p{L}+| [IV]+ квартал)?) (20\d\d)/u;
/** Share of the weight of the words a form must hold in its title. */
const ENOUGH_FOR_FORM = 0.4;
/** Below this a form has little to do with the request; below CLOSE_FORM it is only near to it. */
const WEAKEST_FORM = 0.27;
export const CLOSE_FORM = 0.45;
/** "Форма:", "Форма с комментариями о рисках:". */
const FORM_WRAP = /^[^:]{0,60}:\s/;
/** What stands in brackets: the source, the parties, the paper it is an annex to. */
const IN_BRACKETS = /\([^()]*(?:\([^()]*\)[^()]*)*\)/g;
const IS_PAPER = new RegExp(`^${PAPER}`, 'iu');

/** Forms in force whose names are close to the paper asked for, the plainest name first. */
export function formsFor(banks: Bank[], query: string, limit: number): Similar[] {
  const words = [...new Set(query.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{3,}/g) ?? [])].filter((w) => !COMMON.test(w) && !OF_REQUEST.test(w));
  const searched = banks.filter((b) => indexOf(b).searchable);
  const documents = searched.reduce((n, b) => n + b.documentCount(), 0);
  // Names of people and firms stand in no form: they do not count.
  const known = words
    .map((word) => {
      const official = officialOf(word);
      const fits = official.map((o) => matcher(o).fits);
      return { word, fits: (form: string) => fits.some((f) => f(form)), ids: searched.map((b) => new Set(official.flatMap((o) => [...withTitleWord(b, o)]))) };
    })
    .map((w) => ({ ...w, weight: Math.log(documents / Math.max(1, w.ids.reduce((n, ids) => n + ids.size, 0))) }))
    .filter((w) => w.ids.some((ids) => ids.size));
  if (!known.length) return [];
  const whole = known.map((w) => w.weight).sort((x, y) => y - x).slice(0, WORDS_OF_A_QUESTION).reduce((x, y) => x + y, 0);
  const paper = known.find((w) => IS_PAPER.test(w.word));
  const thisYear = new Date().getFullYear();
  const daysAgo = (days: number): number => packDate(new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10));
  const [lastYear, lately] = [daysAgo(365), daysAgo(OLD_YEARS * 365)];
  const best: Similar[] = [];
  for (const [k, bank] of searched.entries()) {
    const { dates, hidden, nonCurrent, notInForce } = indexOf(bank).requisites();
    const scores = new Map<number, number>();
    for (const w of known) for (const id of w.ids[k]) scores.set(id, (scores.get(id) ?? 0) + w.weight);
    const fit = [...scores].filter(([id, score]) => score >= whole * ENOUGH_FOR_FORM && !hidden.has(id) && !nonCurrent.has(id) && !notInForce.has(id));
    for (const [id] of fit.sort((x, y) => y[1] - x[1] || (dates[y[0]] ?? 0) - (dates[x[0]] ?? 0)).slice(0, FORMS_READ)) {
      const title = bank.card(id).title ?? '';
      // An advert of the program's contract builder is no form.
      if (!title || /^(?:Архив|Создание и экспертиза)/i.test(title)) continue;
      const name = title.toUpperCase().replace(/Ё/g, 'Е').replace(FORM_WRAP, '').replace(IN_BRACKETS, ' ').match(/[А-Я]{3,}/g) ?? [];
      const inName = known.filter((w) => name.some(w.fits));
      // The kind of the paper alone is no likeness.
      if (known.length > 1 && !inName.some((w) => w !== paper)) continue;
      const score = known.reduce((n, w) => n + (inName.includes(w) ? w.weight : w.ids[k].has(id) ? w.weight / 2 : 0), 0) / whole;
      // Of many contracts of lease the plain one, the paper itself and not its annex, and one that the editors keep up to date.
      const plain = 0.5 + 0.5 * Math.min(1, inName.length / Math.max(1, name.length));
      const form = /^Подборка форм/i.test(title) ? 0.6 : 1;
      const itself = !paper || name.slice(0, 2).some(paper.fits) ? 1 : 0.5;
      const other = name.some((w) => ABOUT_A_PAPER.test(w) && !known.some((x) => x.fits(w))) ? 0.6 : 1;
      const fresh = (dates[id] ?? 0) >= lastYear || /КонсультантПлюс, 20\d\d/.test(title) ? 1.15 : (dates[id] ?? 0) >= lately ? 0.9 : 0.7;
      const over = Number(OF_ITS_TIME.exec(title)?.[1] ?? thisYear) < thisYear ? 0.4 : 1;
      best.push({ bank, id, score: (score * plain * form * itself * other * fresh * over) / (1 + title.length / 2000) });
    }
  }
  best.sort((x, y) => y.score - x.score);
  return best.filter((f) => f.score >= Math.max(WEAKEST_FORM, best[0].score * NEAR_THE_BEST)).slice(0, limit);
}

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
    const { dates, hidden, nonCurrent, notInForce } = idx.requisites();
    const { scores, weights } = titleScores(bank, words);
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
