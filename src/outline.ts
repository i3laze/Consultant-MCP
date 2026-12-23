/**
 * Structure of an act from its text: parts, sections, subsections, chapters, paragraphs (§) and articles.
 * Headings are recognised by their wording at the start of a paragraph; documents without such headings
 * (court decisions, commentary) have an empty outline.
 */

export type Unit = 'annex' | 'part' | 'section' | 'subsection' | 'chapter' | 'paragraph_sign' | 'article';

export interface Heading {
  /** Paragraph index (as in read_document) where the heading starts. */
  paragraph: number;
  unit: Unit;
  /** 0 = the largest unit. */
  level: number;
  /** Number as written: "101", "101-1", "IV"; empty for a part such as "ОБЩАЯ ЧАСТЬ". */
  number: string;
  text: string;
}

const LEVEL: Record<Unit, number> = { annex: 0, part: 0, section: 1, subsection: 2, chapter: 3, paragraph_sign: 4, article: 5 };

const NUMBER = String.raw`([0-9IVXLCDM]+(?:[-.][0-9]+)*)`;
/** "Приложение N 1" alone in a line, or "Приложение N 1 к Федеральному закону от ...". */
const ANNEX = /^(?:ПРИЛОЖЕНИЕ|Приложение)(?: +(?:N ?)?([0-9]+(?:[-.][0-9]+)*(?:\([0-9]+\))?|[IVX]+|[А-ЯA-Z](?:\.[0-9]+)?))?(?: к [А-ЯЁа-яё][^;]{3,250}[^.;:,])?$/;
const PATTERNS: [Unit, RegExp][] = [
  ['annex', ANNEX],
  ['part', /^((?:[А-ЯЁ]+ )?(?:ОБЩАЯ|ОСОБЕННАЯ|ЗАКЛЮЧИТЕЛЬНАЯ|ПЕРВАЯ|ВТОРАЯ|ТРЕТЬЯ|ЧЕТВЕРТАЯ|ЧЕТВЁРТАЯ|ПЯТАЯ|ШЕСТАЯ|СЕДЬМАЯ) ЧАСТЬ|ЧАСТЬ (?:ПЕРВАЯ|ВТОРАЯ|ТРЕТЬЯ|ЧЕТВЕРТАЯ|ЧЕТВЁРТАЯ|ПЯТАЯ|ШЕСТАЯ|СЕДЬМАЯ|[0-9IVX]+))\.?$/],
  ['section', new RegExp(`^(?:РАЗДЕЛ|Раздел) ${NUMBER}\\.?(?:\\s|$)`)],
  ['subsection', new RegExp(`^(?:ПОДРАЗДЕЛ|Подраздел) ${NUMBER}\\.?(?:\\s|$)`)],
  ['chapter', new RegExp(`^(?:ГЛАВА|Глава) ${NUMBER}\\.?(?:\\s|$)`)],
  ['paragraph_sign', new RegExp(`^§ ?${NUMBER}\\.?(?:\\s|$)`)],
  ['article', new RegExp(`^Статья ${NUMBER}\\.?(?:\\s|$)`)],
];

const LONG_ARTICLE = new RegExp(`^Статья ${NUMBER}\\.\\s+[А-ЯЁ]`);

function match(text: string): { unit: Unit; number: string } | undefined {
  for (const [unit, re] of PATTERNS) {
    const m = re.exec(text);
    if (m) return { unit, number: unit === 'part' ? '' : (m[1] ?? '').replace(/\.$/, '') };
  }
  return undefined;
}

const inCapitals = (s: string): boolean => /[А-ЯЁ]{3}/.test(s) && !/[а-яё]/.test(s);

/** Headings of the document in order. A heading whose title is on the following lines gets them joined. */
export function outline(paragraphs: string[]): Heading[] {
  const out: Heading[] = [];
  for (let i = 0; i < paragraphs.length; i++) {
    const line = paragraphs[i].trim();
    if (!line) continue;
    // Prose may begin like a heading («Статья 5 Закона …»). A long line is one only when a name follows the number:
    // ст. 7.30.1 КоАП has a name of over 400 characters.
    if (line.length > 400 && !(line.length <= 2000 && LONG_ARTICLE.test(line))) continue;
    const m = match(line);
    if (!m) continue;
    let text = line;
    // "ГЛАВА 1" / "РАЗДЕЛ I" alone on a line: the title follows, up to the next empty line.
    if (m.unit !== 'article' && m.unit !== 'part' && m.unit !== 'annex' && /^\S+ ?[0-9IVXLCDM.-]+\.?$/.test(line)) {
      for (let j = i + 1; j < paragraphs.length && j <= i + 3; j++) {
        const next = paragraphs[j].trim();
        if (!next || match(next)) break;
        text += `. ${next}`;
      }
    }
    // A title in capitals goes on in the next line: "Глава 49.1. ОСОБЕННОСТИ РЕГУЛИРОВАНИЯ ТРУДА" / "ДИСТАНЦИОННЫХ РАБОТНИКОВ".
    else if (m.unit !== 'article' && m.unit !== 'part' && m.unit !== 'annex' && inCapitals(line.replace(/^\S+\s?\S+\s*/, ''))) {
      for (let j = i + 1; j < paragraphs.length && j <= i + 4; j++) {
        const next = paragraphs[j].trim();
        if (!inCapitals(next) || match(next)) break;
        text += ` ${next}`;
      }
    }
    out.push({ paragraph: i, unit: m.unit, level: LEVEL[m.unit], number: m.number, text: text.replace(/\s+/g, ' ') });
  }
  return out;
}

/** Normalised form of a unit number for comparison: "101-1" = "101.1" = "101 1"; annex "A" is typed in either alphabet. */
const norm = (n: string): string => n.toUpperCase().replace(/[АВСЕНКМОРТХ]/g, (c) => 'ABCEHKMOPTX'['АВСЕНКМОРТХ'.indexOf(c)]).replace(/[\s.]+/g, '-').replace(/-+$/, '');

/**
 * Paragraph range [from, to) of one unit: from its heading to the next heading of the same or a larger unit.
 * The first match wins; `occurrence` picks a later one (amending acts may repeat article numbers).
 */
export function unitRange(
  headings: Heading[],
  total: number,
  unit: Unit,
  number: string,
  occurrence = 1,
): { from: number; to: number; heading: Heading; matches: number } | undefined {
  const want = norm(number);
  // The only annex of an act has no number.
  const found = headings.filter((h) => h.unit === unit && norm(h.number || (unit === 'annex' ? '1' : '')) === want);
  const heading = found[occurrence - 1];
  if (!heading) return undefined;
  const at = headings.indexOf(heading);
  const end = headings.slice(at + 1).find((h) => h.level <= heading.level);
  return { from: heading.paragraph, to: end ? end.paragraph : total, heading, matches: found.length };
}
