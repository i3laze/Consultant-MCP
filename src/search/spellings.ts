/** Other ways a text may write the sum or the number looked for, and phrases that go on in the next line. */

const WORDS: [string, string][] = [
  ['1 раза', 'одного раза'],
  ['1 раз', 'один раз'],
  ['2 раз', 'двух раз'],
  ['3 раз', 'трех раз'],
  ['3 раз', 'три раза'],
  ['1 год', 'один год'],
  ['1 года', 'одного года'],
  ['2 лет', 'двух лет'],
  ['3 лет', 'трех лет'],
  ['5 лет', 'пяти лет'],
  ['10 лет', 'десяти лет'],
  ['1 месяц', 'один месяц'],
  ['1 месяца', 'одного месяца'],
  ['2 месяц', 'двух месяц'],
  ['3 месяц', 'трех месяц'],
  ['6 месяц', 'шести месяц'],
  ['10 дней', 'десяти дней'],
  ['5 дней', 'пяти дней'],
  ['3 дней', 'трех дней'],
];
const NOT_IN_NUMBER = '(?<![\\d.,])';

const grouped = (digits: string): string => digits.replace(/\B(?=(?:\d{3})+$)/g, ' ');

/** The same said otherwise: "450 млн" for "450 миллионов", "200 000" for "200000", "одного раза" for "1 раза". */
export function otherSpellings(text: string): string[] {
  const s = text.toLowerCase().replace(/\s+/g, ' ');
  const out = new Set<string>();
  const change = (re: RegExp, to: (...m: string[]) => string): void => {
    if (re.test(s)) out.add(s.replace(re, to));
  };
  // Only the beginning of the word is given, so that any ending fits.
  const scale: [string, string, string][] = [['тысяч\\p{L}*', 'тыс', '000'], ['миллион\\p{L}*', 'млн', '000 000'], ['миллиард\\p{L}*', 'млрд', '000 000 000']];
  for (const [long, short, zeros] of scale) {
    change(new RegExp(`(?<=\\d )${long}.*$`, 'u'), () => short);
    change(new RegExp(`(\\d+) (?:${long}|${short}\\.?).*$`, 'u'), (_, n) => `${n} ${zeros}`);
    change(new RegExp(`(?<=\\d )${short}\\.?(?!\\p{L}).*$`, 'u'), () => long.replace('\\p{L}*', ''));
    change(new RegExp(`${NOT_IN_NUMBER}(\\d{1,3}) ?${zeros.replace(/ /g, ' ?')}(?![ ]?\\d).*$`, 'u'), (_, n) => `${n} ${short}`);
    change(new RegExp(`${NOT_IN_NUMBER}(\\d{1,3}) ?${zeros.replace(/ /g, ' ?')}(?![ ]?\\d).*$`, 'u'), (_, n) => `${n} ${long.replace('\\p{L}*', '')}`);
  }
  change(/(?<![\d.,\/№-])\d{4,}(?![\d.,\/-]\d)/u, (n) => grouped(n));
  change(/(?<![\d.,])\d{1,3}(?: \d{3})+(?!\d)/u, (n) => n.replace(/ /g, ''));
  for (const [a, b] of WORDS) {
    if (new RegExp(`${NOT_IN_NUMBER}${a}`).test(s)) out.add(s.replace(a, b));
    if (s.includes(b)) out.add(s.replace(b, a));
  }
  out.delete(s);
  return [...out];
}

export interface Found {
  index: number;
  /** The last line of a phrase that goes on. */
  through?: number;
}
const fold = (s: string): string => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
/** Lines a phrase may stretch over. */
const LINES = 3;

/** A line and the next one read on; both ways of a hyphen at its end, "информа-ционный" and "научно-технический". */
function readOn(lines: string[]): string[] {
  return lines.slice(1).reduce((texts, l) => texts.flatMap((t) => (/\p{L}-$/u.test(t) ? [t.slice(0, -1) + l, t + l] : [`${t} ${l}`])), [lines[0]]);
}

/** Lines that hold all the phrases, and places where one of them goes over the end of a line. */
export function linesWith(all: string[], phrases: string[], from: number): Found[] {
  const wanted = phrases.map(fold);
  const lines = all.map(fold);
  const holds = lines.map((l) => wanted.map((w) => l.includes(w)));
  const out: Found[] = [];
  for (let i = Math.max(0, from); i < lines.length; i++) {
    if (holds[i].every(Boolean)) {
      out.push({ index: i });
      continue;
    }
    for (let n = 2; n <= LINES && i + n <= lines.length; n++) {
      const part = holds.slice(i, i + n);
      if (part[n - 1].every(Boolean)) break;
      // Words in neighbouring lines are no phrase: one of them must be broken by the end of a line.
      if (wanted.every((_, k) => part.some((h) => h[k]))) break;
      const fits = (ls: string[]): boolean => readOn(ls).some((t) => wanted.every((w) => t.includes(w)));
      if (!fits(lines.slice(i, i + n))) continue;
      if (!fits(lines.slice(i + 1, i + n))) out.push({ index: i, through: i + n - 1 });
      break;
    }
  }
  return out;
}
