/**
 * What changed in an act from one edition to the next, by comparing the texts article by article.
 *
 * The database keeps a journal of changes of its own (DT3 122), but it begins in 2014, names neighbours of the changed
 * articles and leaves out new and renamed ones, so it is not used. Reading an edition takes 20-150 ms.
 */
import type { Bank } from '../base/bank.js';
import { outline } from '../outline.js';
import type { Edition } from './editions.js';

export interface Line {
  text: string;
  /** Index in Bank.paragraphs of the edition. */
  at: number;
  /** Number of the part or point the paragraph stands in: "4.1", '' before the first one. */
  part: string;
  /** Acts named in the editors' note right after it. */
  acts?: string[];
}

export interface UnitText {
  /** Paragraphs of the norm, heading included. */
  lines: Line[];
  /** Acts named in the editors' notes: "от 26.06.2026 N 199-ФЗ". */
  acts: Set<string>;
  repealed: boolean;
  /** Number of the chapter the article stands in. */
  chapter: string;
}

/** Texts by article number; what stands outside the articles, or the whole act when it has none, under ''. */
export type ActText = Map<string, UnitText>;

export interface UnitChange {
  number: string;
  kind: 'changed' | 'added' | 'repealed' | 'removed';
  /** Amending acts the notes of the article name for the first time. */
  acts: string[];
  /** Paragraphs that are only in the earlier / only in the later edition. */
  was: Line[];
  now: Line[];
}

const clean = (p: string): string => p.replace(/\s+/g, ' ').trim();
/** A note of the editors in parentheses: "(в ред. Федерального закона от ... N ...)", "(п. 5 введен ...)". */
const NOTE = /^\((?=.*(?:в ред\.|в редакции|введен|утратил|исключен)).*\)$/i;
/** "Абзац исключен. - Федеральный закон от ... N ...": what the editors leave in the place of a paragraph. */
const GONE = /^абзац(?:ы\s[^.]{3,60})?\s(?:исключен|утратил|отменен|не применяется)[^.]*\.\s-\s.*\sN\s/i;
const isNote = (text: string): boolean => NOTE.test(text) || GONE.test(text);
const REPEALED = /^Статья \S+\s+(?:Утратила силу|Исключена|Отменена)/i;
const ACT = /от (\d\d\.\d\d\.\d{4}) N ([^\s,;()]+)/g;
/** "7.", "7.1.", "2)", and "7(4)." of a point put in later. */
const PART = /^(\d+(?:[.-]\d+)*(?:\(\d+(?:\.\d+)*\))?)[.)]\s/;

const actsIn = (text: string): string[] => [...text.matchAll(ACT)].map((m) => `от ${m[1]} N ${m[2].replace(/\.$/, '')}`);
/** "7.30.1", "7.30-1" and "7 30 1" are the same number. */
export const unitKey = (n: string): string => n.toUpperCase().replace(/[\s.-]+/g, '-').replace(/^-|-$/g, '');
/** What must differ for a change: letters and digits; signs only between digits ("1,5" is not "15"). */
const essence = (s: string): string => s.toLowerCase().replace(/(\d)[^\p{L}\p{N}]+(?=\d)/gu, '$1.').replace(/[^\p{L}\p{N}.]+|\.(?!\d)|(?<!\d)\./gu, '');

const newUnit = (chapter: string): UnitText => ({ lines: [], acts: new Set(), repealed: false, chapter });

