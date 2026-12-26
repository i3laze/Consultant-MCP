/**
 * Questions and guides whose titles are close to a question in everyday words. A text search wants every word in one
 * document, and only thick books have them all; here most of the rare words in a title are enough.
 */
import { unpackDate } from '../format/dates.js';
import { titleBegins } from '../index/oldcodes.js';
import type { Bank } from '../base/bank.js';
import { decodeKey, encodeKey, isWordKey } from '../index/keys.js';
import { indexOf } from './bankindex.js';
import { bookName, isSameBook, isNewerEdition } from './bookeditions.js';
import { alternateForm, alternateStems, sameLexeme, stems } from './morph.js';
import { packDate } from './requisites.js';

export interface Similar {
  bank: Bank;
  id: number;
  score: number;
  /** Of a form: its name has the kind of the paper and its subject. */
  close?: boolean;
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
export const COMMON = /^(?:ЧТО|КАК|ГДЕ|КОГДА|КТО|ПОЧЕМУ|ЗАЧЕМ|КУДА|ДЕЛАТЬ|СДЕЛАТЬ|МОЖНО|НУЖНО|НАДО|ЛИ|ЕСЛИ|ЕСТЬ|БЫТЬ|БЫЛ|БЫЛО|ИМЕЕТ|ИМЕЮ|ПРАВО|МЕНЯ|МНЕ|МОЙ|МОЯ|МОИ|ОНА|ОНИ|ЕГО|ЭТО|ЭТОТ|ДЛЯ|ПРИ|БЕЗ|ИЛИ|КАКОЙ|КАКИЕ|КАКАЯ|КАКОВА|СКОЛЬКО|СЕЙЧАС|СЕГОДНЯ|ТЕКУЩАЯ|ТЕКУЩИЙ|ТЕКУЩЕЕ)$/;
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
function titleScores(bank: Bank, words: string[]): { scores: Map<number, TitleScore>; weights: number[]; telling: Set<number> } {
  const documents = bank.documentCount();
  const scores = new Map<number, TitleScore>();
  const weights: number[] = [];
  let telling = new Set<number>();
  for (const word of words) {
    const ids = withTitleWord(bank, word);
    for (const other of LEGAL.find(([re]) => re.test(word))?.[1] ?? []) for (const id of withTitleWord(bank, other)) ids.add(id);
    if (ids.size && (!telling.size || ids.size < telling.size)) telling = ids;
    // A word no title has weighs as the rarest one.
    const weight = Math.log(documents / Math.max(1, ids.size));
    weights.push(Math.min(weight, 8));
    for (const id of ids) {
      const s = scores.get(id);
      if (s) [s.score, s.words] = [s.score + weight, s.words + 1];
      else scores.set(id, { score: weight, words: 1 });
    }
  }
  return { scores, weights, telling };
}

/** What the titles of answers say for the words of everyday questions. */
const LEGAL: [RegExp, string[]][] = [
  [/^ГОСПОШЛИН/, ['ПОШЛИНА']],
  [/^РАЗВ(?:ОД|ЕСТ)/, ['БРАК']],
  [/^ПЬЯН(?:К|СТВ)/, ['ОПЬЯНЕНИЕ', 'НЕТРЕЗВЫЙ']],
  [/^БОЛЬНИЧН/, ['НЕТРУДОСПОСОБНОСТЬ']],
  [/^КАПРЕМОНТ/, ['КАПИТАЛЬНЫЙ']],
  [/^ЗАРПЛАТ/, ['ЗАРАБОТНЫЙ']],
  [/^КРЕДИТ/, ['КРЕДИТНЫЙ']],
  [/^ПОВТОРНО$/, ['ПОВТОРНЫЙ']],
];

/** Papers that people ask to draw up. */
const PAPER =
  '(?:догово?р|соглашени|контракт|доверенност|приказ|распоряжени|заявлени|иск(?!лю)|жалоб|претензи|ходатайств|акт(?:а|у|ы|ов)?(?!\\p{L})|расписк|уведомлени|письм[оа]|справк|протокол|устав(?!н)|положени[ея] о|инструкци|деклараци|ведомост|отзыв|возражени|согласи[ея]|записк|накладн|фактур|авансов\\p{L}+ отч[её]т|решени[ея] (?=\\p{L}*\\s?участник|\\p{L}*\\s?учредител)|оферт|резюме|завещани|анкет|смет|табел|рапорт|характеристик)';
const ASKS_FOR_FORM = new RegExp(
  [
    '(?<!\\p{L})(?:бланк|(?<!установленн\\p{L}+ )образ(?:ец|ц)(?!\\p{L}* (?:подпис|кров|товар(?!н\\p{L}+ (?:накладн|чек))|продукц))|шаблон|проформ)',
    '(?<!\\p{L})(?:типов|пример|унифицированн)\\p{L}* (?:форм|договор|контракт)',
    '^форм[ауы] (?!собственност|обучени|вины|правлени|сделк)',
    `(?<!\\p{L})(?:подготов(?:ь|и)|состав(?:ь|и(?!тел))|сдела(?:й|ть)|оформи|напи(?:ши|са)|заполни|набросай|нужен|нужна|нужно)\\p{L}* (?!ли )(?:\\p{L}+ ){0,3}?${PAPER}`,
  ].join('|'),
  'iu',
);
/** A question about a paper: who draws it up, what for want of it. */
const ASKS_ABOUT =
  /^(?:кто|что|когда|почему|зачем|сколько|как(?:ой|ая|ое|ие|ую|им)|чем|где|куда|можно|является|штраф|подделк|срок)(?!\p{L})|^(?:штраф|подделк)|(?<!\p{L})(?:долж(?:ен|на|ны)|обязан\p{L}*|ли)(?!\p{L})|если не |име(?:ет|ют) (?:\p{L}+ )?силу|(?<!\p{L})(?:обязательн(?:а|о|ы)|сколько)(?!\p{L})|(?<!\p{L})срок(?:и)? (?:проверк|рассмотрени|действи|давност|хранени)|нотариальн\p{L}+ форм|(?<!\p{L})кто (?:составля|подпис|долж|выда|мо[жг])|требовани\p{L} (?:закон|к )|страховые взносы|(?:ответственность|(?<!на испытательный )срок|судебная практика)\s*\??$/iu;
/** The name of a paper alone: "акт о заливе квартиры". Acts of authorities are called приказ and положение too. */
const PAPER_ALONE = /^(?:заявлени[ея] \p{L}+|исков\p{L}+ заявлени|иск (?:о|об|в суд) |(?:ап+ел+яционная |кас+ационная |частная )?жалоба (?:на|в)|претензия|доверенность|расписка|согласие (?:на|супруг)|ходатайство о|акт (?:о|об|при[её]ма)|возражени[ея] на|объяснительная|протокол (?:общего |внеочередного |очередного )?собрания|устав (?:ооо|ао|зао|общества|товарищества|снт|тсж)|(?:дкп|договр|дарственная|служебная записка|докладная|торг-12|товарн\p{L}+ накладн\p{L}+|накладная|сч[её]т-фактура|авансовый отч[её]т|брачный (?:договор|контракт)|завещание на|отозвать заявление|уведомлени[ея] (?:о|об|арендатор|работник|наймодател|нанимател|арендодател)|отказ от (?:навязанн|страхов|прививк|наследств|преимуществ)|решение (?:единственного )?(?:участника|учредителя)|договор (?:гпх|гражданско-правов|купли продажи|с самозанят))(?!\p{L})|(?:уведомлени[ея] (?:арендатор|работник|наймодател|нанимател|арендодател)|отказ от (?:навязанн|страхов|прививк|наследств)|акт (?:выполненн|оказанн|сверк)|договор с самозанят)|приказ об? (?:увольнени|при[её]м|отпуск|назначени|переводе|премировани|дисциплинарн|командир)|договор (?:дарения|купли-продажи|аренды|найма|займа|подряда|бытового подряда|оказания услуг|поставки|мены|ренты|ссуды|хранения|перевозки|поручения|цессии|безвозмездного пользования) \p{L}+) ?[^?]*$/iu;
/** The same with what it is about: "приказ о выговоре за прогул", "трудовой договор с продавцом", "счет на оплату". */
const PAPER_ABOUT =
  /^(?:(?:(?:трудовой|агентский|лицензионный|срочный|предварительный) )*договор (?:с|на|о|об|между|оказания|подряда|самозанят\p{L}*|\p{L}+(?:ого|ой) \p{L}+)|соглашение (?:об?|между)|доп(?:ник|\.?\s*соглашение|олнительное соглашение)|приказ об?|график (?:отпуск|работ|сменност)\p{L}*|положение об? (?:преми|оплат|защит|обработк|персональн|отдел|командир|коммерческ|структурн)\p{L}*|должностная инструкция|характеристика (?:с|на|для)|иск (?:на|к)|исковое (?:об?|в|к)|сч[её]т на оплату|(?:гарантийное )?письмо (?:об?|с)|уч[её]тная политика|пояснени[ея] (?:в|по|для)|справка (?:об?|с|для)|уведомлени[ея]|(?:обязательство|согласие|рапорт|протокол|отзыв) (?:об?|на|с)|соглашение) (?:[кс] )?\p{L}{2,}[^?]*$|^(?:сч[её]т на оплату|(?:гарантийное|сопроводительное) письмо|график отпусков|штатное расписание|уч[её]тная политика)$/iu;
/** An act of an authority, not a paper of one's own. */
const OF_AUTHORITY = /(?<!\p{L})(?:мин(?:ист|здрав|труд|фин|юст|обр|транс|строй|эконом|природ)|фнс|фсс|сфр|мвд|росстат|роструд|правительств|пленум|банка россии)|(?<!\p{L})(?:N|№)\s*\d|(?<!\p{L})\d+н(?!\p{L})/iu;
const WORDS_OF_A_NAME = 14;
/** Whether a request is for a paper to be drawn up, not for the law on it. */
export function asksForForm(text: string): boolean {
  const request = text.trim().replace(MISSPELT, 'договор');
  if (ASKS_ABOUT.test(request)) return false;
  return ASKS_FOR_FORM.test(request) || ((PAPER_ALONE.test(request) || (PAPER_ABOUT.test(request) && !OF_AUTHORITY.test(request))) && request.split(/\s+/).length <= WORDS_OF_A_NAME);
}

const MISSPELT = /(?<!\p{L})д[оа]г[оа]в[оа]?р(?!\p{L}{4})/giu;
/** Words of the request, not of the name of the paper; sums and terms are to be filled in. */
const OF_REQUEST =
  /^(?:БЛАНК|ОБРАЗ(?:ЕЦ|Ц)|ШАБЛОН|ПРОФОРМ|ФОРМ[АУЫ]?$|ФОРМОЙ$|ТИПОВ|ПРИМЕР|УНИФИЦИРОВАНН|ПОДГОТОВ|СОСТАВ(?:Ь|И)|СДЕЛА|ОФОРМИ|НАПИ(?:ШИ|СА)|ЗАПОЛН|НАБРОСА|НУЖ[ЕН]|ПОМОГ|ПОЖАЛУЙСТА|СКАЧА|ХОЧУ|ПРОШУ|ДАЙ|НАЙ[ДТ]И|ПОКАЖИ|РУБ(?:Л|$)|ТЫС|МИЛЛИОН|МЛН|ПРОЦЕНТ|МЕСЯЦ|ГОД(?:А|У|ОМ|ОВ)?$|ЛЕТ$|ДН(?:Я|ЕЙ|И)$|СУММ|МОЕ[ЙГМ]|МОЮ|НАШ|КОТОР|ПОТОМУ|ЧТОБЫ|ЯНВАР|ФЕВРАЛ|МАРТ[АЕ]?$|АПРЕЛ|МА[ЙЯЕ]$|ИЮН|ИЮЛ|АВГУСТ|СЕНТЯБР|ОКТЯБР|НОЯБР|ДЕКАБР|ОКЛАД|АВАНС(?!ОВ)|ВЕРН(?:У|УТЬ|ЕТ)$|СОСЕДА$|ТОМ$)/;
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
  [/^ПРИСТАВ/, ['ПРИСТАВ', 'ИСПОЛНИТЕЛЬ']],
  [/^ПРИВИВ/, ['ПРИВИВКА', 'ВАКЦИНАЦИЯ']],
  [/^(?:ЗАЛИ[ВТ]|ЗАТОП)/, ['ЗАЛИВ', 'ЗАТОПЛЕНИЕ', 'ЗАЛИТИЕ']],
  [/^ГОСПОШЛИН/, ['ПОШЛИНА']],
  [/^СЪЕМ/, ['НАЕМ', 'АРЕНДА']],
  [/^ЗА(?:ЕМ|ЙМ)/, ['ЗАЕМ', 'ЗАЕМЩИК']],
  [/^ЗАРПЛАТ/, ['ЗАРАБОТНЫЙ']],
  [/^ООО$/, ['ООО', 'ОГРАНИЧЕННЫЙ']],
  [/^(?:УЧРЕДИТЕЛ|УЧАСТНИК)/, ['УЧРЕДИТЕЛЬ', 'УЧАСТНИК']],
  [/^(?:ОДНИМ|ЕДИНСТВЕНН)/, ['ОДИН', 'ЕДИНСТВЕННЫЙ']],
  [/^ШУМ/, ['ШУМ', 'ТИШИНА', 'ПОКОЙ']],
  [/^ПРОДАЖ/, ['ПРОДАЖА', 'ОТЧУЖДЕНИЕ']],
  [/^ПОЛУЧЕНИ/, ['ПОЛУЧЕНИЕ', 'ПЕРЕДАЧА']],
  [/^КРЕДИТ/, ['КРЕДИТ', 'КРЕДИТНЫЙ']],
  [/^СТРАХОВК/, ['СТРАХОВОЙ', 'СТРАХОВАНИЕ']],
  [/^ДИРЕКТОР/, ['ДИРЕКТОР', 'ИСПОЛНИТЕЛЬНЫЙ']],
  [/^СМЕН/, ['СМЕНА', 'ИЗБРАНИЕ', 'НАЗНАЧЕНИЕ', 'ПРЕКРАЩЕНИЕ']],
  [/^ОПОЗДАНИ/, ['ОПОЗДАНИЕ', 'ОТСУТСТВИЕ']],
  [/^ОБЪЯСНИТЕЛЬН/, ['ОБЪЯСНИТЕЛЬНЫЙ', 'ОБЪЯСНЕНИЕ']],
  [/^НАЧАЛЬНИК/, ['РАБОТОДАТЕЛЬ']],
  [/^(?:ВЫЕЗД|ПОЕЗДК)/, ['ВЫЕЗД', 'ПОЕЗДКА']],
];
const officialOf = (word: string): string[] => OFFICIAL.find(([re]) => re.test(word))?.[1] ?? [word];
/** What a paper does to another one; asked for by its name only. */
/** One case of a paper, when the request does not name it. */
const ONE_CASE = /(?<![А-Я])(?:ВЕЩЕВ[А-Я]+ ЗА|В ПОРЯДКЕ ПЕРЕВОДА|В ВАЛЮТЕ|ИНОСТРАНН|ОТНОСИТЕЛЬНО (?=ЗАЯВЛЕНИЯ О ПРОПУСКЕ)|НА (?=ХОДАТАЙСТВО)|КАССАЦИОНН[А-Я]+|ОБ ОТМЕНЕ|О ПОВОРОТЕ|ВОЕНН|ПРОФСОЮЗ|АРЕНДНОГО ЖИЛЬЯ|КООПЕРАТИВ|АГЕНТ[А-Я]* |ПРИОСТАНОВЛЕН|АКЦИОНЕРН|КОМИССИОНЕР|ДУБЛИКАТ|БЕЗВОЗМЕЗДН|ВРАЧЕБН|ДАННЫХ ПАЦИЕНТ|ЮРИДИЧЕСК[А-Я]+ ЛИЦ[А-Я]+ СОТРУДНИК|ВЫДАНН[А-Я]+ ЮРИДИЧЕСК|РЕОРГАНИЗАЦИ|ОТЦОВСТВ|МЕБЕЛ|МИРОВОГО)/g;
const ABOUT_A_PAPER = /^(?:ПРЕКРАЩЕНИ|ИЗМЕНЕНИ|РАСТОРЖЕНИ|ОТКАЗ|ОТЗЫВ|ДОПОЛНИТЕЛЬН|ПРЕДВАРИТЕЛЬН|ВОЗРАЖЕНИ|ОТМЕН|ВЫПИСК|ВСТРЕЧН)/;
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
const IS_PAPER = new RegExp(`^(?:${PAPER}|ОТЧ[ЕЁ]Т|РЕШЕНИ)`, 'iu');

