/** Places inside an act that its name does not tell: annexes, notes by number, points of the rules an act approves, sections without the word "раздел". */
import { type Heading, outline, unitRange } from '../outline.js';
import { approvedName } from './changes.js';

/** Words of a request that name a place, taken off it; `rest` names the act. */
export interface PlaceWords {
  rest: string;
  annex?: string;
  /** Number of a note to an article. */
  note?: string;
  /** § of the chapter that `rest` names. */
  sign?: string;
  /** Subpoint of the point that `rest` names. */
  subpoint?: string;
  /** Point of the annex. */
  point?: string;
}

const DATIVE: [RegExp, string][] = [
  [/^постановлени(?:ю|я)(?!\p{L})/iu, 'постановление'],
  [/^правил(?:ам)?(?!\p{L})/iu, 'правила'],
  [/^положени(?:ю|я)(?!\p{L})/iu, 'положение'],
  [/^приказ[уа](?!\p{L})/iu, 'приказ'],
  [/^порядк[уа](?!\p{L})/iu, 'порядок'],
  [/^закон[уа](?!\p{L})/iu, 'закон'],
  [/^федеральн(?:ому|ого) закон[уа](?!\p{L})/iu, 'федеральный закон'],
  [/^главы(?!\p{L})/iu, 'глава'],
];
const nominative = (s: string): string => DATIVE.reduce((t, [re, to]) => t.replace(re, to), s.trim());

const ANNEX = /(?<!\p{L})приложени\p{L}*\s*(?:№|N)?\s*(\d+(?:\(\d+\))?)(?![\d.])\s*(?:к\s+)?/iu;
const ANNEX_POINT = /(?:^|\s)п(?:ункт\p{L}*)?\.?\s*(\d+(?:\.\d+)*(?:\(\d+\))?)(?=\s|$)/iu;
const NOTE = /^\s*(?:п(?:ункт\p{L}*)?\.?\s*(\d+)\s+)?примечани\p{L}*\s*(\d+)?\s*(?=к\s|ст)/iu;
const SIGN = /^\s*(?:§|параграф\p{L}*)\s*(\d+)\s+(?=гл)/iu;
const SUBPOINT = /^\s*(?:пп|подп(?:ункт\p{L}*)?)\.?\s*["«„]?([а-яё]|\d+(?:\.\d+)?)["»“)]*\s+(?=п(?:ункт\p{L}*)?\.?\s*\d[\d.()]*\s+(?!(?:ст|ч)(?:ать|аст|\.|\s)))/iu;

/** The place a request names together with an act: "приложение 2 к ПП 354", "§ 6 главы 30 ГК РФ", "пп. "б" п. 34 ПП 354". */
export function placeWords(text: string): PlaceWords | undefined {
  const annex = ANNEX.exec(text);
  if (annex) {
    const without = text.replace(annex[0], ' ');
    const point = ANNEX_POINT.exec(without);
    const rest = nominative((point ? without.replace(point[0], ' ') : without).replace(/^\s*к\s+/iu, ''));
    return rest ? { rest, annex: annex[1], ...(point ? { point: point[1] } : {}) } : undefined;
  }
  const note = NOTE.exec(text);
  if (note && (note[1] || note[2])) return { rest: `примечание ${text.slice(note[0].length)}`, note: note[1] ?? note[2] };
  const sign = SIGN.exec(text);
  if (sign) return { rest: nominative(text.slice(sign[0].length)), sign: sign[1] };
  const sub = SUBPOINT.exec(text);
  return sub ? { rest: text.slice(sub[0].length), subpoint: sub[1].toLowerCase() } : undefined;
}

const MONTH = /(?:январ|феврал|март|апрел|ма|июн|июл|август|сентябр|октябр|ноябр|декабр)\p{L}*\s*$/iu;
const YEAR = /(?:(?<!\p{L})(?:в|на|с|за|от)\s+)?(?<![\d.\/№N-]|[№N]\s)20[0-3]\d(?![\d\/-])(?:\s*(?:г(?:од\p{L}*|\.)?)(?!\p{L}))?/giu;
const SUM = /(?<![\d.\/-])\d[\d ]*(?:[.,]\d+)?\s*(?:(?:тыс|млн|миллион)\p{L}*\.?\s*)?(?:руб\p{L}*\.?|₽|%|процент\p{L}*)|(?<![\d.\/-])\d[\d ]*\s*(?:тыс|млн|миллион)\p{L}*\.?/giu;
/** Acts told by their year. */
const BY_YEAR = /пленум|постановлен|приказ|распоряжен|указ(?!\p{L}{2})|определен/iu;