export function actText(paragraphs: string[]): ActText {
  const headings = outline(paragraphs);
  const units: { number: string; from: number; to: number; chapter: string }[] = [];
  let chapter = '';
  headings.forEach((h, i) => {
    if (h.unit === 'chapter') chapter = h.number;
    if (h.unit === 'article' || h.unit === 'annex') {
      // The sections of an annex belong to it.
      const next = h.unit === 'annex' ? headings.slice(i + 1).find((x) => x.unit === 'article' || x.unit === 'annex') : headings[i + 1];
      units.push({ number: h.unit === 'annex' ? `Приложение ${h.number}`.trim() : h.number, from: h.paragraph, to: next?.paragraph ?? paragraphs.length, chapter });
    }
  });
  const out: ActText = new Map();
  // An act without articles is compared by its points, whatever annexes it has.
  if (!headings.some((h) => h.unit === 'article')) units.length = 0;
  if (!units.length) units.push({ number: '', from: 0, to: paragraphs.length, chapter: '' });
  else {
    // The heading of the act lists the acts that amended it.
    const head = newUnit('');
    for (let i = 0; i < units[0].from; i++) for (const act of actsIn(paragraphs[i])) head.acts.add(act);
    out.set('', head);
  }
  for (const { number, from, to, chapter: of } of units) {
    // An amending act may have several articles of one number: they are compared together.
    let unit = out.get(number);
    if (!unit) out.set(number, (unit = newUnit(of)));
    let part = '';
    for (let i = from; i < to; i++) {
      const text = clean(paragraphs[i]);
      if (!text) continue;
      const heading = i === from && number !== '';
      if (heading && REPEALED.test(text)) unit.repealed = true;
      if (isNote(text) || (heading && unit.repealed)) for (const act of actsIn(text)) unit.acts.add(act);
      if (isNote(text)) {
        const above = unit.lines[unit.lines.length - 1];
        if (above && actsIn(text).length) above.acts = [...(above.acts ?? []), ...actsIn(text)];
        continue;
      }
      // Points of a part ("1)") do not end it.
      const numbered = PART.exec(text);
      if (numbered && text[numbered[1].length] === '.') part = numbered[1];
      unit.lines.push({ text, at: i, part });
    }
  }
  return out;
}

/** The part of an act a question is about: articles, a chapter, or a point of an act without articles. */
export interface Scope {
  articles: string[];
  chapters: string[];
}

/** "193", "81, 193", "глава 26.2", "145, глава 26.2", "главы 26.2, 26.5". */
export function parseScope(text: string): Scope {
  const out: Scope = { articles: [], chapters: [] };
  let into = out.articles;
  for (const s of text.split(/[,;]|\s+и\s+/)) {
    const [, word = '', number] = /^\s*(глав[аыу]|гл\.?|стать[яию]|ст\.?|пункты?|п\.)?\s*(.*?)\s*$/i.exec(s)!;
    const key = unitKey(number.replace(/\.$/, ''));
    if (!key) continue;
    // "главы 26.2, 26.5": the plural goes on, "глава 26.2, 145" does not.
    const chapter = /^гл/i.test(word);
    if (word) into = chapter ? out.chapters : out.articles;
    into.push(key);
    if (chapter && !/^главы$/i.test(word)) into = out.articles;
  }
  return out;
}

/** The articles and chapters of the scope as they are written in an answer. */
export const scopeNames = (scope: Scope): string[] => [...scope.articles, ...scope.chapters.map((c) => `глава ${c}`)].map((s) => s.replace(/-/g, '.'));

/** The articles and chapters of the scope that the text has, as they were asked about. */
export function present(text: ActText, scope: Scope): string[] {
  const units = [...text].filter(([n]) => n);
  const whole = text.size === 1 ? text.get('') : undefined;
  return [
    ...scope.articles.filter((a) => units.some(([n]) => unitKey(n) === a) || whole?.lines.some((l) => unitKey(l.part) === a || unitKey(l.part).startsWith(`${a}-`))),
    ...scope.chapters.filter((c) => units.some(([, u]) => unitKey(u.chapter) === c)).map((c) => `глава ${c}`),
  ].map((s) => s.replace(/-/g, '.'));
}

/** What of the text the scope covers. */
export function narrow(text: ActText, scope: Scope): ActText {
  const out: ActText = new Map();
  const { articles, chapters } = scope;
  for (const [n, u] of text) if (n && (chapters.includes(unitKey(u.chapter)) || articles.includes(unitKey(n)))) out.set(n, u);
  const whole = text.size === 1 ? text.get('') : undefined;
  // No articles: the points asked about, with those below them.
  if (whole) {
    for (const a of articles) {
      const lines = whole.lines.filter((l) => unitKey(l.part) === a || unitKey(l.part).startsWith(`${a}-`));
      if (lines.length) out.set(a.replace(/-/g, '.'), { ...whole, lines, acts: new Set() });
    }
  }
  return out;
}