/** What people say and the titles do not, in several words. */
const SAID: [RegExp, string][] = [
  [/заявлени\p{L}* (?:на|о|об|по)(?: взыскани\p{L}+)? алимент\p{L}* (?:в |через |на )?судебн\p{L}+ приказ\p{L}*(?: миров\p{L}+ судь\p{L}+)?/giu, 'заявление о вынесении судебного приказа о взыскании алиментов'],
  [/(?<=(?<!\p{L})иск\p{L}*(?: заявлени\p{L}*)? )(?:о|на) развод\p{L}*/giu, 'о расторжении брака'],
  [/доверенност\p{L}* (?:(?:представител|юрист|адвокат)\p{L}* )?(?:в|для) суд\p{L}*/giu, 'доверенность на представление интересов в суде'],
  [MISSPELT, 'договор'],
  [/(?<!\p{L})доп(?:ник\p{L}*|\.?\s*соглашени\p{L}*)/giu, 'дополнительное соглашение'],
  [/(?<!\p{L})(?:иск(?:овое)?(?: заявление)?) (?:на|о|об)(?: взыскании)? алимент\p{L}*(?! (?:на )?(?:содержани|супруг|родител|мат|отц|жен|совершеннолетн))/giu, 'исковое заявление о взыскании алиментов на несовершеннолетних детей'],
  [/(?<!\p{L})исковое (?=об? |в |к )/giu, 'исковое заявление '],
  [/(?<!\p{L})о выговоре/giu, 'о применении дисциплинарного взыскания выговор'],
  [/заявлени\p{L}* о банкротств\p{L}* (?:физлиц\p{L}*|физическ\p{L}+ лиц\p{L}*|граждан\p{L}*)(?!.*(?:мфц|внесудебн))/giu, 'заявление в арбитражный суд о признании гражданина банкротом'],
  [/заявлени\p{L}* о выдаче судебного приказа/giu, 'заявление о вынесении судебного приказа'],
  [/(?<!\p{L})ап+ел+яц/giu, 'апелляц'],
  [/(?<!\p{L})физ(?:\.|ическ\p{L}+)? ?лиц/giu, 'физлиц'],
  [/(?<!\p{L})дкп(?!\p{L})/giu, 'договор купли-продажи'],
  [/(?<!\p{L})дарственн\p{L}*/giu, 'договор дарения'],
  [/(?<!\p{L})брачн\p{L}+ контракт\p{L}*/giu, 'брачный договор'],
  [/договор\p{L}* (?:гпх|гражданско-правов\p{L}+(?: характера)?)/giu, 'договор возмездного оказания услуг'],
  [/договор\p{L}* (?:с )?самозанят\p{L}*/giu, 'договор возмездного оказания услуг самозанятым'],
  [/(?<!\p{L})вступлени\p{L}* в (?:права )?наследств\p{L}*/giu, 'принятие наследства'],
  [/(?<!\p{L})банкротств\p{L}* (?:физлиц\p{L}*|граждан\p{L}*)|признани\p{L}* себя банкрот\p{L}*/giu, 'признание гражданина банкротом'],
  [/(?<!\p{L})отозвать заявлени\p{L}*/giu, 'заявление об отзыве заявления'],
  [/(?<!\p{L})(?:вайлдберри\p{L}*|wildberries|озон\p{L}?|ozon|маркетплейс\p{L}*|яндекс[ .]маркет\p{L}*)(?!\p{L})/giu, 'интернет-магазин'],
  [/(?<!\p{L})торг-12/giu, 'товарная накладная'],
  // A home is let to a person by a contract of its own.
  [/договор\p{L}* аренды (?=(?:жилья|квартир|комнат)\p{L}*[^.]*(?:физлиц|граждан|собственник))/giu, 'договор найма между гражданами '],
  [/(?<=налогов\p{L}+ )(?=вычет\p{L}* (?:за|на|по) (?:лечени|обучени|лекарств|фитнес|спорт))/giu, 'социальный '],
  [/(?<=расписк\p{L}* [^.]*)(?:взял|получил|занял)\p{L}* в долг/giu, 'заемщика в получении суммы займа'],
  [/(?<=расписк\p{L}* в получении денег) за (?=квартир|машин|дом|дач|гараж)/giu, ' продавца купли-продажи '],
  [/(?<!\p{L})(?:ч|ю)?уж(?:ой|ому) человек\p{L}*|(?<!\p{L})за рул[её]м был\p{L}* друг\p{L}+(?: человек| водител\p{L}+)?/giu, 'собственника транспортного средства'],
  [/(?<!\p{L})штраф\p{L}* (?:гибдд )?с камер\p{L}*(?=.*(?:продал|продан))[^.]*/giu, 'бывшего собственника автомобиля постановление приборов автоматической фиксации после продажи'],
  [/(?<!\p{L})удал[её]нн\p{L}+ (?=сотрудник|работник)/giu, 'дистанционным '],
  [/(?<!\p{L})штраф\p{L}* (?:гибдд )?с камер\p{L}*/giu, 'постановление об административной ответственности работающими в автоматическом режиме'],
  [/(?<=расписк\p{L}* )(?:(?:в|о) получении (?:денег|денежных средств|суммы) )?в долг/giu, 'заемщика в получении суммы займа'],
  [/заявлени\p{L}* об увольнении(?! (?:по|в связи|сотрудник|работник))/giu, 'заявление об увольнении по собственному желанию'],
  [/доверенност\p{L}* на (?:машин|авто)\p{L}*/giu, 'доверенность на управление автомобилем'],
  [/заявлени\p{L}* на алименты/giu, 'заявление о взыскании алиментов'],
  [/(?<!\p{L})за (?:свой|собственный) сч[её]т/giu, 'без сохранения заработной платы'],
  [/(?<!\p{L})(?:в долг|занял\p{L}*|взаймы)(?!\p{L})/giu, 'займ'],
  [/(?<!\p{L})(?:бракованн|некачественн|неисправн|сломанн|сломавш)\p{L}*/giu, 'ненадлежащего качества'],
  [/(?<!\p{L})не (?:плат|выплачива)\p{L}+ (?:зарплат\p{L}*|заработн\p{L}+ плат\p{L}*)/giu, 'невыплата заработной платы'],
  [/(?<!\p{L})(?:с|со) (?:бригад|мастер|строител|рабоч)\p{L}* на ремонт(?: ванн\p{L}+| кухн\p{L}*)?/giu, 'бытового подряда на ремонт квартиры'],
  [/(?<=претензи\p{L}*) в магазин/giu, ''],
  [/(?<!\p{L})возврат\p{L}* страховк\p{L}*/giu, 'возврат страховой премии'],
  [/(?<!\p{L})на красный(?: свет| сигнал)?(?!\p{L})/giu, 'на запрещающий сигнал светофора'],
  [/(?<!\p{L})банкротств\p{L}*(?: \p{L}+)? через мфц/giu, 'внесудебное банкротство мфц'],
];
export const asTitlesSay = (text: string): string => SAID.reduce((t, [re, to]) => t.replace(re, to), text);

