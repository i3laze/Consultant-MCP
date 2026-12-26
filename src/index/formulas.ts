/**
 * Pictures inside the text of a document, most of them formulas and signs, written out where they stand.
 *
 * The pictures are kept with the text: DT2, a record 241 of its own holding a record 381 for each, in it the record 0x180
 * with the picture itself, deflated or as is (Windows metafile, PNG or JPEG). Their places are in the table of links (DT4
 * field 154): kind 0, flags 0x50, the label of the paragraph and the character the picture stands before, and as target
 * label its number, counted from 0.
 */
import type { Bank } from '../base/bank.js';
import { formulaOf } from '../format/formula.js';
import { PICTURE } from '../format/pictures.js';
import { picturePlaces } from './links.js';

/** Documents whose pictures are kept at hand. */
const KEPT = 12;

export class Formulas {
  private readonly read = new Map<number, string>();

  constructor(
    private readonly pictures: (() => Buffer)[],
    /** By paragraph, in the order of the text. */
    private readonly places: Map<number, { at: number; picture: number }[]>,
  ) {}

  /** Whether a picture stands in the paragraph. */
  has(paragraph: number): boolean {
    return this.places.has(paragraph);
  }

  private written(picture: number): string {
    let text = this.read.get(picture);
    if (text === undefined) {
      const bytes = this.pictures[picture];
      try {
        text = (bytes && formulaOf(bytes())) || PICTURE;
      } catch {
        text = PICTURE; // a damaged picture leaves its mark
      }
      this.read.set(picture, text);
    }
    return text;
  }

  private insert(text: string, places: readonly { at: number; picture: number }[]): string {
    let out = '';
    let last = 0;
    for (const { at, picture } of places) {
      // Spaces at the end of a paragraph are cut off.
      const upTo = Math.min(Math.max(at, last), text.length);
      const formula = this.written(picture);
      out += text.slice(last, upTo);
      if (/[\p{L}\d]$/u.test(out) && /^[\p{L}\d∑∏√∫{]/u.test(formula)) out += ' ';
      out += formula;
      last = upTo;
      if (/[\p{L}\d}]$/u.test(formula) && /^[\p{L}\d]/u.test(text.slice(last))) out += ' ';
    }
    return out + text.slice(last);
  }

  /** The text of the paragraph with its pictures. */
  into(paragraph: number, text: string): string {
    return this.insert(text, this.places.get(paragraph) ?? []);
  }

  /** The same for an excerpt "…of the paragraph…"; undefined when it is not found there. */
  intoExcerpt(paragraph: number, whole: string, excerpt: string): string | undefined {
    const [, before, core, after] = /^(…?)([\s\S]*?)(…?)$/.exec(excerpt)!;
    const from = whole.indexOf(core);
    if (from < 0) return undefined;
    const inside = (this.places.get(paragraph) ?? []).filter((p) => p.at >= from && (!after || p.at <= from + core.length));
    return before + this.insert(core, inside.map((p) => ({ ...p, at: p.at - from }))) + after;
  }
}

const kept = new WeakMap<Bank, Map<string, Formulas | null>>();

/** The pictures of a document, or null when none are kept with it. */
export function formulasOf(bank: Bank, id: number): Formulas | null {
  const key = `${bank.version}#${id}`;
  let known = kept.get(bank);
  if (!known) kept.set(bank, (known = new Map()));
  let found = known.get(key);
  if (found === undefined) {
    try {
      const pictures = bank.pictures(id);
      const places = pictures.length ? picturePlaces(bank, id) : new Map();
      found = places.size ? new Formulas(pictures, places) : null;
    } catch {
      found = null; // a help: the text is there without it
    }
  } else known.delete(key);
  known.set(key, found);
  if (known.size > KEPT) known.delete(known.keys().next().value!);
  return found;
}