/** Acts the notes name for the first time; else those of the notes under the changed paragraphs: a law amends an article twice. */
function newActs(old: UnitText | undefined, now: UnitText, gone: Line[], added: Line[]): string[] {
  const fresh = [...now.acts].filter((a) => !old?.acts.has(a));
  if (fresh.length || !old) return fresh;
  const before = new Set(gone.flatMap((l) => l.acts ?? []));
  return [...new Set(added.flatMap((l) => l.acts ?? []))].filter((a) => !before.has(a));
}

/**
 * Lines of both texts left when equal ones have cancelled each other, one for one: first those of the same part, then of any.
 * One sentence may stand in several parts (a fine in the КоАП) and change in one of them.
 */
function unmatched(old: Line[], now: Line[], key: (l: Line) => string): [Line[], Line[]] {
  for (const id of [(l: Line) => `${l.part}\n${key(l)}`, key]) {
    const count = new Map<string, number>();
    for (const l of now) count.set(id(l), (count.get(id(l)) ?? 0) + 1);
    const common = new Map<string, number>();
    const take = (from: Map<string, number>, l: Line): boolean => {
      const n = from.get(id(l)) ?? 0;
      if (n) from.set(id(l), n - 1);
      return n > 0;
    };
    old = old.filter((l) => {
      if (!take(count, l)) return true;
      common.set(id(l), (common.get(id(l)) ?? 0) + 1);
      return false;
    });
    now = now.filter((l) => !take(common, l));
  }
  return [old, now];
}

/** Articles that differ, in the order of the later text; changes of punctuation alone do not count. */
export function compareTexts(before: ActText, after: ActText): UnitChange[] {
  const out: UnitChange[] = [];
  for (const [number, now] of after) {
    const old = before.get(number);
    let [gone, added] = unmatched(old?.lines ?? [], now.lines, (l) => l.text);
    if (old && (added.length || gone.length)) [gone, added] = unmatched(gone, added, (l) => essence(l.text)).map((ls) => ls.filter((l) => essence(l.text))) as [Line[], Line[]];
    if (old ? !added.length && !gone.length : !now.lines.length) continue;
    out.push({
      number,
      kind: !old ? 'added' : now.repealed && !old.repealed ? 'repealed' : 'changed',
      acts: newActs(old, now, gone, added),
      was: gone,
      now: added,
    });
  }
  for (const [number, old] of before) {
    if (!after.has(number) && old.lines.length) out.push({ number, kind: 'removed', acts: [], was: old.lines, now: [] });
  }
  return out;
}

const words = (s: string): string[] => s.match(/\S+/g) ?? [];

/** Share of common words, 0..1. */
function likeness(a: string, b: string): number {
  const left = new Map<string, number>();
  const wa = words(essenceWords(a));
  const wb = words(essenceWords(b));
  for (const w of wa) left.set(w, (left.get(w) ?? 0) + 1);
  let common = 0;
  for (const w of wb) {
    const n = left.get(w) ?? 0;
    if (n) common++, left.set(w, n - 1);
  }
  return wa.length + wb.length ? (2 * common) / (wa.length + wb.length) : 0;
}
const essenceWords = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ');

/** Longest tables of words compared; beyond it the whole differing stretch counts as changed. */
const MAX_TABLE = 1_000_000;

/** Ranges [from, to) of words of `a` and of `b` that differ, side by side. */
function wordChanges(a: string[], b: string[]): { a: [number, number]; b: [number, number] }[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) endA--, endB--;
  const n = endA - start;
  const m = endB - start;
  if (!n && !m) return [];
  if (!n || !m || n * m > MAX_TABLE) return [{ a: [start, endA], b: [start, endB] }];
  // Longest common subsequence from the end, then walked from the start.
  const width = m + 1;
  const table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        a[start + i] === b[start + j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const out: { a: [number, number]; b: [number, number] }[] = [];
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      i++, j++;
      continue;
    }
    const last = out[out.length - 1];
    const take = i < n && (j >= m || table[(i + 1) * width + j] >= table[i * width + j + 1]) ? 'a' : 'b';
    if (last && last.a[1] === start + i && last.b[1] === start + j) last[take][1]++;
    else out.push({ a: [start + i, start + i + (take === 'a' ? 1 : 0)], b: [start + j, start + j + (take === 'b' ? 1 : 0)] });
    if (take === 'a') i++;
    else j++;
  }
  return out;
}

/** Words of the unchanged text shown on each side of a change. */
const AROUND = 8;