/** Days and terms are to be filled in: "с 15 января 2027 года", "до 1 марта". */
const DAYS = /(?<!\p{L})(?:(?:с|до|к|от|на|по)\s+)?\d{1,2}(?:-?(?:го|е))?\s+(?:январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр)\p{L}*/giu;
const BUSINESS = /арбитраж|(?<!\p{L})(?:апк|ооо|ао|ип)(?!\p{L})|организаци|компани|предпринимател/iu;
/** Words after the kind of the paper that tell its subject. */
const SUBJECT = 2;
/** A word of fewer titles is a name of a person, a firm or a town. */
const FEW_TITLES = 4;
/** Share of the weight of the request that the name of a close form has. */
const CLOSE_SHARE = 0.5;
/** A word that few titles have is a detail as often as the subject. */
const HEAVIEST = 5.5;

/** Forms in force whose names are close to the paper asked for, the plainest name first. */
export function formsFor(banks: Bank[], query: string, limit: number): Similar[] {
  const said = asTitlesSay(query).replace(DAYS, ' ');
  const words = [...new Set(said.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{3,}/g) ?? [])].filter((w) => !COMMON.test(w) && !OF_REQUEST.test(w));
  const searched = banks.filter((b) => indexOf(b).searchable);
  const documents = searched.reduce((n, b) => n + b.documentCount(), 0);
  // Names of people and firms stand in no form: they do not count.
  const known = words
    .map((word) => {
      const official = officialOf(word);
      const fits = official.map((o) => matcher(o).fits);
      return { word, fits: (form: string) => fits.some((f) => f(form)), ids: searched.map((b) => new Set(official.flatMap((o) => [...withTitleWord(b, o)]))) };
    })
    .map((w) => ({ ...w, weight: Math.min(HEAVIEST, Math.log(documents / Math.max(1, w.ids.reduce((n, ids) => n + ids.size, 0)))) }))
    .filter((w) => w.ids.some((ids) => ids.size));
  if (!known.length) return [];
  const paper = known.find((w) => IS_PAPER.test(w.word));
  const subject = known.filter((w) => w !== paper && w.ids.reduce((n, ids) => n + ids.size, 0) >= FEW_TITLES).slice(0, SUBJECT);
  /** The rarest words of the request: a form with none of them is about something else. */
  const telling = known.filter((w) => w !== paper && w.ids.reduce((n, ids) => n + ids.size, 0) >= FEW_TITLES).sort((x, y) => y.weight - x.weight).slice(0, 2);
  type Word = (typeof known)[number];
  const thisYear = new Date().getFullYear();
  const daysAgo = (days: number): number => packDate(new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10));
  const [lastYear, lately, longAgo] = [daysAgo(365), daysAgo(OLD_YEARS * 365), daysAgo(OLD_YEARS * 2 * 365)];
  const business = BUSINESS.test(query);
  const withoutAsked = /(?<!\p{L})без(?!\p{L})/iu.test(said);
  /** "без отработки": a paper "с отработкой" is the opposite. */
  const missing = [...said.toUpperCase().matchAll(/(?<!\p{L})БЕЗ ([А-ЯЁ]{4,})/gu)].map((m) => matcher(m[1].replace(/Ё/g, 'Е')).fits);
  const titles = new Map<string, { title: string; name: string[]; upper: string }>();
  const read = (bank: Bank, id: number): { title: string; name: string[]; upper: string } => {
    const key = `${bank.name}/${id}`;
    let t = titles.get(key);
    if (!t) {
      const title = bank.card(id).title ?? '';
      const upper = title.toUpperCase().replace(/Ё/g, 'Е').replace(FORM_WRAP, '');
      // "(за свой счет)" is another name of the paper, longer brackets tell of its source.
      titles.set(key, (t = { title, upper, name: upper.replace(IN_BRACKETS, ' ').match(/[А-Я]{3,}/g) ?? [] }));
    }
    return t;
  };
  const namedWhole = new Set<string>();
  const best = (asked: Word[]): Similar[] => {
    const whole = asked.map((w) => w.weight).sort((x, y) => y - x).slice(0, WORDS_OF_A_QUESTION).reduce((x, y) => x + y, 0);
    const found: Similar[] = [];
    for (const [k, bank] of searched.entries()) {
      const { dates, hidden, nonCurrent, notInForce } = indexOf(bank).requisites();
      const scores = new Map<number, number>();
      for (const w of asked) for (const id of w.ids[k]) scores.set(id, (scores.get(id) ?? 0) + w.weight);
      const fit = [...scores].filter(([id, score]) => score >= whole * ENOUGH_FOR_FORM && !hidden.has(id) && !nonCurrent.has(id) && !notInForce.has(id));
      for (const [id] of fit.sort((x, y) => y[1] - x[1] || (dates[y[0]] ?? 0) - (dates[x[0]] ?? 0)).slice(0, FORMS_READ)) {
        const { title, name, upper } = read(bank, id);
        // An advert of the program's contract builder is no form.
        if (!title || /^(?:Архив|Создание и экспертиза)/i.test(title)) continue;
        const inName = asked.filter((w) => name.some(w.fits));
        // The kind of the paper alone is no likeness.
        if (asked.length > 1 && !inName.some((w) => w !== paper)) continue;
        const score = asked.reduce((n, w) => n + (inName.includes(w) ? w.weight : w.ids[k].has(id) ? w.weight / 2 : 0), 0) / whole;
        // Of many contracts of lease the plain one, the paper itself and not its annex, and one that the editors keep up to date.
        const plain = 0.45 + 0.55 * Math.min(1, inName.length / Math.max(1, name.length));
        const form = /^Подборка форм/i.test(title) ? 0.6 : 1;
        const itself = !paper || name.slice(0, 3).some(paper.fits) ? 1 : 0.5;
        const other = name.slice(0, 4).some((w) => ABOUT_A_PAPER.test(w) && !asked.some((x) => x.fits(w))) ? 0.6 : 1;
        const fresh = (dates[id] ?? 0) >= lastYear || /КонсультантПлюс, 20\d\d/.test(title) ? 1.15 : (dates[id] ?? 0) >= lately ? 0.9 : (dates[id] ?? 0) >= longAgo ? 0.7 : 0.5;
        const over = Number(OF_ITS_TIME.exec(title)?.[1] ?? thisYear) < thisYear ? 0.4 : 1;
        // "(без условия об испытательном сроке)" is the opposite of what was asked for.
        const opposite = !withoutAsked && [...upper.matchAll(/(?<![А-Я])(?:БЕЗ|НЕ ПРЕДУСМ[А-Я]+) (?:[А-Я]+ ){0,3}[А-Я]+/g)].some((m) => (m[0].match(/[А-Я]{4,}/g) ?? []).some((w) => asked.some((x) => x !== paper && x.fits(w)))) ? 0.4 : 1;
        const contrary = missing.some((fits) => [...upper.matchAll(/(?<![А-Я])СО? ([А-Я]{4,})/g)].some((m) => fits(m[1]))) ? 0.4 : 1;
        const rare = [...upper.matchAll(ONE_CASE)].some((m) => !(m[0].match(/[А-Я]{4,}/g) ?? []).some((w) => asked.some((x) => x.fits(w)))) ? 0.6 : 1;
        const court = (!business && /АРБИТРАЖН/.test(upper)) || (/АДМИНИСТРАТИВН/.test(upper) && !/административн/iu.test(said)) ? 0.5 : 1;
        // An annex to a contract of another kind, a form for one case only; the general one goes before them.
        const cases = [...upper.matchAll(/\((?:ПРИЛОЖЕНИЕ К|С |НА ВРЕМЯ|ПРИ |ЕСЛИ |В СЛУЧАЕ)[^()]*\)| ПО ДОГОВОРУ [А-Я]+| В КАЧЕСТВЕ [А-Я]+/g)].map((m) => m[0]);
        const special = cases.some((c) => !(c.match(/[А-Я]{4,}/g) ?? []).some((w) => !IS_PAPER.test(w) && asked.some((x) => x.fits(w)))) || (/ГОСУДАРСТВЕННОЙ[А-Я ]* СЛУЖБЫ/.test(upper) && !/служб/iu.test(said)) ? 0.7 : /\(ОБЩАЯ ФОРМА\)|УНИФИЦИРОВАННАЯ ФОРМА N Т-/.test(upper) ? 1.2 : 1;
        const lender = /ЗАИМОДАВ/.test(name.join(' ')) && !/за[ий]модав/iu.test(said) ? 0.6 : 1;
        const goods = (/ненадлежащ/iu.test(said) && !/НЕНАДЛЕЖАЩ/.test(upper)) || (/ТОВАР[А-Я]* НАДЛЕЖАЩ/.test(upper) && !/ надлежащ/iu.test(said)) || (/ПРОДОВОЛЬСТВ/.test(upper) && !/продовольств|продукт/iu.test(said)) ? 0.5 : 1;
        // All of its name is in the request, whatever else that says: "брачный договор квартира остается жене".
        const wholeName = name.length >= 2 && inName.length >= 2 && name.every((n) => known.some((w) => w.fits(n)));
        if (wholeName) namedWhole.add(`${bank.name}/${id}`);
        const near = (!paper || name.some(paper.fits)) && subject.every((w) => name.some(w.fits) || w.ids[k].has(id)) && score >= CLOSE_SHARE && (telling.length < 2 || telling.some((w) => w.ids[k].has(id)));
        found.push({ bank, id, close: near || wholeName, score: (score * plain * form * itself * other * fresh * over * opposite * contrary * rare * court * special * lender * goods * (near ? 1 : 0.75)) / (1 + title.length / 2000) });
      }
    }
    return found.sort((x, y) => y.score - x.score);
  };
  let list = best(known);
  const all = known.reduce((n, w) => n + w.weight, 0);
  /** Of the whole request, not only of the words that were left of it. */
  const closeToAll = (f: Similar): boolean => namedWhole.has(`${f.bank.name}/${f.id}`) || known.reduce((n, w) => n + (w.ids[searched.indexOf(f.bank)].has(f.id) ? w.weight : 0), 0) >= all * CLOSE_SHARE;
  // A detail that no form has must not hide the forms of the paper: without the word that keeps them out.
  if (known.length > 2 && !list.slice(0, 3).some((f) => f.close && f.score >= CLOSE_FORM)) {
    const details = known.filter((w) => w !== paper && (known.length > 3 || !subject.slice(0, 1).includes(w)));
    for (const left of [...details.map((d) => known.filter((w) => w !== d)), known.filter((w) => w === paper || subject.includes(w))]) {
      const others = best(left).map((f) => {
        const close = f.close && closeToAll(f);
        return { ...f, close, score: f.score * (f.close && !close ? 0.7 : 0.85) };
      });
      if ((others[0]?.score ?? 0) > (list[0]?.score ?? 0)) list = others;
    }
  }
  if (!list.length) return [];
  return list.filter((f) => f.score >= Math.max(WEAKEST_FORM, list[0].score * NEAR_THE_BEST)).slice(0, limit);
}

