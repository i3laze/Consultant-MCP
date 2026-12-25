/**
 * A number, a sign or a formula drawn as a picture leaves nothing in the stored text but the spaces around it:
 * "уклона до  при длине", "не более  (1:12,5)", "с погрешностью не более ." The reader has to be told that a value is missing.
 */

/** Tables drawn with lines, texts spaced out to both margins: spaces mean nothing there. */
const SPACED = /[│┌└├─]|^\s|\S {3,}\S/u;
const DOUBLE = /\S {2}(?=\S)/g;
/** Words after which a value has to come. */
const BEFORE_A_VALUE = '(?:до|от|более|менее|выше|ниже|меньше|больше|равн\\p{L}+|составля\\p{L}+|превыша\\p{L}+|формул\\p{L}+|где|на|и|или|с|из|по|в|при)';
const GAP = new RegExp(`(?<!\\p{L})(${BEFORE_A_VALUE})(?: {2}(?=\\S)| (?=[.,;](?:\\s|$)))`, 'giu');

export const PICTURE = '{рисунок}';
/** The text with a mark where a picture stands; as it was when nothing tells of one. */
export function markPictures(p: string): string {
  if (!p.includes('  ') && !/ [.,;](?:\s|$)/.test(p)) return p;
  if (SPACED.test(p)) return p;
  let gaps = 0;
  const marked = p.replace(GAP, (whole, word: string) => {
    if (whole.endsWith('  ')) gaps++;
    return `${word} ${PICTURE}${whole.endsWith('  ') ? ' ' : ''}`;
  });
  // Other double spaces: the paragraph is typed so.
  return (p.match(DOUBLE)?.length ?? 0) > gaps ? p : marked;
}