/** The stretches of `text` with their neighbourhood, " … " for what is left out between them. */
function excerpt(text: string[], ranges: [number, number][], max: number): { text: string; cut: boolean } {
  const spans: [number, number][] = [];
  for (const [from, to] of ranges) {
    const span: [number, number] = [Math.max(0, from - AROUND), Math.min(text.length, to + AROUND)];
    const last = spans[spans.length - 1];
    if (last && span[0] <= last[1] + 3) last[1] = span[1];
    else spans.push(span);
  }
  const s = spans.map(([from, to]) => text.slice(from, to).join(' ')).join(' … ');
  const whole = `${spans[0]?.[0] ? '… ' : ''}${s}${(spans[spans.length - 1]?.[1] ?? 0) < text.length ? ' …' : ''}`;
  return { text: cutEnd(whole, max), cut: whole.length > max };
}

const cutEnd = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, s.lastIndexOf(' ', max))} …`);

export interface ChangedParagraph {
  /** Number of the part or point. */
  part?: string;
  /** Index of the paragraph in the later edition. */
  paragraph?: number;
  was?: string;
  now?: string;
  /** More of the paragraph changed than there was room for. */
  cut?: true;
}

/** Likeness from which two paragraphs of one part, and of different parts, are one paragraph reworded. */
const SAME_PART = 0.3;
const OTHER_PART = 0.8;

/**
 * The changed paragraphs, old and new side by side, long ones cut to the words that differ. A paragraph is set against one
 * of the same part only: the penalty of a new part is not the penalty of another one raised. A renumbered part keeps its text.
 */
export function changedParagraphs(c: Pick<UnitChange, 'was' | 'now'>, max: number): ChangedParagraph[] {
  const own = (l: Line): string | undefined => PART.exec(l.text)?.[1];
  const body = (l: Line): string => l.text.replace(PART, '');
  const mate = new Map<Line, Line>();
  const taken = new Set<Line>();
  const pair = (now: Line, was: Line | undefined): void => {
    if (!was) return;
    mate.set(now, was);
    taken.add(was);
  };
  const best = (now: Line, from: Line[], least: number): Line | undefined => {
    let found: Line | undefined;
    let score = least;
    for (const l of from) {
      if (taken.has(l)) continue;
      const s = likeness(body(l), body(now));
      if (s >= score && (s > score || !found)) [found, score] = [l, s];
    }
    return found;
  };
  // Parts first: by their number, then by their text under another number.
  const heads = c.now.filter((l) => own(l) !== undefined && own(l) === l.part);
  for (const l of heads) pair(l, c.was.find((w) => !taken.has(w) && own(w) === own(l) && w.part === l.part));
  for (const l of heads) if (!mate.has(l)) pair(l, best(l, c.was.filter((w) => own(w) === w.part), OTHER_PART));
  const before = new Map<string, string>();
  for (const [now, was] of mate) before.set(now.part, was.part);
  for (const l of c.now) {
    if (mate.has(l) || heads.includes(l)) continue;
    const part = before.get(l.part) ?? l.part;
    const same = c.was.filter((w) => w.part === part && (own(w) === undefined) === (own(l) === undefined));
    pair(l, best(l, same, SAME_PART));
  }
  const out: (ChangedParagraph & { at: number })[] = [];
  let at = -1;
  for (const now of c.now) {
    const was = mate.get(now);
    const part = now.part ? { part: now.part } : {};
    if (!was) out.push({ ...part, paragraph: now.at, now: cutEnd(now.text, max), ...(now.text.length > max ? { cut: true } : {}), at: now.at });
    else if (was.text.length <= max / 2 && now.text.length <= max / 2) out.push({ ...part, paragraph: now.at, was: was.text, now: now.text, at: now.at });
    else {
      const a = words(was.text);
      const b = words(now.text);
      const changes = wordChanges(a, b);
      const old = excerpt(a, changes.map((x) => x.a), max);
      const late = excerpt(b, changes.map((x) => x.b), max);
      out.push({ ...part, paragraph: now.at, was: old.text, now: late.text, ...(old.cut || late.cut ? { cut: true } : {}), at: now.at });
    }
  }
  // What went away stands where it stood, by the order of the old text.
  const place = new Map([...mate].map(([now, was]) => [was, now.at]));
  const gone: typeof out = [];
  for (const was of c.was) {
    at = place.get(was) ?? at;
    if (!taken.has(was)) gone.push({ ...(was.part ? { part: was.part } : {}), was: cutEnd(was.text, max), at });
  }
  return [...gone, ...out].sort((x, y) => x.at - y.at).map(({ at: _, ...p }) => p);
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
  /** Amending acts the heading of this edition names for the first time. */
  acts: string[];
}

export interface History {
  /** Newest first; only editions with a change. */
  entries: EditionChanges[];
  /** Editions the answer covers. */
  compared: number;
  /** Begin of the newest edition that was not compared for want of time or room; undefined when all were. */
  stoppedAt?: string;
  /** Which of the articles and chapters asked about stood in any of the texts read. */
  seen: Set<string>;
}

/** An article is the same through most editions: this many are skipped at once when both ends of the stretch agree. */
const STRIDE = 16;
/** Calls about several articles of an act come together and read the same editions: the last texts are kept for them. */
const KEPT_TEXTS = 6;
const KEPT_MS = 20_000;
const recent = new Map<string, ActText>();
let forget: NodeJS.Timeout | undefined;

function textOf(bank: Bank, id: number): ActText {
  const key = `${bank.file('NX1')}#${id}`;
  let text = recent.get(key);
  if (text) recent.delete(key);
  else text = actText(bank.paragraphs(id));
  recent.set(key, text);
  if (recent.size > KEPT_TEXTS) recent.delete(recent.keys().next().value!);
  clearTimeout(forget);
  forget = setTimeout(() => recent.clear(), KEPT_MS);
  forget.unref();
  return text;
}

