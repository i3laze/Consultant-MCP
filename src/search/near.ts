/** Words that differ by a slip of the pen, and the check digits of tax numbers: for the hints on an empty answer. */

/** How many letters to change, add or leave out to get from one word to the other; more than `most` is not counted out. */
export function slips(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...next) > most) return most + 1;
    row = next;
  }
  return row[b.length];
}

/** Whether the word may be the other one misspelt: one slip in a short word, two in a long one. */
export function mayBe(word: string, other: string): boolean {
  if (word.length < 4) return false;
  const most = word.length < 7 ? 1 : 2;
  return slips(word, other, most) <= most;
}

const wordsOf = (s: string): string[] => s.toUpperCase().replace(/Ё/g, 'Е').match(/[\p{L}\d]+/gu) ?? [];

/** The values every word of which is misspelt in the text, or as it is; endings may differ. */
export function misspelt(values: Iterable<string>, text: string): string[] {
  const asked = wordsOf(text).filter((w) => w.length > 2);
  if (!asked.length) return [];
  const same = (a: string, b: string): boolean => mayBe(a, b) || (a.length >= 5 && b.length >= 5 && mayBe(a.slice(0, -2), b.slice(0, Math.max(3, a.length - 2))));
  const out: string[] = [];
  for (const v of values) {
    const words = wordsOf(v);
    if (asked.every((a) => words.some((w) => w === a || same(a, w)))) out.push(v);
  }
  return out;
}

/** Whether the last digits of an ИНН or ОГРН agree with the others; undefined for a number of another length. */
export function checkDigitsAgree(number: string): boolean | undefined {
  const d = [...number].map(Number);
  const sum = (weights: number[]): number => (weights.reduce((n, w, i) => n + w * d[i], 0) % 11) % 10;
  if (d.length === 10) return sum([2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[9];
  if (d.length === 12) return sum([7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[10] && sum([3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[11];
  if (d.length === 13) return Number(BigInt(number.slice(0, 12)) % 11n) % 10 === d[12];
  if (d.length === 15) return Number(BigInt(number.slice(0, 14)) % 13n) % 10 === d[14];
  return undefined;
}