/** Codes in the names of the digests and in the words of questions. */
const FIELDS: [RegExp, RegExp][] = [
  [/(?<![А-Я])(?:ТК|ТРУДОВ[А-Я]+)(?![А-Я])/, /ТРУДОВ/],
  [/(?<![А-Я])(?:НК|НАЛОГОВ[А-Я]+)(?![А-Я])/, /В НАЛОГОВОМ/],
  [/(?<![А-Я])(?:КОАП|КОДЕКС[А-Я]* ОБ АДМИНИСТРАТИВН[А-Я]+)(?![А-Я])/, /КОАП/],
  [/(?<![А-Я])(?:УК|УГОЛОВНЫЙ КОДЕКС|УГОЛОВНОМ КОДЕКСЕ)(?![А-Я])/, /УК РФ/],
  [/(?<![А-Я])(?:ГК|ГРАЖДАНСК[А-Я]+ КОДЕКС[А-Я]*)(?![А-Я])/, /ГК РФ/],
  [/(?<![А-Я])(?:ПДД|ПРАВИЛ[А-Я]* ДОРОЖНОГО)(?![А-Я])/, /ПДД/],
  [/(?<![А-Я])(?:ГОСЗАКУП[А-Я]+|44-ФЗ)(?![А-Я])/, /ГОСЗАКУП/],
  [/223-ФЗ/, /223-ФЗ/],
  [/БАНКРОТ/, /БАНКРОТ/],
  [/ТОРГОВЛ|ПОТРЕБИТЕЛ/, /ТОРГОВЛ/],
];
/** "изменения в трудовом кодексе 2027": the digest of the changes of a year that the editors keep. */
function digests(banks: Bank[], text: string, years: string[], thisYear: number): (Similar & { date: number })[] {
  const bank = banks.find((b) => b.name === 'LAW');
  const field = FIELDS.find(([asked]) => asked.test(text))?.[1];
  if (!bank || !field || !/ИЗМЕНЕНИ|ПОПРАВК|ЧТО НОВОГО|НОВШЕСТВ/.test(text) || !indexOf(bank).searchable) return [];
  const { dates, hidden, nonCurrent, notInForce } = indexOf(bank).requisites();
  const main = withTitleWord(bank, 'ОСНОВНЫЕ');
  const wanted = years.length ? years.map(Number) : [thisYear, thisYear + 1];
  const out: (Similar & { date: number })[] = [];
  for (const id of withTitleWord(bank, 'ОБЗОР')) {
    if (!main.has(id) || hidden.has(id) || nonCurrent.has(id) || notInForce.has(id)) continue;
    const title = bank.card(id).title.toUpperCase();
    const span = /В (20\d\d)(?:\s*-\s*(20\d\d))? ГОД/.exec(title);
    if (!/ОБЗОР: "ОСНОВНЫЕ ИЗМЕНЕНИЯ/.test(title) || !field.test(title) || !span) continue;
    if (wanted.some((y) => y >= Number(span[1]) && y <= Number(span[2] ?? span[1]))) out.push({ bank, id, score: 100, date: dates[id] ?? 0 });
  }
  return out;
}

/** Titles of one bank that have all the words, read to compare the names. */
const NAMES_COMPARED = 200;
export function titledWith(bank: Bank, words: string[]): number[] {
  if (!words.length || !indexOf(bank).searchable) return [];
  const { hidden, nonCurrent } = indexOf(bank).requisites();
  let ids: number[] | undefined;
  for (const word of words) {
    const having = withTitleWord(bank, word);
    ids = ids ? ids.filter((id) => having.has(id)) : [...having].filter((id) => !hidden.has(id) && !nonCurrent.has(id));
    if (!ids.length) return [];
  }
  return ids!.sort((x, y) => y - x);
}

/** A code of the РСФСР by the beginning of its title, its last edition. */
export function oldCode(law: Bank, name: string): number | undefined {
  const words = [...new Set(name.toUpperCase().match(/[А-Я]{4,}/g) ?? [])].filter((w) => !/^(?:ФЕДЕРАЦИИ|РОССИЙСКОЙ)$/.test(w));
  return titledWith(law, words).find((id) => titleBegins(law.card(id).title ?? '', name));
}

/** Laws and codes with this very name, in force or not: «закон о милиции», «кодекс законов о труде»; `by`: those adopted by that day. */
export function calledSo(law: Bank, text: string, by?: string): number[] {
  const wordsOf = (s: string): string[] => [...new Set(s.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{4,}/g) ?? [])].filter((w) => !COMMON.test(w) && !OF_ANY_NAME.test(w) && !/^(?:ФЕДЕРАЛЬН[А-Я]*|СТАРЫЙ|ПРЕЖНИЙ|СТАРОГО|РСФСР|СССР)$/.test(w));
  const isCode = /^\s*кодекс/iu.test(text);
  const words = wordsOf(isCode ? text : text.replace(/^\s*(?:федеральн\p{L}+ )?закон\p{L}*/iu, ' '));
  if (!words.length) return [];
  const known = words.map(matcher);
  const { dates } = indexOf(law).requisites();
  return titledWith(law, words)
    // Without it the acts of later years with the same words would fill the list.
    .filter((id) => !by || (unpackDate(dates[id]) ?? '9') <= by)
    .slice(0, NAMES_COMPARED * 5)
    .filter((id) => {
      const title = law.card(id).title ?? '';
      if (!(isCode ? /^\W*Кодекс/i : /^\W*(?:Федеральный )?Закон/i).test(title)) return false;
      const name = /"([^"]+)"/.exec(title)?.[1] ?? '';
      return !AMENDS_ONE.test(name) && wordsOf(name).every((w) => known.some((k) => k.fits(w)));
    });
}

