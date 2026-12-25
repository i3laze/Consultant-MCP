import { weightOf } from './norms.js';

/** Longest paragraph shown whole by a search inside a document. */
const WHOLE_PARAGRAPH = 2000;
/** Characters kept on each side of a match in a longer one. */
const AROUND = 300;
/** Most places shown of one paragraph. */
const MAX_PLACES = 4;

/** A long paragraph cut to the places where the needles stand; undefined when it is short enough to be shown whole. */
export function aroundMatches(text: string, needles: string[]): string | undefined {
  if (text.length <= WHOLE_PARAGRAPH) return undefined;
  const low = text.toLowerCase();
  const places: [number, number][] = [];
  for (const needle of needles.map((n) => n.toLowerCase())) {
    for (let at = low.indexOf(needle), n = 0; at >= 0 && n < MAX_PLACES; at = low.indexOf(needle, at + needle.length), n++) {
      places.push([Math.max(0, at - AROUND), Math.min(text.length, at + needle.length + AROUND)]);
    }
  }
  places.sort((a, b) => a[0] - b[0]);
  const joined: [number, number][] = [];
  for (const p of places) {
    const last = joined[joined.length - 1];
    if (last && p[0] <= last[1]) last[1] = Math.max(last[1], p[1]);
    else joined.push([...p]);
  }
  const shown = joined.map(([a, b]) => text.slice(a, b).trim()).join(' […] ');
  return `${joined[0]?.[0] ? '[…] ' : ''}${shown}${(joined[joined.length - 1]?.[1] ?? 0) < text.length ? ' […]' : ''}`;
}

/** Where one passage of a document begins and ends, and the matching paragraphs in it. */
export interface Passage {
  from: number;
  /** Not included. */
  to: number;
  matches: number[];
}

/** The matches with `context` paragraphs on each side; those whose surroundings meet make one passage. */
export function passages(hits: { index: number; through?: number }[], context: number, total: number): Passage[] {
  const out: Passage[] = [];
  for (const h of hits) {
    const from = Math.max(0, h.index - context);
    const to = Math.min(total, (h.through ?? h.index) + context + 1);
    const last = out[out.length - 1];
    if (last && from <= last.to) {
      last.to = Math.max(last.to, to);
      last.matches.push(h.index);
    } else out.push({ from, to, matches: [h.index] });
  }
  return out;
}

/** The list of publications an amending act opens with: half a page of numbers before the amendments. */
const PUBLICATIONS = /\((?:Собрание законодательства|Собрание актов|Ведомости|Бюллетень нормативных актов|Национальный реестр)[^()]{60,}(?:\([^()]*\)[^()]*)*\)/g;

const LETTER = 'А-ЯA-Z0-9';

export interface Snippet {
  /** Paragraph index, usable as from_paragraph in read_document. */
  paragraph: number;
  text: string;
  /** Share of the words asked for that stand in it, by weight; only for a rule. */
  close?: number;
  /** Another article whose heading has most of the words: the rule may be there. */
  other?: { paragraph: number; text: string };
}

/**
 * Pick the paragraph that matches the most query groups and cut a window around the first match.
 * `groups` are upper-case word forms with Ё already folded to Е.
 */
export function snippet(paragraphs: string[], groups: string[][], maxChars = 360): Snippet | undefined {
  return snippets(paragraphs, groups, 1, maxChars)[0];
}

/**
 * The `count` paragraphs that match the most query groups (earlier first among equals), best first,
 * each cut to a window around its first match.
 */
