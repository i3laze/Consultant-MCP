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
  /** The rule is looked for: the article with the words in its heading, then the paragraph with the words close together. */
  rule = false,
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
      if (rule && places.length) return { score: ruleScore(p, groups, all), at: places[0] };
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
    if (!rule && whole.score === best) complete++;
    if (complete >= count && !unfinished) break;
  }
  found.sort((a, b) => b.score - a.score || a.i - b.i);
  return found.slice(0, count).map(({ i, at, p }) => {
    if (p.length <= maxChars) return { paragraph: i, text: p };
    const start = Math.max(0, Math.min(at - Math.floor(maxChars / 3), p.length - maxChars));
    return {
      paragraph: i,
      text: (start > 0 ? '…' : '') + p.slice(start, start + maxChars) + (start + maxChars < p.length ? '…' : ''),
    };
  });
}

const HEADING = /^\s*(?:Статья|Глава|§)\s*\S/u;
/** "Закон г. Москвы от 12.07.2002 N 42", "(в ред. Федерального закона ...)": the paragraph names acts and is no rule. */
const NAMES_ACTS = /(?:закон|постановлени|приказ)\p{L}*\s[^.;]{0,60}?от \d\d?[. ]\S+ (?:\d{4} года |\d{4} г\. )?N/iu;

/** How likely a paragraph is the rule asked for, by the words it has and the places of their first occurrences. */
function ruleScore(p: string, groups: string[][], places: number[]): number {
  const telling = places.map((at, g) => ({ at, counts: !!groups[g]?.some((w) => w.length > 3 || /\d/.test(w)) })).filter((x) => x.counts);
  const asked = telling.length || places.length;
  const found = (telling.length ? telling : places.map((at) => ({ at }))).filter((x) => x.at >= 0).map((x) => x.at);
  if (!found.length) return 0.1;
  const width = Math.max(...found) - Math.min(...found);
  let score = found.length + (found.length > 1 ? 1 / (1 + width / 150) : 0);
  if (HEADING.test(p) && found.length >= asked * 0.6) score += asked * 0.5;
  if (NAMES_ACTS.test(p)) score -= 1.5;
  return Math.max(0.1, score);
}

function fold(s: string): string {
  return s.toUpperCase().replace(/Ё/g, 'Е');
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