/** "О федеральном бюджете на 2026 год и на плановый период ...": acts of one name, one for every year. */
const NAME_AND_YEAR = /"(Об? [^"]*?) на ((?:19|20)\d\d) год/iu;
export const yearInName = (title: string): string | undefined => NAME_AND_YEAR.exec(title)?.[2];
/** The act of the same name for another year. */
export function ofAnotherYear(bank: Bank, title: string, year: string): number | undefined {
  const name = NAME_AND_YEAR.exec(title)?.[1].toLowerCase();
  if (!name) return undefined;
  const words = [...new Set(name.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{4,}/g) ?? [])];
  const kind = /^[^\p{L}]*(\p{L}+)/u.exec(title)?.[1];
  return titledWith(bank, words).find((id) => {
    const other = bank.card(id).title ?? '';
    const m = NAME_AND_YEAR.exec(other);
    return m?.[2] === year && m[1].toLowerCase() === name && /^[^\p{L}]*(\p{L}+)/u.exec(other)?.[1] === kind;
  });
}

/** Books and commentaries by the chapter or whole. */
const BOOK_BANKS = new Set(['CMB', 'PBI']);
/** The newest edition of a book, when it is newer than this one. */
export function newerEdition(bank: Bank, id: number, title: string): number | undefined {
  if (!BOOK_BANKS.has(bank.name)) return undefined;
  const own = bookName(title);
  if (!own) return undefined;
  // The authors too: "Отпуска" alone stands in hundreds of titles.
  const words = [...new Set(own.name.toUpperCase().match(/[А-Я]{4,}/g) ?? [])].slice(0, 8);
  let best = { id, edition: own.edition, date: bank.card(id).date ?? undefined };
  for (const other of titledWith(bank, words).slice(0, NAMES_COMPARED)) {
    const e = other === id ? undefined : bookName(bank.card(other).title ?? '');
    const found = e && isSameBook(e, own) ? { id: other, edition: e.edition, date: bank.card(other).date ?? undefined } : undefined;
    if (found && isNewerEdition(found, best)) best = found;
  }
  return best.id === id ? undefined : best.id;
}

