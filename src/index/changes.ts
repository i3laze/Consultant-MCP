/**
 * What changed in an act from one edition to the next, by comparing the texts article by article.
 *
 * The database keeps a journal of changes of its own (DT3 122), but it begins in 2014, names neighbours of the changed
 * articles and leaves out new and renamed ones, so it is not used. Reading an edition takes 20-150 ms.
 */
import type { Bank } from '../base/bank.js';
import { outline } from '../outline.js';
import { notesOf } from './annotations.js';
import type { Edition } from './editions.js';

export interface Line {
  text: string;
  /** Index in Bank.paragraphs of the edition. */
  at: number;
  /** Number of the part or point the paragraph stands in: "4.1", '' before the first one; "примечание 2" of the notes of an article. */
  part: string;
  /** Number of the point "2)" of the part. */
  point?: string;
  /** The paragraph that begins the part or the point. */
  head?: 'part' | 'point';
  /** Acts named in the editors' note right after it. */
  acts?: string[];
  /** In an act without articles: key of the annex the paragraph stands in. */
  annex?: string;
  /** Number of the row the first changed cell stands in: "43". */
  row?: string;
  /** Cells of a table joined in one line; the same number on both sides of a change. */
  block?: number;
}

export interface UnitText {
  /** Paragraphs of the norm, heading included. */
  lines: Line[];
  /** Acts named in the editors' notes: "от 26.06.2026 N 199-ФЗ". */
  acts: Set<string>;
  repealed: boolean;
  /** Number of the chapter the article stands in. */
  chapter: string;
  /** In an act without articles: its annexes and the rules it approves by key, with the acts that amended them. */
  annexes?: Map<string, { number: string; acts: Set<string> }>;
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
  /** Number of each part of the later text in the earlier one; a new part is not here. */
  parts?: Map<string, string>;
  /** Of an act without articles whose annexes are compared each with itself. */
  annexed?: true;
}

const clean = (p: string): string => p.replace(/\s+/g, ' ').trim();
/** A note of the editors in parentheses: "(в ред. Федерального закона от ... N ...)", "(п. 5 введен ...)". */
const NOTE = /^\((?=.*(?:в ред\.|в редакции|введен|утратил|исключен)).*\)$/i;
/** "Абзац исключен. - Федеральный закон от ... N ...": what the editors leave in the place of a paragraph. */
const GONE = /^абзац(?:ы\s[^.]{3,60})?\s(?:исключен|утратил|отменен|не применяется)[^.]*\.\s-\s.*\sN\s/i;
const isNote = (text: string): boolean => NOTE.test(text) || GONE.test(text);
const REPEALED = /^Статья \S+\s+(?:Утратила силу|Исключена|Отменена)/i;
const ACT = /от (\d\d\.\d\d\.\d{4}) N ([^\s,;()]+)/g;
/** "7.", "7.1.", "2)", and "7(4)." of a point put in later, "2(2).6." of a chapter put in later. */
const PART = /^(\d+(?:[.-]\d+)*(?:\(\d+(?:\.\d+)*\)(?:\.\d+)*)?)[.)]\s/;