export function snippets(
  paragraphs: Iterable<string>,
  groups: string[][],
  count: number,
  maxChars = 360,
  phrases: [number, number][] = [],
): Snippet[] {
  const alt = (forms: string[]): string => `(?:${forms.map(escape).join('|')})`;
  const word = (body: string): RegExp => new RegExp(`(?<![${LETTER}])${body}(?![${LETTER}])`);
  // A quoted run of groups is one pattern: its words next to each other, so the snippet shows the phrase itself.
  const inPhrase = new Set(phrases.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k)));
  const quoted = phrases.filter(([, b]) => b < groups.length).map(([a, b]) => word(groups.slice(a, b + 1).map(alt).join(`[^${LETTER}]+`)));
  // The phrase goes first: what was put in quotes is what the reader wants to see.
  const patterns = [...quoted, ...groups.filter((_, g) => !inPhrase.has(g)).map((forms) => word(alt(forms)))];
  const best = patterns.length + quoted.length * patterns.length;
  const found: { i: number; score: number; at: number; p: string }[] = [];
  let complete = 0;
  // «Внести в Кодекс (…) следующие изменения:» says nothing without the paragraphs after it.
  let unfinished: { p: string } | undefined;
  let i = -1;
  // Paragraphs may come from a lazily decoded document: stop pulling as soon as the answer is known.
  for (const paragraph of paragraphs) {
    i++;
    if (unfinished) {
      if (paragraph.trim()) unfinished.p += ` ${paragraph.trim()}`;
      if (unfinished.p.length > maxChars) unfinished = undefined;
    }
    if (complete >= count) {
      if (unfinished) continue;
      break;
    }
    const matched = (p: string): { score: number; at: number } => {
      const text = fold(p);
      const all = patterns.map((re) => re.exec(text)?.index ?? -1);
      const places = all.filter((k) => k >= 0);
      return { score: places.length + all.slice(0, quoted.length).filter((k) => k >= 0).length * patterns.length, at: places[0] ?? -1 };
    };
    const whole = matched(paragraph);
    if (!whole.score) continue;
    const short = paragraph.replace(PUBLICATIONS, '(…)');
    const cut = short === paragraph ? undefined : matched(short);
    // The list itself may be what was asked for.
    const shortened = cut?.score === whole.score;
    const item = { i, ...(shortened ? cut : whole), p: shortened ? short : paragraph };
    found.push(item);
    if (shortened && short.trimEnd().endsWith(':') && short.length < maxChars) unfinished = item;
    // Enough paragraphs with every group: nothing later can rank higher.
    if (whole.score === best) complete++;
    if (complete >= count && !unfinished) break;
  }
  found.sort((a, b) => b.score - a.score || a.i - b.i);
  return found.slice(0, count).map(({ i, at, p }) => ({ paragraph: i, text: windowAt(p, at, maxChars) }));
}

function windowAt(p: string, at: number, maxChars: number): string {
  if (p.length <= maxChars) return p;
  const start = Math.max(0, Math.min(at - Math.floor(maxChars / 3), p.length - maxChars));
  return (start > 0 ? '…' : '') + p.slice(start, start + maxChars) + (start + maxChars < p.length ? '…' : '');
}