/** The act a draft became: the same name, a later day. */
export function adoptedAs(law: Bank, title: string, day: number): number | undefined {
  const name = /^\W*Проект[^"]*"(.{12,}?)"(?=\s*(?:\(|$))/s.exec(title)?.[1];
  if (!name || !indexOf(law).searchable) return undefined;
  const plain = (s: string): string => (s.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{3,}|\d+/g) ?? []).filter((w) => !/^(?:ГОД|ГОДА|ГОДУ)$/.test(w)).join(' ');
  const words = [...new Set(name.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{5,}/g) ?? [])].filter((w) => !OF_ANY_NAME.test(w)).slice(0, 8);
  if (words.length < 2) return undefined;
  const { dates, hidden, nonCurrent } = indexOf(law).requisites();
  let ids: number[] | undefined;
  for (const word of words) {
    const having = withTitleWord(law, word);
    ids = ids ? ids.filter((id) => having.has(id)) : [...having].filter((id) => (dates[id] ?? 0) >= day && !hidden.has(id) && !nonCurrent.has(id));
    if (!ids.length) return undefined;
  }
  // "О внесении изменений в Налоговый кодекс" is the name of many laws: one act only is the one.
  const same = ids!.filter((id) => plain(/"(.{12,}?)"(?=\s*(?:\(|$))/s.exec(law.card(id).title)?.[1] ?? '') === plain(name));
  return same.length === 1 ? same[0] : undefined;
}

