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
): Snippet[] {
  const alt = (forms: string[]): string => `(?:${forms.map(escape).join('|')})`;
  const word = (body: string): RegExp => new RegExp(`(?<![${LETTER}])${body}(?![${LETTER}])`);
  // A quoted run of groups is one pattern: its words next to each other, so the snippet shows the phrase itself.
  const inPhrase = new Set(phrases.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k)));
  const patterns = [
    ...groups.filter((_, g) => !inPhrase.has(g)).map((forms) => word(alt(forms))),
    ...phrases.filter(([, b]) => b < groups.length).map(([a, b]) => word(groups.slice(a, b + 1).map(alt).join(`[^${LETTER}]+`))),
  ];
  const found: { i: number; score: number; at: number; p: string }[] = [];
  let complete = 0;
  let i = -1;
  // Paragraphs may come from a lazily decoded document: stop pulling as soon as the answer is known.
  for (const paragraph of paragraphs) {
    i++;
    const text = fold(paragraph);
    let score = 0;
    let at = -1;
    for (const re of patterns) {
      const m = re.exec(text);
      if (m) {
        score++;
        if (at < 0) at = m.index;
      }
    }
    if (score) found.push({ i, score, at, p: paragraph });
    // Enough paragraphs with every group: nothing later can rank higher.
    if (score === patterns.length && ++complete >= count) break;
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

function fold(s: string): string {
  return s.toUpperCase().replace(/Ё/g, 'Е');
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
