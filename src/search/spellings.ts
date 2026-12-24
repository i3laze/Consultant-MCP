/** Lines of an attached file that hold what is looked for, also when a phrase goes on in the next line. */
import { fold, type Wanted } from './numbers.js';
import { CELL } from '../format/sheet.js';

export interface Found {
  index: number;
  /** The last line of a phrase that goes on. */
  through?: number;
}
/** Lines a phrase may stretch over. */
const LINES = 3;

/** A line and the next one read on; both ways of a hyphen at its end, "информа-ционный" and "научно-технический". */
function readOn(lines: string[]): string[] {
  return lines.slice(1).reduce((texts, l) => texts.flatMap((t) => (/\p{L}-$/u.test(t) ? [t.slice(0, -1) + l, t + l] : [`${t} ${l}`])), [lines[0]]);
}

/** Lines that hold all the phrases, and places where one of them goes over the end of a line. */
export function linesWith(all: string[], wanted: Wanted[], from: number): Found[] {
  const lines = all.map(fold);
  // Wide gaps of a justified line may look like columns.
  const inText = (w: Wanted, l: string): boolean => w.test(l) || (l.includes(CELL) && !/\d/.test(w.asked) && w.test(l.replaceAll(CELL, ' ')));
  const holds = lines.map((l) => wanted.map((w) => inText(w, l)));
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
      const fits = (ls: string[]): boolean => readOn(ls).some((t) => wanted.every((w) => inText(w, t)));
      if (!fits(lines.slice(i, i + n))) continue;
      if (!fits(lines.slice(i + 1, i + n))) out.push({ index: i, through: i + n - 1 });
      break;
    }
  }
  return out;
}