/** The words of a request that the titles of the bank hardly know: "дрон", "квадрокоптер", not "договор". */
export function unknownToTitles(bank: Bank, query: string, most: number): string[] {
  if (!indexOf(bank).searchable) return [];
  const words = [...new Set(query.match(/(?<![\p{L}\d-])[а-яё]{4,}(?![\p{L}\d*|-])/giu) ?? [])].slice(0, 12);
  return words.filter((w) => !COMMON.test(w.toUpperCase()) && withTitleWord(bank, w.toUpperCase().replace(/Ё/g, 'Е')).size <= most);
}

/** Words of the name of an act that tell nothing of its subject. */
const OF_ANY_NAME = /^(?:УТВЕРЖДЕНИИ|УСТАНОВЛЕНИИ|НЕКОТОРЫХ|ВОПРОСАХ|ГОД|ГОДА|ГОДУ|ГОДЫ|ЯНВАРЯ|РОССИЙСКОЙ|ФЕДЕРАЦИИ|РОССИИ)$/;
const AMENDS_ONE = /^\W*Об? (?:внесении|признании|отмене|изменени)/i;
const NAMES_READ = 80;

/**
 * Acts, reference tables and digests of changes whose name is what was asked: "предельная величина базы страховых взносов 2027".
 * A search by the words of the text shows them after thick books that merely contain the words.
 */
