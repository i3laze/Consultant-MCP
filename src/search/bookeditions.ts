/** Of two editions the later one is the newer: a "4th" of 2018 came out after the "5th" of 2015, when the count began anew. */
export const isNewerEdition = (a: { edition: number; date?: string }, b: { edition: number; date?: string }): boolean =>
  a.date && b.date && a.date !== b.date ? a.date > b.date : a.edition > b.edition;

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