/** Compares the editions from the newest back, within the days given (both included). */
export async function changeHistory(
  bank: Bank,
  chain: Edition[],
  q: { scope?: Scope; since?: string; until?: string; timeLimit: number; maxEntries: number },
): Promise<History> {
  const list = bySuccession(chain);
  const out: History = { entries: [], compared: 0, seen: new Set() };
  // Own time counts, not that of the calls served in between; those may not hold the answer for ever either.
  const started = performance.now();
  let spent = 0;
  const kept = new Map<number, { text: ActText; acts: Set<string> }>();
  const read = (i: number): { text: ActText; acts: Set<string> } => {
    let known = kept.get(i);
    if (!known) {
      const whole = textOf(bank, list[i].id);
      // Of a scope little is kept; whole texts are two at a time.
      if (!q.scope && kept.size > 1) kept.clear();
      if (q.scope) for (const s of present(whole, q.scope)) out.seen.add(s);
      kept.set(i, (known = { text: q.scope ? narrow(whole, q.scope) : whole, acts: whole.get('')?.acts ?? new Set() }));
    }
    return known;
  };
  let top = list.length - 1;
  while (top > 0 && q.until && beginOf(list[top]) > q.until) top--;
  let bottom = 1;
  while (bottom < list.length && q.since && beginOf(list[bottom]) < q.since) bottom++;
  // Stretches (from, to] of editions still to be compared, the newest on top.
  const stretches: [number, number][] = [];
  const stride = q.scope ? STRIDE : 1;
  for (let to = top; to >= bottom; to -= stride) stretches.unshift([Math.max(bottom - 1, to - stride), to]);
  while (stretches.length) {
    const [from, to] = stretches.pop()!;
    if (out.entries.length >= q.maxEntries || (out.compared && (spent > q.timeLimit || performance.now() - started > q.timeLimit * 3))) {
      out.stoppedAt = beginOf(list[to]);
      break;
    }
    const begun = performance.now();
    const after = read(to);
    const before = read(from);
    const changes = compareTexts(before.text, after.text);
    spent += performance.now() - begun;
    if (changes.length && to - from > 1) {
      const middle = (from + to) >> 1;
      stretches.push([from, middle], [middle, to]);
    } else {
      out.compared += to - from;
      if (changes.length) {
        out.entries.push({ edition: list[to], previousId: list[from].id, changes, acts: [...after.acts].filter((a) => !before.acts.has(a)) });
        // Before the edition that brought the articles there is nothing of them.
        if (q.scope && !before.text.size) break;
      }
    }
    // Other calls and pings get their turn.
    await new Promise((done) => setImmediate(done));
  }
  return out;
}
