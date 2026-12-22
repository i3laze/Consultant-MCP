/**
 * What changed in an act from one edition to the next, by comparing the texts article by article.
 *
 * The database keeps a journal of changes of its own (DT3 122), but it begins in 2014, names neighbours of the changed
 * articles and leaves out new and renamed ones, so it is not used. Reading an edition takes 20-80 ms.
 */
import type { Bank } from '../base/bank.js';
import { outline } from '../outline.js';
import type { Edition } from './editions.js';

export interface UnitText {
  /** Paragraphs of the norm, heading included. */
  lines: string[];
  /** Acts named in the editors' notes: "от 26.06.2026 N 199-ФЗ". */
  acts: Set<string>;
  repealed: boolean;
}

/** Texts by article number; the whole act under '' when it has no articles. */
export type ActText = Map<string, UnitText>;

export interface UnitChange {
  number: string;
  kind: 'changed' | 'added' | 'repealed' | 'removed';
  /** Amending acts the notes of the article name for the first time. */
  acts: string[];
  /** Paragraphs that are only in the earlier / only in the later edition. */
  was: string[];
  now: string[];
}

const clean = (p: string): string => p.replace(/\s+/g, ' ').trim();
/** A note of the editors in parentheses: "(в ред. Федерального закона от ... N ...)", "(п. 5 введен ...)". */
const NOTE = /^\((?=.*(?:в ред\.|в редакции|введен|утратил|исключен)).*\)$/i;
const REPEALED = /^Статья \S+\s+(?:Утратила силу|Исключена|Отменена)/i;
const ACT = /от (\d\d\.\d\d\.\d{4}) N ([^\s,;()]+)/g;

const actsIn = (text: string): string[] => [...text.matchAll(ACT)].map((m) => `от ${m[1]} N ${m[2].replace(/\.$/, '')}`);
/** "7.30.1", "7.30-1" and "7 30 1" are the same number. */
export const unitKey = (n: string): string => n.toUpperCase().replace(/[\s.-]+/g, '-').replace(/^-|-$/g, '');

export function actText(paragraphs: string[]): ActText {
  const headings = outline(paragraphs);
  const units = headings
    .map((h, i) => ({ h, to: headings[i + 1]?.paragraph ?? paragraphs.length }))
    .filter(({ h }) => h.unit === 'article')
    .map(({ h, to }) => ({ number: h.number, from: h.paragraph, to }));
  if (!units.length) units.push({ number: '', from: 0, to: paragraphs.length });
  const out: ActText = new Map();
  for (const { number, from, to } of units) {
    // An amending act may have several articles of one number: they are compared together.
    let unit = out.get(number);
    if (!unit) out.set(number, (unit = { lines: [], acts: new Set(), repealed: false }));
    for (let i = from; i < to; i++) {
      const line = clean(paragraphs[i]);
      if (!line) continue;
      const heading = i === from && number !== '';
      if (heading && REPEALED.test(line)) unit.repealed = true;
      if (NOTE.test(line) || (heading && unit.repealed)) for (const act of actsIn(line)) unit.acts.add(act);
      if (!NOTE.test(line)) unit.lines.push(line);
    }
  }
  return out;
}

/** Articles that differ, in the order of the later text; `only` = the key of one article. */
export function compareTexts(before: ActText, after: ActText, only?: string): UnitChange[] {
  const out: UnitChange[] = [];
  const wanted = (n: string): boolean => only === undefined || unitKey(n) === only;
  for (const [number, now] of after) {
    if (!wanted(number)) continue;
    const old = before.get(number);
    const oldLines = new Set(old?.lines);
    const newLines = new Set(now.lines);
    const added = now.lines.filter((l) => !oldLines.has(l));
    const gone = old?.lines.filter((l) => !newLines.has(l)) ?? [];
    if (old && !added.length && !gone.length) continue;
    out.push({
      number,
      kind: !old ? 'added' : now.repealed && !old.repealed ? 'repealed' : 'changed',
      acts: [...now.acts].filter((a) => !old?.acts.has(a)),
      was: gone,
      now: added,
    });
  }
  for (const [number, old] of before) {
    if (wanted(number) && !after.has(number)) out.push({ number, kind: 'removed', acts: [], was: old.lines, now: [] });
  }
  return out;
}