/** The request without a year or a sum, which are no part of a name: "закон о рекламе 2027". */
export function withoutFigures(text: string): string | undefined {
  if (BY_YEAR.test(text)) return undefined;
  const out = text
    .replace(YEAR, (all, at: number) => (MONTH.test(text.slice(0, at)) || /^от/i.test(all) ? all : ' '))
    .replace(SUM, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out && out !== text.trim() ? out : undefined;
}

/** "42.1" is asked for where the act has "42(1)". */
const spellings = (point: string): string[] => [...new Set([point, point.replace(/^(\d+)\.(\d+)$/, '$1($2)'), point.replace(/^(\d+)\((\d+)\)$/, '$1.$2')])];

interface Rules {
  at: number;
  name: string;
}
/** Where the rules and annexes of an act without articles begin. */
function rulesOf(paragraphs: string[], headings: Heading[]): Rules[] {
  const annexes = headings.some((h) => h.unit === 'article') ? [] : headings.filter((h) => h.unit === 'annex').map((h) => ({ at: h.paragraph, name: `Приложение ${h.number}`.trim() }));
  const approved = paragraphs.flatMap((_, at) => {
    const name = approvedName(paragraphs, at);
    return name ? [{ at, name }] : [];
  });
  return [...annexes, ...approved].sort((a, b) => a.at - b.at);
}

export const ITSELF = 'сам акт';
const MEANS_RULES = /(?<!\p{L})(?:правил|положени|порядк|порядок|методик|инструкци|пдд)/iu;
/** An act that only approves rules says so in its first point. */
const ONLY_APPROVES = /^\s*1\.\s+(?:Утвердить|Ввести|Принять|Внести|Признать)/iu;

export interface PointPlace {
  at: number;
  /** As the act writes it. */
  number: string;
  /** Whose point it is; nothing when the act has no rules. */
  of?: string;
  others: { at: number; of: string }[];
}

/** Paragraph of a point of an act without articles; `asked` = the request, `annex` the annex it names. */
export function pointAt(paragraphs: string[], point: string, asked: string, annex?: string): PointPlace | undefined {
  const headings = outline(paragraphs);
  const range = annex === undefined ? undefined : annexRange(paragraphs, headings, annex);
  if (annex !== undefined && !range) return undefined;
  for (const number of spellings(point)) {
    const all = paragraphs.flatMap((p, i) => {
      const line = p.trimStart();
      return (line.startsWith(`${number}. `) || (line.startsWith(`${number} `) && /^\p{Lu}/u.test(line.slice(number.length + 1)))) && (!range || (i >= range.from && i < range.to)) ? [i] : [];
    });
    if (!all.length) continue;
    const rules = rulesOf(paragraphs, headings);
    const first = rules[0]?.at ?? paragraphs.length;
    const of = (i: number): string => rules.findLast((r) => r.at <= i)?.name ?? ITSELF;
    const own = all.find((i) => i < first);
    const opening = paragraphs.slice(0, first).find((p) => /^\s*1\.\s/.test(p));
    const hasNorms = opening !== undefined && !ONLY_APPROVES.test(opening) && !MEANS_RULES.test(asked);
    const approval = rules.find((r) => !r.name.startsWith('Приложение'))?.at ?? first;
    const at = (hasNorms ? own : undefined) ?? all.find((i) => i > approval) ?? all.find((i) => i > first) ?? all[0];
    return { at, number, ...(rules.length ? { of: of(at) } : {}), others: all.filter((i) => i !== at).map((i) => ({ at: i, of: of(i) })) };
  }
  return undefined;
}

/** An annex by its number; of several with the same number the first. */
export function annexRange(paragraphs: string[], headings: Heading[], number: string): { from: number; to: number; heading: string } | undefined {
  const range = unitRange(headings, paragraphs.length, 'annex', number);
  if (!range) return undefined;
  const next = headings.find((h) => h.unit === 'annex' && h.paragraph > range.from);
  return { from: range.from, to: next?.paragraph ?? paragraphs.length, heading: range.heading.text };
}

/** Paragraph of "б)" in the point that begins at `from`. */
export function subpointAt(paragraphs: string[], from: number, subpoint: string): number | undefined {
  for (let i = from + 1; i < paragraphs.length; i++) {
    const line = paragraphs[i].trimStart().toLowerCase();
    if (line.startsWith(`${subpoint})`) || line.startsWith(`${subpoint}(`)) return i;
    if (/^\d+(?:\.\d+)*(?:\(\d+\))?\.\s/.test(line) && !line.startsWith(`${subpoint}.`)) return undefined;
  }
  return undefined;
}

const HEADING_LINES = 4;
/** "24. Дополнительные требования к движению велосипедистов,": a section of rules without the word "раздел". */
export function numberedHeading(paragraphs: string[], number: string): { at: number; text: string } | undefined {
  const from = Math.max(0, paragraphs.findIndex((_, i) => approvedName(paragraphs, i) !== undefined));
  const starts = new RegExp(`^\\s*${number.replace(/\./g, '\\.')}\\.\\s+\\p{Lu}`, 'u');
  const at = paragraphs.findIndex((p, i) => i >= from && starts.test(p) && p.length < 160 && !/[.;:]\s*$/.test(p));
  if (at < 0) return undefined;
  const lines: string[] = [];
  for (let i = at; i < at + HEADING_LINES && paragraphs[i]?.trim(); i++) lines.push(paragraphs[i].trim());
  // A sentence that goes on is a point, not a heading.
  return /[.;:]$/.test(lines[lines.length - 1]) ? undefined : { at, text: lines.join(' ') };
}

/** Paragraph of a note to an article by its number; `lines` = the article. */
export function noteAt(lines: string[], number: string): number | undefined {
  const start = lines.findIndex((l) => /^\s*Примечани/i.test(l));
  if (start < 0) return undefined;
  if (new RegExp(`^\\s*Примечани\\S*\\s*${number}\\.`, 'i').test(lines[start])) return start;
  const at = lines.findIndex((l, i) => i > start && l.trimStart().startsWith(`${number}. `));
  return at < 0 ? undefined : at;
}

/** "3) утратил силу", "Статья 5. Утратила силу". */
export const isRepealedLine = (line: string): boolean => /^\s*(?:Статья\s+)?(?:\S+\s+)?(?:Утратил|Исключен|Отменен)\p{L}*(?!\p{L})/iu.test(line);
