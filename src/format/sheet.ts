/** Rows of a spreadsheet as text, and how its number formats show numbers. Common to XLS and XLSX. */

export const CELL = ' | ';

export interface Sheet {
  name: string;
  /** Cells by row, each with its column. */
  rows: Map<number, Row>;
  /** Notes to cells of a row, each with the column. */
  notes?: Map<number, Row>;
}

type Row = [column: number, text: string][];

const LETTER = /^[А-ЯЁA-Z]$/i;
/** What stands in a box of its own; "№" is a caption between two fields. */
const BOX = /^[^№|]$/;
/** Boxes of a word: fewer may be the marks of a table. */
const BOXES = 4;
/** A caption of digits that make one code. */
const CODE_CAPTION = /ИНН|КПП|ОГРН|СНИЛС|ОКТМО|ОКАТО|ОКПО|КБК|идентификационный номер|код причины/i;

interface Run {
  from: number;
  to: number;
  /** Columns from one box to the next. */
  step: number;
}

/** Runs of cells with one character each. */
function runs(line: Row): Run[] {
  const out: Run[] = [];
  for (let from = 0; from < line.length; ) {
    let to = from;
    while (to < line.length && BOX.test(line[to][1])) to++;
    if (to - from >= 2) {
      const steps = Array.from({ length: to - from - 1 }, (_, i) => line[from + i + 1][0] - line[from + i][0]).sort((a, b) => a - b);
      out.push({ from, to, step: steps[(steps.length - 1) >> 1] });
    }
    from = Math.max(to, from + 1);
  }
  return out;
}

/** "1 | 2 | ... | 15" in cells of their own: the days of a time sheet, whose marks stand under them. */
function countsDays(line: Row): boolean {
  let run = 0;
  let last = NaN;
  for (const [, text] of line) {
    run = Number(text) === last + 1 ? run + 1 : 0;
    last = Number(text);
    if (run >= 7 && last >= 11) return true;
  }
  return false;
}

/** Whether the sheet is a form with a box for every character: a word stands in its boxes. Rows of single figures in a table are no such sign. */
function isBoxed(sheet: Sheet): boolean {
  if ([...sheet.rows.values()].some(countsDays)) return false;
  for (const line of sheet.rows.values()) {
    for (const { from, to } of runs(line)) {
      const letters = line.slice(from, to).filter(([, t]) => LETTER.test(t)).map(([, t]) => t);
      if (letters.length >= BOXES && new Set(letters).size >= 3) return true;
    }
  }
  return false;
}

/** The characters of neighbouring boxes put together: an empty box is a space, a wider gap begins another field. */
function unboxed(line: Row, boxed: boolean): Row {
  const out: Row = [];
  let next = 0;
  for (const { from, to, step } of runs(line)) {
    // Without words in boxes only the digits of a code are known to belong together.
    // "Х | М": a mark and its caption.
    if (to - from === 2 && /^[ХXV]$/i.test(line[from][1]) && LETTER.test(line[from + 1][1])) continue;
    if (!boxed && !(to - from >= BOXES && from > 0 && CODE_CAPTION.test(line[from - 1][1]))) continue;
    out.push(...line.slice(next, from));
    for (let i = from; i < to; i++) {
      const gap = i === from ? Infinity : line[i][0] - line[i - 1][0];
      if (gap > step * 2.5) out.push([...line[i]]);
      else out[out.length - 1][1] += (gap >= step * 1.5 ? ' ' : '') + line[i][1];
    }
    next = to;
  }
  out.push(...line.slice(next));
  return out;
}

/** Cells of a row that make it one of a table, and rows that make a table. */
const TABLE = 3;
/** Rows in a row without a table's cells (the title of a section) that do not end it. */
const TITLES = 3;

/**
 * Empty cells of tables filled in, so that a value stays under its heading. A table is rows that stand in the same
 * columns; the columns are those of its first rows, the headings, and those more than one row uses.
 */