const ARTICLE = /^\s*Статья\s+\d/iu;
const CHAPTER = /^\s*(?:Глава|Раздел|§|[IVXLC]+\.)\s*\S/u;
/** "Закон г. Москвы от 12.07.2002 N 42", "(в ред. Федерального закона ...)": the paragraph names acts and is no rule. */
const NAMES_ACTS = /^\s*\((?:.{0,30}в ред\.|.{0,30}введен)|(?:закон|постановлени|приказ)\p{L}*\s[^.;]{0,120}?от \d\d?[. ]\S+ (?:\d{4} года |\d{4} г\. )?N/iu;
/** "1. Утвердить прилагаемые Правила ...": the rules themselves are below. */
const APPROVES = /^\s*(?:\d+\.\s*)?(?:Утвердить|Признать утратившими?|Установить, что)/iu;
/** "Статья 37. ... прибывших до вступления в силу настоящего Федерального закона": for those of that time only. */
const OF_THE_PAST = /(?:до|со) (?:дня )?вступления в силу настоящ|переходн\p{L}+ положени/iu;
/** "ГОСТ 12.1.004-91 Пожарная безопасность. ...": a line of the list of references. */
const REFERENCE = /^\s*(?:ГОСТ|СП|СНиП|СанПиН)(?: Р| IEC| ISO| EN)* \d[\d.\/-]*\*?(?= )/u;
/** How much more of the words the heading of another article has to hold than that of the article shown. */
const CALLED_BETTER = 0.05;
/** Occurrences of a word looked at in one paragraph. */
const PLACES = 12;
/** Share of the words in the heading of an article worth naming beside the paragraph shown. */
const CALLED_SO = 0.75;
const HEADING_CHARS = 200;

/**
 * The paragraphs most likely to be the rule asked for: with most of the words, close together, what the headings above say counted
 * by half («Продолжительность вахты» stands in the chapter on work «вахтовым методом»); an article called by the words before all.
 */
export function ruleSnippets(paragraphs: Iterable<string>, groups: string[][], count: number, maxChars = 360): Snippet[] {
  // One pattern for all the words: a pass over the text for each of them took most of the time of an answer.
  const groupsOf = new Map<string, number[]>();
  groups.forEach((forms, g) => new Set(forms).forEach((f) => groupsOf.set(f, [...(groupsOf.get(f) ?? []), g])));
  const anyWord = groupsOf.size ? new RegExp(`(?<![${LETTER}])(?:${[...groupsOf.keys()].sort((a, b) => b.length - a.length).map(escape).join('|')})(?![${LETTER}])`, 'g') : undefined;
  const weights = groups.map((forms) => Math.max(0, ...forms.slice(0, 8).map(weightOf)));
  // "без", "при" alone: then they are what there is.
  if (!weights.some(Boolean)) weights.fill(1);
  const total = weights.reduce((a, b) => a + b, 0);
  let [article, chapter] = [new Set<number>(), new Set<number>()];
  const found: { i: number; score: number; close: number; at: number; p: string; within: number }[] = [];
  let past = false;
  const headingShare = new Map<number, number>();
  let i = -1;
  let named: boolean = false;
  let within = -1;
  let called: { paragraph: number; text: string; share: number } | undefined;
  for (const p of paragraphs) {
    i++;
    const text = fold(p);
    const places: [number, number][] = [];
    const own = new Set<number>();
    if (anyWord) {
      const seen = new Array<number>(groups.length).fill(0);
      for (const m of text.matchAll(anyWord)) {
        for (const g of groupsOf.get(m[0]) ?? []) {
          if (++seen[g] > PLACES) continue;
          own.add(g);
          places.push([m.index, g]);
        }
      }
    }
    const heading = ARTICLE.test(p);
    // Its name goes on in the next lines, in capitals.
    const goesOn: boolean = named && p === p.toUpperCase() && /\p{L}/u.test(p);
    named = goesOn || CHAPTER.test(p) || (named && !p.trim());
    if (goesOn) chapter = new Set([...chapter, ...own]);
    else if (CHAPTER.test(p)) [chapter, article] = [own, new Set()];
    else if (heading) article = own;
    let weight = 0;
    let above = 0;
    weights.forEach((w, g) => {
      if (own.has(g)) weight += w;
      else if (article.has(g) || chapter.has(g)) above += w;
    });
    if (heading) {
      within = i;
      past = OF_THE_PAST.test(p);
      headingShare.set(i, weight / total);
      // Of two headings with the same words the shorter one is about them.
      const share = weight / total;
      if (share >= CALLED_SO && (!called || share > called.share || (share === called.share && p.length < called.text.length))) called = { paragraph: i, text: p.trim(), share };
    }
    if (!weight) continue;
    const { from, width } = narrowest(places, own.size);
    let score = weight + above * 0.5 + (own.size > 1 ? 1 / (1 + width / 150) : 0);
    if (heading) score += total * 0.5 * ((weight + above * 0.5) / total) ** 3;
    if (NAMES_ACTS.test(p)) score -= 1.5;
    else if (REFERENCE.test(p)) score -= 1.5;
    else if (APPROVES.test(p)) score -= 0.7;
    if (past) score -= 1.5;
    found.push({ i, score, close: weight / total, at: from, p, within });
  }
  found.sort((a, b) => b.score - a.score || a.i - b.i);
  const shown = found.slice(0, count);
  // The paragraph shown may stand under as good a heading: then the other one is noise.
  const ownShare = headingShare.get(shown[0]?.within) ?? 0;
  const other = called && called.share >= ownShare + CALLED_BETTER && !shown.some((f) => f.within === called!.paragraph) ? { paragraph: called.paragraph, text: called.text.slice(0, HEADING_CHARS) } : undefined;
  return shown.map(({ i, at, p, close }, k) => ({ paragraph: i, text: windowAt(p, at, maxChars), close, ...(other && !k ? { other } : {}) }));
}

/** The narrowest stretch that has every one of the words found. */
function narrowest(places: [number, number][], kinds: number): { from: number; width: number } {
  places.sort((a, b) => a[0] - b[0]);
  const held = new Map<number, number>();
  let best = { from: places[0][0], width: Infinity };
  let left = 0;
  for (const [at, g] of places) {
    held.set(g, (held.get(g) ?? 0) + 1);
    while (held.size === kinds) {
      const [start, first] = places[left];
      if (at - start < best.width) best = { from: start, width: at - start };
      held.set(first, held.get(first)! - 1);
      if (!held.get(first)) held.delete(first);
      left++;
    }
  }
  return best;
}

function fold(s: string): string {
  const upper = s.toUpperCase();
  return upper.includes('Ё') ? upper.replace(/Ё/g, 'Е') : upper;
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