export function namedByTitle(banks: Bank[], query: string, limit: number): Similar[] {
  const text = query.toUpperCase().replace(/Ё/g, 'Е');
  const words = [...new Set(text.match(/[А-Я]{3,}/g) ?? [])].filter((w) => !COMMON.test(w) && !OF_ANY_NAME.test(w));
  if (words.length < 2) return [];
  const years: string[] = text.match(YEAR) ?? [];
  const thisYear = new Date().getFullYear();
  const known = words.map(matcher);
  const out: (Similar & { date: number })[] = digests(banks, text, years, thisYear);
  for (const bank of banks) {
    const idx = indexOf(bank);
    if (!idx.searchable) continue;
    const { dates, hidden, nonCurrent, notInForce } = idx.requisites();
    const { scores } = titleScores(bank, words);
    // The tables bear old days and are kept up to date: they are read besides the newest.
    const tables = withTitleWord(bank, 'СПРАВОЧНАЯ');
    const named = [...scores].filter(([id, s]) => s.words > 1 && !hidden.has(id) && !nonCurrent.has(id)).sort((x, y) => y[1].score - x[1].score || (dates[y[0]] ?? 0) - (dates[x[0]] ?? 0));
    const best = new Set([...named.slice(0, NAMES_READ), ...named.filter(([id, s]) => tables.has(id) && s.words === words.length).slice(0, NAMES_READ)].map(([id]) => id));
    for (const id of best) {
      const card = bank.card(id);
      // An act that waits for its day is the answer to a question about the next year.
      // The tables the editors keep have a status of their own.
      const table = /^\W*Справочная информация/i.test(card.title);
      if (!table && card.statusCode !== NOT_YET && (notInForce.has(id) || card.statusCode !== IN_FORCE)) continue;
      const title = card.title.replace(/\([^()]*\)/g, ' ');
      const name = /["<]([^"<>].*)[">]/s.exec(title)?.[1] ?? /:\s*(.+)$/s.exec(title)?.[1] ?? title;
      if (AMENDS_ONE.test(name)) continue;
      const inOrder = (name.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{3,}/g) ?? []).filter((w) => !COMMON.test(w) && !OF_ANY_NAME.test(w));
      const own = [...new Set(inOrder)];
      const inTitle = known.filter((w) => own.some(w.fits)).length / known.length;
      const asked = own.filter((o) => known.some((w) => w.fits(o))).length / Math.max(1, own.length);
      // One word that is asked and missing, one that is there and not asked: "платных ветеринарных услуг" for "платных образовательных".
      const same = own.length > 1 && asked >= 0.8 && inTitle >= 0.5 && (asked === 1 || inTitle === 1);
      const begins = table && inTitle === 1 && own.slice(0, known.length).every((o) => known.some((w) => w.fits(o)));
      // "ставка рефинансирования" stands within the name of the table of the key rate.
      const together = table && inTitle === 1 && !/\d/.test(text) && words.some((w) => !/^(?:ФЕДЕРАЛЬН|ЗАКОН)/.test(w)) && inOrder.some((_, at) => at + known.length <= inOrder.length && inOrder.slice(at, at + known.length).every((o) => known.some((w) => w.fits(o))));
      if (!same && !begins && !together && !(words.length > 2 && inTitle === 1 && asked >= 0.6)) continue;
      const of: string[] = name.match(/(?<!\d)(?:19|20)\d\d(?!\d)/g) ?? [];
      if (of.length && !(years.length ? of.some((y) => years.includes(y)) : of.some((y) => Number(y) >= thisYear))) continue;
      out.push({ bank, id, score: Math.round((inTitle + asked) * 10) + (of.length && years.length ? 3 : 0), date: dates[id] ?? 0 });
    }
  }
  return out.sort((x, y) => y.score - x.score || y.date - x.date).slice(0, limit);
}
const YEAR = /(?<!\d)20\d\d(?!\d)/g;
/** Status of a card: not in force yet. */
const NOT_YET = 3;
const IN_FORCE = 2;

export function similarTitles(banks: Bank[], query: string, limit: number): Similar[] {
  const words = [...new Set(query.toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{3,}/g) ?? [])].filter((w) => !COMMON.test(w) && !/^(?:ЗАКОН(?:А|Е|У|ОМ|Ы)?|ПРИНЯТ[А-Я]*)$/.test(w));
  if (words.length < 2) return [];
  const known_ = words.map(matcher);
  const lately = packDate(new Date(Date.now() - OLD_YEARS * 365 * 86_400_000).toISOString().slice(0, 10));
  const lastYear = packDate(new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10));
  const found: Similar[] = [];
  const guides: Similar[] = [];
  for (const bank of banks) {
    const idx = indexOf(bank);
    if (!idx.searchable) continue;
    const { dates, hidden, nonCurrent, notInForce } = idx.requisites();
    const { scores, weights, telling } = titleScores(bank, words);
    // Of a long story no title has most of the words: as many as a question has are enough.
    const whole = weights.sort((x, y) => y - x).slice(0, WORDS_OF_A_QUESTION).reduce((x, y) => x + y, 0);
    for (const [id, s] of scores) {
      if (s.score < whole * ENOUGH_FOR_GUIDE || hidden.has(id) || nonCurrent.has(id) || notInForce.has(id)) continue;
      // The guides are kept up to date, the answers next to them are years old.
      if (bank.name === 'CJI' && (dates[id] ?? 0) >= lastYear) guides.push({ bank, id, score: s.score });
      if (s.words < 2 || s.score < whole * ENOUGH) continue;
      found.push({ bank, id, score: s.score * ((dates[id] ?? 0) >= lately ? 1 : 0.7) * (telling.has(id) ? 1 : 0.8) });
    }
  }
  const top = (list: Similar[]): Similar[] => list.sort((x, y) => y.score - x.score).slice(0, READ);
  const best = top(guides);
  const known = new Set(best.map((s) => s.id));
  // Authors stand in parentheses at the end of a title: a surname like a word of the question is no likeness.
  const byName = (s: Similar): boolean => {
    const own = (s.bank.card(s.id).title ?? '').replace(/\([^()]*\)/g, ' ').toUpperCase().replace(/Ё/g, 'Е').match(/[А-Я]{3,}/g) ?? [];
    const legal = (w: string): string[] => LEGAL.find(([re]) => re.test(w))?.[1] ?? [];
    return known_.filter((w, k) => own.some(w.fits) || legal(words[k]).some((l) => own.some(matcher(l).fits))).length > 1;
  };
  best.push(...top(found).filter((s) => (s.bank.name !== 'CJI' || !known.has(s.id)) && byName(s)));
  for (const s of best) {
    const title = s.bank.card(s.id).title ?? '';
    // A guide to the very situation before one more question.
    if (/^(?:Ситуация|Готовое решение|Типовая ситуация)/.test(title)) s.score *= 1.5;
    s.score *= Math.sqrt(PLAIN_TITLE / Math.max(PLAIN_TITLE, title.length));
  }
  return best.sort((x, y) => y.score - x.score).slice(0, limit);
}