function withEmptyCells(lines: Row[]): void {
  let table: Row[] = [];
  let used = new Map<number, number>();
  let head = new Set<number>();
  let titles = 0;
  const end = (): void => {
    if (table.filter((l) => l.length >= TABLE).length >= TABLE) {
      const columns = [...used].filter(([c, n]) => n > 1 || head.has(c)).map(([c]) => c).sort((a, b) => a - b);
      for (const line of table) {
        // A cell that begins inside of a wider column stands in that column.
        const own = new Map<number, string>();
        for (const [c, text] of line) {
          const place = head.has(c) || (used.get(c) ?? 0) > 1 ? c : (columns.findLast((x) => x < c) ?? c);
          own.set(own.has(place) || line.some(([x]) => x === place) ? c : place, text);
        }
        const last = Math.max(...own.keys());
        const all = [...new Set([...columns.filter((c) => c < last), ...own.keys()])].sort((a, b) => a - b);
        line.splice(0, line.length, ...all.map((c): [number, string] => [c, own.get(c) ?? '']));
      }
    }
    [table, used, head, titles] = [[], new Map(), new Set(), 0];
  };
  for (const line of lines) {
    if (line.length === 1) {
      if (table.length && ++titles > TITLES) end();
      continue;
    }
    const shared = line.filter(([c]) => used.has(c)).length;
    // The rows of a heading share fewer columns: a cell may span several of the row below.
    if (table.length && shared < Math.min(line.length, used.size) * (table.length < TABLE ? 0.5 : 0.7)) end();
    if (line.length < TABLE && !table.length) continue;
    titles = 0;
    table.push(line);
    for (const [c] of line) {
      used.set(c, (used.get(c) ?? 0) + 1);
      if (table.length <= TABLE) head.add(c);
    }
  }
  end();
}

/** One line per row; sheets are named when there are several. An empty cell of a table stays as an empty place. */
export function sheetsText(sheets: Sheet[]): string {
  const out: string[] = [];
  const days = sheets.some((s) => [...s.rows.values()].some(countsDays));
  const boxed = !days && sheets.some(isBoxed);
  for (const sheet of sheets) {
    if (!sheet.rows.size) continue;
    if (sheets.length > 1) out.push(`# ${sheet.name}`);
    const rows = [...sheet.rows].sort((x, y) => x[0] - y[0]);
    // The cell a note belongs to is named before cells are put together.
    const notes = rows.map(([row, line]) => (sheet.notes?.get(row) ?? []).map(([column, text]) => {
      const to = line.find(([c]) => c === column)?.[1];
      return `[note${to ? ` to "${to.slice(0, 60)}"` : ''}: ${text.replace(/\s+/g, ' ').trim()}]`;
    }));
    const lines = rows.map(([, line]) => unboxed(line.sort((x, y) => x[0] - y[0]), boxed));
    withEmptyCells(lines);
    lines.forEach((line, i) => out.push(line.map(([, text]) => text).join(CELL).replace(/ +/g, ' ').trim(), ...notes[i]));
  }
  return out.join('\n');
}

export type Shape = 'date' | 'time' | 'datetime' | 'percent' | number | undefined;

/** How a number format shows a number: what matters for reading, not the exact look. */
export function shapeOf(id: number, format?: string): Shape {
  if (format === undefined) {
    if (id === 9 || id === 10) return 'percent';
    if (id === 22) return 'datetime';
    if ((id >= 14 && id <= 17) || (id >= 27 && id <= 31) || id === 36 || (id >= 50 && id <= 58)) return 'date';
    if ((id >= 18 && id <= 21) || (id >= 32 && id <= 35) || (id >= 45 && id <= 47)) return 'time';
    return undefined;
  }
  // Elapsed time stands in brackets, as colours and locales do.
  const bare = format
    .replace(/"[^"]*"|\\.|_.|\*./g, '')
    .replace(/\[(h+|m+|s+)\]/gi, '$1')
    .replace(/\[[^\]]*\]/g, '')
    .split(';')[0];
  if (/^0{2,}$/.test(bare)) return bare.length;
  if (bare.includes('%')) return 'percent';
  if (/[#0?]/.test(bare.replace(/s\.0+/gi, '')) || /general|основной/i.test(bare)) return undefined;
  const time = /[hs]/i.test(bare);
  const date = /[dy]/i.test(bare) || (!time && /m/i.test(bare));
  return date ? (time ? 'datetime' : 'date') : time ? 'time' : undefined;
}

export function shown(value: number, shape: Shape, from1904 = false): string {
  if (typeof shape === 'number') return Number.isInteger(value) && value >= 0 ? String(value).padStart(shape, '0') : String(value);
  if (shape === 'percent') return `${Number((value * 100).toPrecision(12))}%`;
  if (shape && value >= 0 && value < 2_950_000) {
    // Excel counts a 29 February 1900 that never was.
    const days = from1904 ? value + 1462 : value < 60 ? value + 1 : value;
    const iso = new Date(Math.round((days - 25569) * 86400) * 1000).toISOString();
    const time = iso.slice(11, 16);
    if (shape === 'time') return value < 1 ? time : `${Math.floor(value * 24 + 1e-6)}:${time.slice(3)}`;
    if (value >= 1) return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}${shape === 'datetime' ? ` ${time}` : ''}`;
  }
  return String(Number(value.toPrecision(Number.isInteger(value) ? 15 : 14)));
}
