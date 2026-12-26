/** Of two editions the later one is the newer: a "4th" of 2018 came out after the "5th" of 2015, when the count began anew. */
export const isNewerEdition = (a: { edition: number; date?: string }, b: { edition: number; date?: string }): boolean =>
  a.date && b.date && a.date !== b.date ? a.date > b.date : a.edition > b.edition;

/** The parts of a title that all editions of a book share, however each of them is written. */
export interface BookName {
  name: string;
  volume: string;
  /** Beginnings of the surnames: "под ред. Т.Л. Осиновой" and "отв. ред. Т.Л. Осинова" are one. */
  authors: string[];
  edition: number;
}
const PART = /(?<!\p{L})(том|книг|част|выпуск)\p{L}*\s*(\d+|[IVXLC]+(?!\p{L})|перв|втор|трет|четверт|общ|особенн)\p{L}*/giu;
const ORDINALS: Record<string, string> = { перв: '1', втор: '2', трет: '3', четверт: '4', i: '1', ii: '2', iii: '3', iv: '4' };
/** `"Name" (...) (под ред. Б.М. Осинова) ("Publisher", 2016)`; a title without the number of its edition is the first one. */
export function bookName(title: string): BookName | undefined {
  const m = /^[^\p{L}"]*"(.+?)"\s*((?:\([^()]*\)\s*)+)/u.exec(title);
  if (!m || !/\("[^()]*,\s*(?:19|20)\d\d\)/.test(m[2])) return undefined;
  const people = [...m[2].matchAll(/\(([^()"]*)\)/g)].map((x) => x[1]).find((x) => /\p{Lu}\.\s?(?:\p{Lu}\.)?/u.test(x));
  const authors = [...(people ?? '').matchAll(/(?<!\p{L})\p{Lu}\p{Ll}{2,}(?:-\p{Lu}\p{Ll}+)?/gu)].map((x) => x[0].toLowerCase().replace(/ё/g, 'е')).map((x) => x.slice(0, Math.max(4, x.length - 3)));
  if (!authors.length) return undefined;
  const plain = (s: string): string => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\d]+/gu, ' ').trim();
  // «Комментарий к ГК, части второй: В 3 т.» (том 1): the part of the code and the volume.
  const parts = [...`${m[1]} ${m[2]}`.matchAll(PART)].map((x) => `${x[1].toLowerCase()} ${ORDINALS[x[2].toLowerCase()] ?? x[2].toLowerCase()}`);
  return {
    name: plain(m[1].replace(/ в (?:19|20)\d\d году/iu, '').replace(new RegExp(`,?\\s*\\(?${PART.source}\\)?`, 'giu'), ' ')),
    volume: [...new Set(parts)].join(' '),
    authors,
    edition: Number(/\((\d+)-е изд/u.exec(m[2])?.[1] ?? 1),
  };
}
/** One of the authors at least is the same, and all the rest. */
export const isSameBook = (a: BookName, b: BookName): boolean =>
  a.name === b.name && a.volume === b.volume && a.authors.some((x) => b.authors.some((y) => x.startsWith(y) || y.startsWith(x)));

/** One edition of a book among the results. */
export interface BookEdition {
  /** The same for all editions of the book. */
  book: string;
  edition: number;
}

/**
 * '"НДС: практика" (10-е издание, переработанное и дополненное) (Иванова Т.Л.) ("Издательство", 2024)': the tenth edition of
 * the book of that name and author. A first edition says nothing of its number: such a title is not taken for a book.
 */
export function bookEdition(title: string): BookEdition | undefined {
  const m = /^[^\p{L}"]*"(.+?)"\s*(?:\((?!\d+-е изд)[^()"]*\)\s*)*\((\d+)-е изд(?:ание|\.)[^)]*\)\s*(\([^()"]+\))?/iu.exec(title);
  if (!m) return undefined;
  // The volumes of one edition are books of their own.
  const volume = /\(((?:том|книг|част|выпуск|т\.|кн\.|ч\.|вып\.)\p{L}*\s*(?:[\dIVXLC]+|перв|втор|трет|четверт|пят|шест|седьм|восьм|девят|десят|общ|особенн)[^()]*)\)/iu.exec(title)?.[1] ?? '';
  return { book: `${m[1].replace(/ в (?:19|20)\d\d году/iu, '')} ${volume} ${m[3] ?? ''}`.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\d]+/gu, ' ').trim(), edition: Number(m[2]) };
}
