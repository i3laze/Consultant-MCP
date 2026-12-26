import { datesInFigures } from './actnames.js';
import { today } from './editions.js';

/** "... в редакции Федерального закона от 07.12.2011 N 420-ФЗ". */
export const BY_A_LAW = /(?<!\p{L})(?:в )?ред(?:акци\p{L}*|\.)?\s+(?:федеральн\p{L}+\s+)?(?:закон\p{L}*|фз)\s+от\s+(\d\d?)[. ](\d\d)[. ]((?:19|20)\d\d)(?!\d)(?:\s*г(?:\.|од\p{L}*))?(?:\s*(?:n|№)\s*([\d\p{L}-]+))?/u;
/** "... в редакции закона N 90-ФЗ", without its date. */
export const BY_A_NUMBER = /(?<!\p{L})(?:в ред(?:акци\p{L}*|\.)?\s+(?:федеральн\p{L}+\s+)?(?:закон\p{L}*\s+|фз\s+)?|ред(?:акци\p{L}*|\.)\s+(?:федеральн\p{L}+\s+)?закон\p{L}*\s+)(?:(?:n|№)\s*)?(\d+)\s?-\s?фз(?!\p{L})/u;

/** "в 2015 году", "на 1 мая 2015", "в редакции от 01.05.2015", "редакция 2015": a day or a year past, not the date of the act itself. */
export function pastTime(text: string): { words: string; year: string; day?: string; amended?: true; law?: string; until?: string; original?: true; impossible?: string } | undefined {
  const figures = datesInFigures(text.toLowerCase());
  const without = (part: string): string => figures.replace(part, ' ').replace(/\s+/g, ' ').trim();
  const first = /(?<!\p{L})(?:в )?(?:самой )?(?:перво(?:начальн\p{L}*|й)|изначальн\p{L}*)\s+ред(?:акци\p{L}*|\.)/u.exec(figures);
  if (first) return { words: without(first[0]), year: '', original: true };
  // "в редакции Федерального закона от 03.07.2016 N 323-ФЗ": the law that made the edition, not the one asked about.
  const by = BY_A_LAW.exec(figures);
  if (by) return { words: figures.replace(by[0], ' ').replace(/\s+/g, ' ').trim(), year: by[3], day: `${by[3]}-${by[2]}-${by[1].padStart(2, '0')}`, amended: true, ...(by[4] ? { law: by[4].toUpperCase() } : {}) };
  const numbered = BY_A_NUMBER.exec(figures);
  if (numbered) return { words: without(numbered[0]), year: '', amended: true, law: `${numbered[1]}-ФЗ` };
  const day = /(?<!\p{L})(?:(?:в )?ред(?:акци\p{L}*|\.)?(?:,? действ\p{L}+)?(?: на| от)?|(?:по состоянию )?на(?: дату)?|действ\p{L}+(?: на)?)\s+(\d\d?)[. ](\d\d)[. ]((?:19|20)\d\d)(?!\d)(?:\s*г(?:\.|од\p{L}*))?/u.exec(figures);
  const year = day ? undefined : /(?<!\p{L})(?:(?:в|за|на)\s+((?:19|20)\d\d)\s*(?:г\.|год\p{L}*)|(?:в )?ред(?:акци\p{L}*|\.)(?: на| за| от)?\s+((?:19|20)\d\d)(?![\d.])(?:\s*(?:г\.|год\p{L}*))?)|(?<=\p{L}\p{L}\s)((?:19|20)\d\d)(?:\s*(?:г\.|год\p{L}*))?(?:\s*$|(?<=г\.|года)(?=,?\s+(?:ст(?!\p{L})|стать|п(?!\p{L})|пункт|ч(?!\p{L})|част)))/u.exec(figures);
  // "в марте 2019": its first day.
  const month = day ? undefined : /(?<!\p{L})(?:в|на|за)\s+(январ|феврал|март|апрел|ма(?=[йея]\s)|июн|июл|август|сентябр|октябр|ноябр|декабр)\p{L}{0,2}\s+((?:19|20)\d\d)(?!\d)(?:\s*г(?:\.|од\p{L}*))?/u.exec(figures);
  const found = day ?? month ?? year;
  if (!found) return undefined;
  const date = day ? `${day[3]}-${day[2]}-${day[1].padStart(2, '0')}` : month ? `${month[2]}-${String(MONTH_STEMS.indexOf(month[1]) + 1).padStart(2, '0')}-01` : undefined;
  const of = day?.[3] ?? month?.[2] ?? year![1] ?? year![2] ?? year![3];
  const real = date === undefined || (!Number.isNaN(Date.parse(date)) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date));
  if (!real) return { words: without(found[0]), year: of, impossible: `${day![1]}.${day![2]}.${day![3]}` };
  if (date ? date === today() : Number(of) >= new Date().getFullYear()) return undefined;
  const until = month && date ? new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).toISOString().slice(0, 10) : undefined;
  return { words: figures.replace(found[0], ' ').replace(/\s+/g, ' ').trim(), year: of, ...(until && until < today() ? { until } : {}), ...(date ? { day: date, ...(/^(?:в )?ред/u.test(found[0]) && !/действ|\sна\s/u.test(found[0]) ? { amended: true as const } : {}) } : {}) };
}

const MONTH_STEMS = ['январ', 'феврал', 'март', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
