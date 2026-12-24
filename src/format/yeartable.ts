/**
 * Tables with rates by years, whose cells the database keeps out of order.
 *
 * A cell of several lines ("в 2025 году", "в 2026 году" ...) is stored line by line across the row, so that the name of
 * the next row stands before the last values of the row above, or before all of them. Nothing in the file marks rows or
 * cells. But every year line has one value, and the values come in the order of the lines: counting restores the rows.
 */
export interface YearRow {
  name: string;
  /** Paragraph of the name. */
  at: number;
  cells: { year: string; value: string }[];
}

export interface YearTable {
  from: number;
  to: number;
  /** Undefined when the values do not fit the lines: the rows cannot be told. */
  rows?: YearRow[];
}

/** The line of a cell; "с 2026 года" and "на 2026 год" are the headings of columns as a rule. */
const YEAR_LINE = /^в\s20\d\d\sгоду(?:\s\P{N}{0,70})?$/iu;
const VALUE = /^[-–—]$|^\d[\d\s]*(?:[.,]\d+)?\s*(?:%|процент\p{L}*|руб\p{L}*\.?|коп\p{L}*\.?)?$/iu;
/** "(в ред. Закона ...)" between the rows. */
const NOTE = /^\(.*\)$/s;
/** What stands after the table. */
const AFTER = /^(?:Статья|Глава|Раздел|Приложение)\s|^\d+(?:\.\d+)*\.\s+\p{L}|^[^\p{Lu}]{0,3}\p{Lu}.{400,}$/su;
const MOST_LINES = 400;

/** The tables among the paragraphs in which a row name stands between the years of a row and their values. */
export function shuffledYearTables(paragraphs: string[]): YearTable[] {
  const lines = paragraphs.map((p, at) => ({ at, text: p.trim() })).filter((l) => l.text && !NOTE.test(l.text));
  const isYear = (k: number): boolean => !!lines[k] && YEAR_LINE.test(lines[k].text);
  const isValue = (k: number): boolean => !!lines[k] && VALUE.test(lines[k].text);
  const isName = (k: number): boolean => !!lines[k] && !isYear(k) && !isValue(k);
  const out: YearTable[] = [];
  for (let k = 0; k + 1 < lines.length; k++) {
    if (!isName(k) || !isYear(k + 1) || !isYear(k + 2)) continue;
    const slots: { row: YearRow; year: string }[] = [];
    const rows: YearRow[] = [];
    let filled = 0;
    let values = 0;
    let mixed = false;
    let broken = false;
    let i = k;
    for (; i < lines.length && i - k < MOST_LINES; i++) {
      const { at, text } = lines[i];
      if (isValue(i)) {
        if (filled === slots.length) {
          broken = true;
          break;
        }
        slots[filled].row.cells.push({ year: slots[filled].year, value: text });
        filled++;
        values++;
        if (filled === slots.length && !isYear(i + 1) && !isValue(i + 1)) break;
      } else if (isYear(i)) {
        slots.push({ row: rows[rows.length - 1], year: text });
      } else {
        if (AFTER.test(text)) {
          broken = true;
          break;
        }
        if (filled < slots.length) mixed = true;
        rows.push({ name: text, at, cells: [] });
        // A name before another name is the heading of a group of rows; one before more values than are still waited for has the last of them alone.
        let next = i + 1;
        while (isValue(next)) next++;
        if (next - i - 1 > slots.length - filled) slots.push({ row: rows[rows.length - 1], year: '' });
      }
    }
    // One row alone is the head of a table with a column for every year.
    if (!mixed || values < 2 || new Set(slots.map((s) => s.row)).size < 2) continue;
    const complete = !broken && filled === slots.length;
    out.push({ from: lines[k].at, to: lines[Math.min(i, lines.length - 1)].at, ...(complete ? { rows: rows.filter((r) => r.cells.length) } : {}) });
    k = i;
  }
  return out;
}

/** "до 100 л.с.: в 2025 году - 13; в 2026 году - 14" */
export const rowText = (r: YearRow): string => `${r.name.replace(/:$/, '')}: ${r.cells.map((c) => (c.year ? `${c.year} - ${c.value}` : c.value)).join('; ')}`;