const commonStart = (a: string, b: string): number => {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
};

/** `max` characters of the text around position `at`. */
function around(text: string, at: number, max: number): string {
  if (text.length <= max) return text;
  let from = Math.max(0, Math.min(at - 80, text.length - max));
  if (from) from = text.indexOf(' ', from) + 1;
  return `${from ? '… ' : ''}${text.slice(from, from + max)}${from + max < text.length ? ' …' : ''}`;
}

/** The changed paragraphs in pairs, each cut to the place where the two begin to differ. */
export function changedParagraphs(c: Pick<UnitChange, 'was' | 'now'>, max: number): { was?: string; now?: string }[] {
  const left = [...c.was];
  const out: { was?: string; now?: string }[] = [];
  for (const now of c.now) {
    let best = -1;
    let length = 11;
    left.forEach((l, i) => {
      const n = commonStart(l, now);
      if (n > length) [best, length] = [i, n];
    });
    if (best < 0) out.push({ now: around(now, 0, max) });
    else out.push({ was: around(left.splice(best, 1)[0], length, max), now: around(now, length, max) });
  }
  return [...left.map((was) => ({ was: around(was, 0, max) })), ...out];
}

/** The day the text of an edition began to apply, as far as its card tells. */
export const beginOf = (e: Edition): string => e.from ?? e.editionDate ?? '';

/** Editions as the texts followed each other: an edition adopted earlier may take effect later. */
export function bySuccession(list: Edition[]): Edition[] {
  return [...list].sort((a, b) => beginOf(a).localeCompare(beginOf(b)) || (a.editionDate ?? '').localeCompare(b.editionDate ?? '') || a.id - b.id);
}

export interface EditionChanges {
  edition: Edition;
  previousId: number;
  changes: UnitChange[];
}

export interface History {
  /** Newest first; only editions with a change. */
  entries: EditionChanges[];
  compared: number;
  /** Begin of the newest edition that was not compared for want of time or room; undefined when all were. */
  stoppedAt?: string;
  /** Whether the article stood in any of the texts read. */
  seen: boolean;
}

/** Compares neighbouring editions from the newest back, within the days given (both included). */
export async function changeHistory(
  bank: Bank,
  chain: Edition[],
  q: { article?: string; since?: string; until?: string; timeLimit: number; maxEntries: number },
): Promise<History> {
  const list = bySuccession(chain);
  const only = q.article === undefined ? undefined : unitKey(q.article);
  const started = performance.now();
  const out: History = { entries: [], compared: 0, seen: false };
  let kept: { id: number; text: ActText } | undefined;
  const read = (id: number): ActText => {
    if (kept?.id !== id) kept = { id, text: actText(bank.paragraphs(id)) };
    out.seen ||= only === undefined || [...kept.text.keys()].some((n) => unitKey(n) === only);
    return kept.text;
  };
  for (let i = list.length - 1; i > 0; i--) {
    const begin = beginOf(list[i]);
    if (q.until && begin > q.until) continue;
    if (q.since && begin < q.since) break;
    if (out.entries.length >= q.maxEntries || (out.compared && performance.now() - started > q.timeLimit)) {
      out.stoppedAt = begin;
      break;
    }
    const after = read(list[i].id);
    const changes = compareTexts(read(list[i - 1].id), after, only);
    out.compared++;
    if (changes.length) out.entries.push({ edition: list[i], previousId: list[i - 1].id, changes });
    // Before the edition that brought the article there is nothing of it.
    if (only !== undefined && changes.some((c) => c.kind === 'added')) break;
    // Other calls and pings get their turn.
    await new Promise((done) => setImmediate(done));
  }
  return out;
}