/** "3.34 "Движение автобусов запрещено".": a row of an annex, its number without a sign after it. */
const ROW = /^(\d+(?:\.\d+)+)\s(?=["«]|[А-ЯЁ][а-яё])/;

/** "Примечания. 1. В настоящей статье ...", "Примечание. ...": the notes of an article have numbers of their own. */
const REMARKS = /^Примечани[ея](?!\p{L})[\s.:]*(?:(\d+(?:\.\d+)*)\.\s)?/iu;
/** "7) утратил силу. - Федеральный закон от ... N ...": the editors name the act in the text itself. */
const NAMES_ITS_ACT = /(?:утратил|исключен|отменен)\p{L}*(?!\p{L}).*\sN\s/iu;
/** The same, when it is all there is: "Исключен с 1 января 2027 года. - Постановление Правительства РФ от ... N 835". */
const GONE_BY_ACT = /^(?:\S+\s)?(?:утратил|исключен|отменен)[^.]*\.\s-\s.*\sN\s/iu;

const actsIn = (text: string): string[] => [...text.matchAll(ACT)].map((m) => `от ${m[1]} N ${m[2].replace(/\.$/, '')}`);
/** "7.30.1", "7.30-1" and "7 30 1" are the same number. */
export const unitKey = (n: string): string => n.toUpperCase().replace(/[\s.-]+/g, '-').replace(/^-|-$/g, '');
/** What must differ for a change: letters and digits; signs only between digits ("1,5" is not "15"). */
const essence = (s: string): string => s.toLowerCase().replace(/(?<=\d) (?=\d{3}(?!\d))/g, '').replace(/(\d)[^\p{L}\p{N}]+(?=\d)/gu, '$1.').replace(/[^\p{L}\p{N}.]+|\.(?!\d)|(?<!\d)\./gu, '');

/** The note under the heading of an annex; it is kept apart from the text. */
const AMENDED = /^Список изменяющих документов/i;

/** "Утверждены постановлением ..." over rules, and their name in capitals below it. */
const APPROVED = /^\s*(?:Утвержден|УТВЕРЖДЕН)[аоы]?(?!\p{L})/iu;
const LINES_OF_APPROVAL = 9;
const LONGEST_NAME = 120;

/** Name of the rules that begin with this paragraph: "ПРАВИЛА ОБУЧЕНИЯ ПО ОХРАНЕ ТРУДА". */
export function approvedName(paragraphs: string[], at: number): string | undefined {
  if (!APPROVED.test(paragraphs[at]) || paragraphs[at].length > 80) return undefined;
  let i = at + 1;
  while (i < at + LINES_OF_APPROVAL && !IN_CAPITALS.test(clean(paragraphs[i] ?? ''))) i++;
  const name: string[] = [];
  for (; IN_CAPITALS.test(clean(paragraphs[i] ?? '')); i++) name.push(clean(paragraphs[i]));
  const whole = name.join(' ');
  return whole.length <= LONGEST_NAME ? whole || undefined : `${whole.slice(0, whole.lastIndexOf(' ', LONGEST_NAME))} …`;
}
const IN_CAPITALS = /^(?!УТВЕРЖДЕН|[IVX]+\.)(?=.*[А-ЯЁ]{4})[^а-яё]+$/;

const newUnit = (chapter: string): UnitText => ({ lines: [], acts: new Set(), repealed: false, chapter });

export function actText(paragraphs: string[], notes: Map<number, string> = new Map()): ActText {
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
  const annexActs = (from: number, to: number): string[] => [...notes].flatMap(([at, text]) => (at >= from && at < to && AMENDED.test(text) ? actsIn(text) : []));
  // An act without articles is compared by its points, whatever annexes it has.
  const annexes = headings.some((h) => h.unit === 'article') ? [] : units.splice(0);
  if (!units.length) {
    paragraphs.forEach((_, i) => {
      const name = approvedName(paragraphs, i);
      if (name) annexes.push({ number: name, from: i, to: paragraphs.length, chapter: '' });
    });
    annexes.sort((a, b) => a.from - b.from).forEach((x, i) => (x.to = annexes[i + 1]?.from ?? paragraphs.length));
  }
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
    if (/^Приложение/.test(number)) for (const act of annexActs(from, to)) unit.acts.add(act);
    if (annexes.length) {
      unit.annexes = new Map();
      for (const x of annexes) {
        const acts = unit.annexes.get(unitKey(x.number))?.acts ?? new Set();
        for (const act of annexActs(x.from, x.to)) acts.add(act);
        unit.annexes.set(unitKey(x.number), { number: x.number, acts });
      }
    }
    let part = '';
    let point = '';
    let remarks = '';
    // A list whose points end with ";" is over after the one that ends with "."; what follows belongs to the part again.
    let list = false;
    let above = '';
    // The section of an annex its rows belong to: "3. Запрещающие знаки".
    let open = '';
    const inArticle = number !== '' && !/^Приложение/.test(number);
    for (let i = from; i < to; i++) {
      const text = clean(paragraphs[i]);
      if (!text) continue;
      const annex = annexes.find((x) => i >= x.from && i < x.to);
      if (annex?.from === i) part = point = '';
      const heading = i === from && number !== '';
      if (heading && REPEALED.test(text)) unit.repealed = true;
      if (isNote(text) || (heading && unit.repealed)) for (const act of actsIn(text)) unit.acts.add(act);
      if (isNote(text)) {
        const above = unit.lines[unit.lines.length - 1];
        if (above && actsIn(text).length) above.acts = [...(above.acts ?? []), ...actsIn(text)];
        continue;
      }
      const numbered = PART.exec(text) ?? (inArticle ? null : ROW.exec(text));
      const remark = inArticle ? REMARKS.exec(text) : null;
      let head: Line['head'];
      if (remark) {
        remarks = 'примечание ';
        [part, point] = [`${remarks}${remark[1] ?? ''}`.trim(), ''];
      } else if (numbered && text[numbered[1].length] === ' ') {
        // What follows the rows belongs to their section: "3" for "3.34".
        const section = numbered[1].split('.')[0];
        unit.lines.push({ text, at: i, part: numbered[1], head: 'part', ...(annex ? { annex: unitKey(annex.number) } : {}) });
        [part, point, list, above] = [open === section ? section : '', '', false, text];
        continue;
      } else if (numbered && text[numbered[1].length] !== ')') {
        [part, point, head] = [remarks + numbered[1], '', 'part'];
        if (/^\d+$/.test(numbered[1])) open = numbered[1];
      } else if (numbered) [point, head] = [numbered[1], 'point'];
      else if (point && list && above.endsWith('.') && /^[А-ЯЁ]/.test(text)) point = '';
      list = !!point && (list || text.endsWith(';'));
      above = text;
      unit.lines.push({ text, at: i, part, ...(point ? { point } : {}), ...(head ? { head } : {}), ...(annex ? { annex: unitKey(annex.number) } : {}) });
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
  let annexes = false;
  for (const s of text.split(/[,;]|\s+и\s+/)) {
    const [, word = '', number] = /^\s*(глав[аыу]|гл\.?|стать[яию]|ст\.?|пункты?|п\.)?\s*(.*?)\s*$/i.exec(s)!;
    // "приложение 3, 4": annexes until another word comes.
    annexes = /^приложени/i.test(number) || (annexes && !word && /^\d/.test(number));
    const key = unitKey((annexes ? number.replace(/^(?=\d)/, 'приложение ') : number).replace(/\.$/, '').replace(/^(приложени)[ея]\s*(?:N|№)?\s*/i, '$1е '));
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
export const scopeNames = (scope: Scope): string[] => [...scope.articles.map(unitName), ...scope.chapters.map((c) => `глава ${c.replace(/-/g, '.')}`)];
const unitName = (key: string): string => key.replace(/^ПРИЛОЖЕНИЕ-?/, 'приложение ').replace(/-/g, '.').trim();

/** The articles and chapters of the scope that the text has, as they were asked about. */
export function present(text: ActText, scope: Scope): string[] {
  const units = [...text].filter(([n]) => n);
  const whole = text.size === 1 ? text.get('') : undefined;
  return [
    ...scope.articles.filter((a) => units.some(([n]) => unitKey(n) === a) || whole?.annexes?.has(a) || whole?.lines.some((l) => unitKey(l.part) === a || unitKey(l.part).startsWith(`${a}-`))).map(unitName),
    ...scope.chapters.filter((c) => units.some(([, u]) => unitKey(u.chapter) === c) || whole?.lines.some((l) => unitKey(l.part).startsWith(`${c}-`))).map((c) => `глава ${c.replace(/-/g, '.')}`),
  ];
}

/** What of the text the scope covers. */
export function narrow(text: ActText, scope: Scope): ActText {
  const out: ActText = new Map();
  const { articles, chapters } = scope;
  for (const [n, u] of text) if (n && (chapters.includes(unitKey(u.chapter)) || articles.includes(unitKey(n)))) out.set(n, u);
  const whole = text.size === 1 ? text.get('') : undefined;
  // No articles: the points asked about, with those below them.
  if (whole) {
    // A chapter of an act without articles is told by the numbers of its points.
    for (const a of [...articles, ...chapters]) {
      const annex = whole.annexes?.get(a);
      if (annex) {
        out.set(annex.number, { ...whole, lines: whole.lines.filter((l) => l.annex === a), acts: annex.acts });
        continue;
      }
      // The act and each of the rules in it number their points anew.
      const byText = new Map<string | undefined, Line[]>();
      for (const l of whole.lines) if (unitKey(l.part) === a || unitKey(l.part).startsWith(`${a}-`)) byText.set(l.annex, [...(byText.get(l.annex) ?? []), l]);
      for (const [key, lines] of byText) out.set(`${a.replace(/-/g, '.')}${key === undefined ? '' : `, ${whole.annexes?.get(key)?.number ?? key}`}`, { ...whole, lines, acts: new Set() });
    }
  }
  return out;
}

/** Acts the notes name for the first time; else those of the notes under the changed paragraphs: a law amends an article twice. */
function newActs(old: UnitText | undefined, now: UnitText, gone: Line[], added: Line[]): string[] {
  const told = (lines: Line[], how: RegExp): string[] => lines.flatMap((l) => (how.test(l.text) ? actsIn(l.text) : []));
  const inPlace = told(added, GONE_BY_ACT).filter((a) => !told(gone, GONE_BY_ACT).includes(a) && !old?.acts.has(a));
  const fresh = [...new Set([...[...now.acts].filter((a) => !old?.acts.has(a)), ...(old ? inPlace : [])])];
  if (fresh.length || !old) return fresh;
  // An act that amended these paragraphs before counts when more notes name it now.
  const times = (lines: Line[], act: string): number => lines.filter((l) => l.acts?.includes(act)).length;
  const noted = [...new Set(added.flatMap((l) => l.acts ?? []))];
  // A note that only moved to another paragraph stands as often as before in the whole article.
  const all = (lines: Line[], act: string): number => lines.reduce((n, l) => n + (l.acts ?? []).filter((a) => a === act).length, 0);
  const risen = noted.filter((a) => all(now.lines, a) > all(old.lines, a));
  if (risen.length) return risen;
  const first = noted.filter((a) => !times(gone, a));
  if (first.length) return first;
  const more = noted.filter((a) => times(added, a) > times(gone, a));
  if (more.length) return more;
  const earlier = new Set(told(gone, NAMES_ITS_ACT));
  return [...new Set(told(added, NAMES_ITS_ACT))].filter((a) => !earlier.has(a));
}

/** The text of a paragraph without its number, or the word before a note of an article. */
const bodyOf = (text: string): string => {
  const body = text.replace(REMARKS, '').replace(PART, '');
  return body === text ? text.replace(ROW, '') : body;
};

/** Unmatched parts of both texts more than this, multiplied, are not compared by their likeness. */
const MOST_COMPARED = 10_000;
/** A shorter beginning of a part says nothing about which part it is. */
const TELLING = 20;

/** Which part of the earlier text each part of the later one was: by the same text under its number, under another, then by likeness. */
function alignParts(old: Line[], now: Line[]): Map<string, string> {
  const heads = (lines: Line[]): Map<string, string> => {
    const out = new Map<string, string>();
    // "Примечания:" alone is no text of a note.
    for (const l of lines) if (!out.has(l.part) && bodyOf(l.text)) out.set(l.part, bodyOf(l.text));
    return out;
  };
  const before = heads(old);
  const after = heads(now);
  const parts = new Map<string, string>();
  const pair = (p: string, q: string): void => {
    parts.set(p, q);
    before.delete(q);
    after.delete(p);
  };
  if (before.has('') && after.has('')) pair('', '');
  for (const [p, head] of [...after]) if (before.has(p) && essence(before.get(p)!) === essence(head)) pair(p, p);
  const byText = new Map([...before].map(([q, head]) => [essence(head), q]));
  for (const [p, head] of [...after]) {
    const q = byText.get(essence(head));
    if (q !== undefined && before.has(q) && essence(head).length >= TELLING) pair(p, q);
  }
  if (before.size * after.size <= MOST_COMPARED) {
    for (const [p, head] of [...after]) {
      let best: string | undefined;
      let score = OTHER_PART;
      for (const [q, was] of before) {
        const s = likeness(was, head);
        if (s > score || (s === score && (best === undefined || q === p))) [best, score] = [q, s];
      }
      if (best !== undefined) pair(p, best);
    }
  }
  for (const p of [...after.keys()]) if (before.has(p)) pair(p, p);
  return parts;
}

/** Where a line stands: in the maps of parts, a point is under the number of its part. */
const placeOf = (l: Line): string => (l.point ? `${l.part}\n${l.point}` : l.part);

/** The same for the points "1)" of one part, which are inserted and renumbered more freely: a number alone says little. */
function alignPoints(old: Line[], now: Line[], parts: Map<string, string>): void {
  const heads = (lines: Line[]): Map<string, string> => {
    const out = new Map<string, string>();
    for (const l of lines) if (l.head === 'point' && !out.has(placeOf(l))) out.set(placeOf(l), l.text.replace(PART, ''));
    return out;
  };
  const before = heads(old);
  const after = heads(now);
  const pair = (p: string, q: string): void => {
    parts.set(p, q);
    before.delete(q);
    after.delete(p);
  };
  const numberOf = (place: string): string => place.slice(place.indexOf('\n'));
  const sameNumber = (p: string): string | undefined => [...before.keys()].find((q) => numberOf(q) === numberOf(p));
  for (const [p, head] of [...after]) {
    const q = sameNumber(p);
    if (q !== undefined && essence(before.get(q)!) === essence(head)) pair(p, q);
  }
  const byText = new Map([...before].map(([q, head]) => [essence(head), q]));
  for (const [p, head] of [...after]) {
    const q = byText.get(essence(head));
    if (q !== undefined && before.has(q) && essence(head).length >= TELLING) pair(p, q);
  }
  const likest = (least: number): void => {
    if (before.size * after.size > MOST_COMPARED) return;
    const pairs = [...after].flatMap(([p, head]) => [...before].map(([q, was]) => ({ p, q, s: likeness(was, head) }))).filter((x) => x.s >= least);
    for (const { p, q } of pairs.sort((x, y) => y.s - x.s)) if (after.has(p) && before.has(q)) pair(p, q);
  };
  likest(OTHER_PART);
  for (const [p, head] of [...after]) {
    const q = sameNumber(p);
    if (q !== undefined && likeness(before.get(q)!, head) >= SAME_PART) pair(p, q);
  }
  likest(OTHER_POINT);
}

/** Lines of both texts left when equal ones have cancelled each other, one for one. */
function unmatched(old: Line[], now: Line[], oldKey: (l: Line) => string, nowKey: (l: Line) => string): [Line[], Line[]] {
  const count = new Map<string, number>();
  for (const l of now) count.set(nowKey(l), (count.get(nowKey(l)) ?? 0) + 1);
  const common = new Map<string, number>();
  const take = (from: Map<string, number>, k: string): boolean => {
    const n = from.get(k) ?? 0;
    if (n) from.set(k, n - 1);
    return n > 0;
  };
  const gone = old.filter((l) => {
    if (!take(count, oldKey(l))) return true;
    common.set(oldKey(l), (common.get(oldKey(l)) ?? 0) + 1);
    return false;
  });
  return [gone, now.filter((l) => !take(common, nowKey(l)))];
}

/** Paragraphs no longer than this are cells of a table when so many stand in a row. */
const CELL_CHARS = 80;
const CELLS_IN_A_ROW = 8;
/** Changed cells with no more unchanged ones between them are shown together. */
const CELLS_BETWEEN = 3;
/** The first cell of a row: "43.", "44(1).". */
const ROW_NUMBER = /^(\d+(?:\(\d+\))*(?:\s?[-–]\s?\d+(?:\(\d+\))*)?)\.$/;
/** A row no longer than this is shown whole. */
const CELLS_OF_A_ROW = 14;
/** A dash is a cell too: "1" that became "-". */
const inCell = (l: Line): string => essence(l.text) || (/^[-–—]$/.test(l.text) ? '-' : '');
const isCell = (l: Line): boolean => l.text.length <= CELL_CHARS && inCell(l) !== '';

/** The row a stretch of cells lies in, from its number to the next one. */
function rowAround(cells: Line[], [start, end]: [number, number]): [number, number] | undefined {
  let from = start;
  while (from >= 0 && start - from < CELLS_OF_A_ROW && !ROW_NUMBER.test(cells[from]?.text ?? '')) from--;
  if (from < 0 || !ROW_NUMBER.test(cells[from]?.text ?? '')) return undefined;
  let to = from + 1;
  while (to < cells.length && !ROW_NUMBER.test(cells[to].text)) to++;
  return to - from <= CELLS_OF_A_ROW && end <= to ? [from, to] : undefined;
}

function hasTable(lines: Line[]): boolean {
  let row = 0;
  return lines.some((l) => (row = isCell(l) ? row + 1 : 0) >= CELLS_IN_A_ROW);
}

/** Cells of a table compared in their order ("V + 30" stands in many rows): each changed stretch as one line, after the cell before it. */
function tableChanges(old: Line[], now: Line[], firstBlock: number): [Line[], Line[]] {
  const ranges = wordChanges(old.map(inCell), now.map(inCell));
  const joined: typeof ranges = [];
  for (const range of ranges) {
    const [rowA, rowB] = [rowAround(old, range.a), rowAround(now, range.b)];
    // A changed cell is told by its row; a row that came or went is one already.
    const whole = rowA && rowB && old[rowA[0]].text === now[rowB[0]].text && (range.a[0] > rowA[0] || range.b[0] > rowB[0]);
    const r = whole ? { a: rowA, b: rowB } : range;
    const last = joined[joined.length - 1];
    if (last && (r.a[0] < last.a[1] || r.b[0] < last.b[1] || (!whole && r.a[0] - last.a[1] <= CELLS_BETWEEN))) (last.a[1] = Math.max(last.a[1], r.a[1])), (last.b[1] = Math.max(last.b[1], r.b[1]));
    else joined.push({ a: [...r.a], b: [...r.b] });
  }
  const lineOf = (from: Line[], [start, end]: [number, number], block: number): Line[] => {
    if (start === end) return [];
    const cells = from.slice(start, end);
    const acts = cells.flatMap((l) => l.acts ?? []);
    let row: string | undefined;
    for (let i = start; !row && i >= Math.max(0, start - CELLS_IN_A_ROW); i--) row = ROW_NUMBER.exec(from[i].text)?.[1];
    return [{ ...cells[0], text: [...(ROW_NUMBER.test(cells[0].text) ? [] : from.slice(Math.max(0, start - 1), start)), ...cells].map((l) => l.text).join(' | '), block, ...(row ? { row } : {}), ...(acts.length ? { acts } : {}) }];
  };
  return [joined.flatMap((r, i) => lineOf(old, r.a, firstBlock + i)), joined.flatMap((r, i) => lineOf(now, r.b, firstBlock + i))];
}

/** A line with an amount may stand under several points by chance; a long one hardly does. */
const AMOUNT = /\d|рубл|процент/i;
const LONG_LINE = 80;

/** Lines that stand once in each text are the same line, wherever a new point has pushed it. */
function movedLines(old: Line[], now: Line[], gone: Line[], added: Line[], fits: (l: Line) => boolean): Set<Line> {
  const once = (lines: Line[]): Set<string> => {
    const count = new Map<string, number>();
    for (const l of lines) count.set(essence(l.text), (count.get(essence(l.text)) ?? 0) + 1);
    return new Set([...count].filter(([, n]) => n === 1).map(([t]) => t));
  };
  const [inOld, inNow] = [once(old), once(now)];
  const lost = new Map(gone.filter(fits).map((l) => [essence(l.text), l]));
  const out = new Set<Line>();
  for (const l of added) {
    const was = fits(l) ? lost.get(essence(l.text)) : undefined;
    if (was && inOld.has(essence(l.text)) && inNow.has(essence(l.text))) out.add(l).add(was);
  }
  return out;
}

/** The lines of two texts of one article that differ. */
function difference(old: Line[], now: Line[]): { gone: Line[]; added: Line[]; parts: Map<string, string> } {
  const parts = new Map<string, string>();
  if (old.length === now.length && old.every((l, i) => l.text === now[i].text)) return { gone: [], added: [], parts };
  for (const [p, q] of alignParts(old, now)) {
    parts.set(p, q);
    alignPoints(old.filter((l) => l.part === q), now.filter((l) => l.part === p), parts);
  }
  // One sentence may stand in several parts (a fine in the КоАП) and change in one of them: a part is compared with itself.
  const wasPlace = (l: Line): string => parts.get(placeOf(l)) ?? `new ${placeOf(l)}`;
  let gone = old;
  let added = now;
  const blocks: [Line[], Line[]] = [[], []];
  for (const [p, q] of [...parts]) {
    if (p.includes('\n')) continue;
    const a = old.filter((l) => l.part === q);
    const b = now.filter((l) => l.part === p);
    if (!hasTable(a) && !hasTable(b)) continue;
    const [cellsA, cellsB] = [a.filter(isCell), b.filter(isCell)];
    if (cellsA.length * cellsB.length > MAX_TABLE * 4) continue;
    const [was, is] = tableChanges(cellsA, cellsB, blocks[0].length + blocks[1].length);
    blocks[0].push(...was);
    blocks[1].push(...is);
    const seen = new Set([...cellsA, ...cellsB]);
    gone = gone.filter((l) => !seen.has(l));
    added = added.filter((l) => !seen.has(l));
  }
  [gone, added] = unmatched(gone, added, (l) => `${placeOf(l)}\n${l.text}`, (l) => `${wasPlace(l)}\n${l.text}`);
  [gone, added] = unmatched(gone, added, (l) => `${placeOf(l)}\n${essence(l.text)}`, (l) => `${wasPlace(l)}\n${essence(l.text)}`);
  const settle = (same: Set<Line>): void => {
    if (!same.size) return;
    gone = gone.filter((l) => !same.has(l));
    added = added.filter((l) => !same.has(l));
  };
  for (const [p, q] of parts) {
    if (p.includes('\n')) continue;
    const [a, b] = [gone.filter((l) => l.part === q), added.filter((l) => l.part === p)];
    if (a.length && b.length) settle(movedLines(old.filter((l) => l.part === q), now.filter((l) => l.part === p), a, b, (l) => !AMOUNT.test(l.text) || l.text.length >= LONG_LINE));
  }
  // "Примечание. ..." has become "1. ..." when a second note came: the note is the same.
  const isNoteText = (l: Line): boolean => l.part.startsWith('примечание');
  const sameNotes = new Set<Line>();
  for (const l of added.filter(isNoteText)) {
    const was = gone.find((w) => isNoteText(w) && !sameNotes.has(w) && essence(bodyOf(w.text)) === essence(bodyOf(l.text)));
    if (was) sameNotes.add(l).add(was);
    else if (!bodyOf(l.text)) sameNotes.add(l);
  }
  settle(sameNotes);
  // A heading over the next points is counted to the point before it, whichever that is.
  settle(movedLines(old, now, gone, added, (l) => !AMOUNT.test(l.text) && !/[.;:,]$/.test(l.text)));
  // A part put in before the last lines of another takes them over: several equal lines at the end of both are the same ones.
  const order = [...new Set(now.map((l) => l.part))];
  for (const [i, p] of order.entries()) {
    const above = parts.get(order[i - 1] ?? '');
    if (parts.has(p) || above === undefined) continue;
    const a = old.filter((l) => l.part === above);
    const b = now.filter((l) => l.part === p);
    let n = 0;
    while (n < a.length && n < b.length && essence(a[a.length - 1 - n].text) === essence(b[b.length - 1 - n].text)) n++;
    if (n < 2) continue;
    settle(new Set([...a.slice(-n), ...b.slice(-n)]));
  }
  // Paragraphs of a part that is only in one of the texts may have stood under another number or under none.
  const kept = new Set(parts.values());
  const free = (part: string, paired: boolean): boolean => part === '' || !paired;
  const [looseOld, looseNow] = [gone.filter((l) => free(l.part, kept.has(l.part))), added.filter((l) => free(l.part, parts.has(l.part)))];
  const left = new Set(unmatched(looseOld, looseNow, (l) => essence(l.text), (l) => essence(l.text)).flat());
  const loose = new Set([...looseOld, ...looseNow]);
  const real = (l: Line): boolean => (!loose.has(l) || left.has(l)) && essence(l.text) !== '';
  const inOrder = (x: Line, y: Line): number => x.at - y.at;
  return { gone: [...gone.filter(real), ...blocks[0]].sort(inOrder), added: [...added.filter(real), ...blocks[1]].sort(inOrder), parts };
}

/** An act without articles, each annex apart: rows of different annexes have the same numbers. */
function byAnnex(before: ActText, after: ActText): [ActText, ActText] {
  const whole = (t: ActText): UnitText | undefined => (t.size === 1 && t.get('')?.annexes?.size ? t.get('') : undefined);
  const [old, now] = [whole(before), whole(after)];
  if (!old || !now) return [before, after];
  const split = (u: UnitText): ActText => {
    const out: ActText = new Map([['', { ...u, lines: u.lines.filter((l) => !l.annex) }]]);
    for (const [key, { number, acts }] of u.annexes!) out.set(number, { ...u, acts, lines: u.lines.filter((l) => l.annex === key) });
    return out;
  };
  return [split(old), split(now)];
}

/** Rules under a new name are the same rules, when no others came or went: later name to earlier one. */
function renamedRules(before: ActText, after: ActText, annexed: boolean): Map<string, string> {
  const kindOf = (n: string): string | undefined => (n.includes(', ') && /^\d/.test(n) ? n.slice(0, n.indexOf(', ')) : annexed && n && !/^Приложение/i.test(n) ? 'rules' : undefined);
  const only = (a: ActText, b: ActText): Map<string, string[]> => {
    const out = new Map<string, string[]>();
    for (const n of a.keys()) {
      const kind = b.has(n) ? undefined : kindOf(n);
      if (kind) out.set(kind, [...(out.get(kind) ?? []), n]);
    }
    return out;
  };
  const [gone, come] = [only(before, after), only(after, before)];
  return new Map([...come].flatMap(([kind, names]) => (names.length === 1 && gone.get(kind)?.length === 1 ? [[names[0], gone.get(kind)![0]] as const] : [])));
}

/** Articles that differ, in the order of the later text; changes of punctuation alone do not count. */
export function compareTexts(wholeBefore: ActText, wholeAfter: ActText): UnitChange[] {
  const out: UnitChange[] = [];
  const [before, after] = byAnnex(wholeBefore, wholeAfter);
  const annexed = after !== wholeAfter ? { annexed: true as const } : {};
  const renamed = renamedRules(before, after, !!annexed.annexed);
  for (const [number, now] of after) {
    const old = before.get(renamed.get(number) ?? number);
    const { gone, added, parts } = old ? difference(old.lines, now.lines) : { gone: [], added: now.lines, parts: undefined };
    if (old ? !added.length && !gone.length : !now.lines.length) continue;
    out.push({
      number,
      kind: !old ? 'added' : now.repealed && !old.repealed ? 'repealed' : 'changed',
      acts: newActs(old, now, gone, added),
      was: gone,
      now: added,
      ...(parts ? { parts } : {}),
      ...annexed,
    });
  }
  for (const [number, old] of before) {
    if (!after.has(number) && ![...renamed.values()].includes(number) && old.lines.length) out.push({ number, kind: 'removed', acts: [], was: old.lines, now: [], ...annexed });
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
  /** Number of the part the old text stood under, when it was another one. */
  was_part?: string;
  /** Point "2)" of the part the paragraph stands under. */
  point?: string;
  /** Number of the row of a table: "43". */
  row?: string;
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
/** Points of one part under different numbers. */
const OTHER_POINT = 0.6;

/** "от 200 001 рубля до 1 000 000 рублей - ...": the bounds of a step of a scale, as they are written. */
function stepOf(text: string): string[] | undefined {
  const m = /^(?:\d+\)\s)?(?:(?:от|свыше|более)\s([\d ]*\d)\D{0,40}?)?(?:до\s([\d ]*\d))?(?=\D)/i.exec(text.slice(0, 120));
  if (!m || (!m[1] && !m[2])) return undefined;
  // "Свыше 1 000 000" and "от 1 000 001" are one bound.
  return [m[1], m[2]].map((n) => (n ? String(Math.floor(Number(n.replace(/ /g, '')) / 10)) : ''));
}
/** Steps of a scale that was cut anew are not each other's earlier text, however alike they read. */
function otherStep(a: string, b: string): boolean {
  const [x, y] = [stepOf(a), stepOf(b)];
  if (!x || !y) return false;
  return !x.some((n, i) => n !== '' && n === y[i]);
}

/**
 * The changed paragraphs, old and new side by side, long ones cut to the words that differ. A paragraph is set against one
 * of the same part only: the penalty of a new part is not the penalty of another one raised. A renumbered part keeps its text.
 */
export function changedParagraphs(c: Pick<UnitChange, 'was' | 'now' | 'parts'>, max: number): ChangedParagraph[] {
  const body = (l: Line): string => bodyOf(l.text);
  const mate = new Map<Line, Line>();
  const taken = new Set<Line>();
  const pair = (now: Line, was: Line | undefined): void => {
    if (!was) return;
    mate.set(now, was);
    taken.add(was);
  };
  /** The likest of all pairs first: an inserted paragraph must not take the old text of the next one. */
  const pairUp = (now: Line[], was: Line[], least: number): void => {
    if (now.length * was.length > MOST_COMPARED) return;
    const pairs = now.flatMap((n) => was.map((w) => ({ n, w, s: likeness(body(w), body(n)) }))).filter((p) => p.s >= least && !otherStep(p.w.text, p.n.text));
    for (const { n, w } of pairs.sort((x, y) => y.s - x.s)) if (!mate.has(n) && !taken.has(w)) pair(n, w);
  };
  for (const l of c.now) if (l.block !== undefined) pair(l, c.was.find((w) => w.block === l.block));
  const [freeWas, freeNow] = [c.was.filter((l) => l.block === undefined), c.now.filter((l) => l.block === undefined)];
  // Parts first: by their number, then by their text under another number.
  const isHead = (l: Line): boolean => l.head === 'part';
  const heads = freeNow.filter(isHead);
  const oldPart = (part: string): string | undefined => (c.parts ? c.parts.get(part) : part);
  for (const l of heads) pair(l, freeWas.find((w) => !taken.has(w) && isHead(w) && w.part === oldPart(l.part)));
  // Of a part that is only in one text: the same words under another number, or under none before.
  const loose = freeWas.filter((w) => isHead(w) || (w.part === '' && !w.head));
  pairUp(heads.filter((l) => !mate.has(l)), loose.filter((w) => !taken.has(w)), OTHER_PART);
  const before = new Map<string, string>();
  for (const [now, was] of mate) if (heads.includes(now)) before.set(now.part, was.part);
  const oldPlace = (l: Line): string | undefined => {
    const part = before.get(l.part);
    if (!l.point) return part ?? oldPart(l.part);
    return part === undefined || c.parts?.has(placeOf(l)) ? oldPart(placeOf(l)) : `${part}\n${l.point}`;
  };
  const groups = new Map<string, Line[]>();
  for (const l of freeNow) {
    if (mate.has(l) || isHead(l)) continue;
    if (l.head === 'point') pair(l, freeWas.find((w) => !taken.has(w) && w.head === 'point' && placeOf(w) === oldPlace(l)));
    else groups.set(placeOf(l), [...(groups.get(placeOf(l)) ?? []), l]);
  }
  for (const lines of groups.values()) pairUp(lines, freeWas.filter((w) => !w.head && !taken.has(w) && placeOf(w) === oldPlace(lines[0])), SAME_PART);
  // A new point takes over what stood after the last one: only a long paragraph is known by its words.
  const long = (l: Line): boolean => !l.head && l.text.length >= LONG_LINE;
  for (const part of new Set(freeNow.filter((l) => !mate.has(l) && long(l)).map((l) => l.part))) {
    pairUp(freeNow.filter((l) => l.part === part && !mate.has(l) && long(l)), freeWas.filter((w) => !taken.has(w) && long(w) && w.part === (before.get(part) ?? oldPart(part))), OTHER_PART);
  }
  // The first paragraph of a point shows its number itself, unless its beginning is left out.
  const labels = (l: Line, begins = true): { part?: string; point?: string; row?: string } => ({ ...(l.part ? { part: l.part } : {}), ...(l.point && (!l.head || (l.head === 'point' && !begins)) ? { point: `${l.point})` } : {}), ...(l.row ? { row: l.row } : {}) });
  const out: (ChangedParagraph & { at: number })[] = [];
  let at = -1;
  for (const now of c.now) {
    const was = mate.get(now);
    const part = { ...labels(now), ...(was?.head === 'part' && now.head === 'part' && was.part !== now.part ? { was_part: was.part } : {}) };
    if (!was) out.push({ ...part, paragraph: now.at, now: cutEnd(now.text, max), ...(now.text.length > max ? { cut: true } : {}), at: now.at });
    else if (was.text.length <= max / 2 && now.text.length <= max / 2) out.push({ ...part, paragraph: now.at, was: was.text, now: now.text, at: now.at });
    else {
      const a = words(was.text);
      const b = words(now.text);
      const changes = wordChanges(a, b);
      const old = excerpt(a, changes.map((x) => x.a), max);
      const late = excerpt(b, changes.map((x) => x.b), max);
      out.push({ ...part, ...labels(now, !late.text.startsWith('…')), paragraph: now.at, was: old.text, now: late.text, ...(old.cut || late.cut ? { cut: true } : {}), at: now.at });
    }
  }
  // What went away stands where it stood, by the order of the old text.
  const place = new Map([...mate].map(([now, was]) => [was, now.at]));
  const gone: typeof out = [];
  for (const was of c.was) {
    at = place.get(was) ?? at;
    if (!taken.has(was)) gone.push({ ...labels(was), was: cutEnd(was.text, max), ...(was.text.length > max ? { cut: true } : {}), at: at + 0.5 });
  }
  return rowsJoined(withoutMoved([...gone, ...out].sort((x, y) => x.at - y.at))).map(({ at: _, ...p }) => p);
}

type Placed = ChangedParagraph & { at: number };

/** A heading between the rows of a table that only stands at another place is no change, as long as something else is. */
function withoutMoved(all: Placed[]): Placed[] {
  const moved = new Set<Placed>();
  for (const p of all) {
    if (p.now !== undefined || !p.was || p.was.length <= CELL_CHARS) continue;
    const same = all.find((x) => x.was === undefined && x.now === p.was && !moved.has(x));
    if (same) moved.add(p).add(same);
  }
  const rest = all.filter((p) => !moved.has(p));
  return rest.length ? rest : all;
}

/** The figures of a new row are one line, not a paragraph each: "10,53 | 36,78 | 11,58". */
function rowsJoined(all: Placed[]): Placed[] {
  const out: Placed[] = [];
  const isFigure = (p: Placed): boolean => p.was === undefined && !!p.now && /^[\d\s.,%()<>|-]+$/.test(p.now);
  for (const p of all) {
    const last = out.at(-1);
    if (last && isFigure(last) && isFigure(p) && last.part === p.part && last.point === p.point) out[out.length - 1] = { ...last, now: `${last.now} | ${p.now}` };
    else out.push(p);
  }
  return out;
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
  else text = actText(bank.paragraphs(id), notesOf(bank, id));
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
