/**
 * A number, a sign or a formula drawn as a picture leaves nothing in the stored text but the spaces around it:
 * "уклона до  при длине", "не более  (1:12,5)", "с погрешностью не более ." The reader has to be told that a value is missing.
 */

/** Tables drawn with lines, texts spaced out to both margins: spaces mean nothing there. */
const SPACED = /[│┌└├─]|^\s|\S {3,}\S/u;
const DOUBLE = /\S {2}(?=\S)/g;
/** Words after which a value has to come. */
const BEFORE_A_VALUE = '(?:до|от|более|менее|выше|ниже|меньше|больше|равн\\p{L}+|составля\\p{L}+|превыша\\p{L}+|формул\\p{L}+|где|на|и|или|с|из|по|в|при)';
/** After the others any word may stand, and the typist may have put two spaces before it: "в  связи с изменением". */
const ASKS_FOR_IT = /^(?:до|более|менее|меньше|больше|равн\p{L}+|составля\p{L}+|превыша\p{L}+|формул\p{L}+|где)$/iu;
/** A sign, a bracket or a letter of a formula goes on after a value: "при  > 0,7", "с поворотом на  (180°)". */
const GOES_ON = /^(?:[-–—=<>≤≥(),.;:]|[A-Za-z])/u;
const GAP = new RegExp(`(?<!\\p{L})(${BEFORE_A_VALUE})(?: {2}(?=\\S)| (?=[.,;](?:\\s|$)))`, 'giu');

export const PICTURE = '{рисунок}';
/**
 * The text with a mark where a picture stands; as it was when nothing tells of one. `technical`: a building rule or a
 * standard, full of formulas, where two spaces after any of the words are a picture.
 */
export function markPictures(p: string, technical = false): string {
  if (!p.includes('  ') && !/ [.,;](?:\s|$)/.test(p)) return p;
  if (SPACED.test(p)) return p;
  let gaps = 0;
  /** A number after the spaces is the value itself; whether the gap is one, by the words around it. */
  const isSure = (whole: string, word: string, at: number): boolean => {
    const rest = p.slice(at + whole.length);
    return !whole.endsWith('  ') || GOES_ON.test(rest) || (ASKS_FOR_IT.test(word) && !/^\d/.test(rest));
  };
  const sure = technical || [...p.matchAll(GAP)].some((m) => isSure(m[0], m[1], m.index));
  const marked = p.replace(GAP, (whole, word: string, at: number) => {
    if (whole.endsWith('  ')) gaps++;
    if (!sure || (!technical && !isSure(whole, word, at) && /^\d/.test(p.slice(at + whole.length)))) return whole;
    return `${word} ${PICTURE}${whole.endsWith('  ') ? ' ' : ''}`;
  });
  // Other double spaces: the paragraph is typed so.
  return (p.match(DOUBLE)?.length ?? 0) > gaps ? p : marked;
}
