/** Rows of a spreadsheet as text, and how its number formats show numbers. Common to XLS and XLSX. */

export const CELL = ' | ';

export interface Sheet {
  name: string;
  /** Cells by row, each with its column. */
  rows: Map<number, [column: number, text: string][]>;
}

const LETTER = /^[А-ЯЁA-Z]$/i;
/** Boxes of a word: fewer may be the marks of a table. */
const BOXES = 4;

/** Runs of cells with one character each, the columns of which go at an even step. */
function runs(line: [number, string][]): { from: number; to: number; step: number }[] {
  const out: { from: number; to: number; step: number }[] = [];
  for (let from = 0; from < line.length; ) {
    let to = from;
    while (to < line.length && line[to][1].length === 1) to++;
    if (to - from >= 2) {
      let step = Infinity;
      for (let i = from + 1; i < to; i++) step = Math.min(step, line[i][0] - line[i - 1][0]);
      out.push({ from, to, step });
    }
    from = Math.max(to, from + 1);
  }
  return out;
}

/** Whether the sheet is a form with a box for every character: a word stands in its boxes. Rows of single figures in a table are no such sign. */
function isBoxed(sheet: Sheet): boolean {
  for (const line of sheet.rows.values()) {
    for (const { from, to } of runs(line)) {
      const letters = line.slice(from, to).filter(([, t]) => LETTER.test(t)).map(([, t]) => t);
      if (letters.length >= BOXES && new Set(letters).size >= 3) return true;
    }
  }
  return false;
}

/** The characters of neighbouring boxes put together: an empty box is a space, a wider gap begins another field. */
function unboxed(line: [number, string][]): [number, string][] {
  const out: [number, string][] = [];
  let next = 0;
  for (const { from, to, step } of runs(line)) {
    out.push(...line.slice(next, from));
    for (let i = from; i < to; i++) {
      const gap = i === from ? Infinity : line[i][0] - line[i - 1][0];
      if (gap > step * 2) out.push([...line[i]]);
      else out[out.length - 1][1] += (gap > step * 1.5 ? ' ' : '') + line[i][1];
    }
    next = to;
  }
  out.push(...line.slice(next));
  return out;
}

/** One line per row; sheets are named when there are several. */
export function sheetsText(sheets: Sheet[]): string {
  const out: string[] = [];
  const boxed = sheets.some(isBoxed);
  for (const sheet of sheets) {
    if (!sheet.rows.size) continue;
    if (sheets.length > 1) out.push(`# ${sheet.name}`);
    for (const [, line] of [...sheet.rows].sort((x, y) => x[0] - y[0])) {
      line.sort((x, y) => x[0] - y[0]);
      out.push((boxed ? unboxed(line) : line).map(([, text]) => text).join(CELL));
    }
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
  return String(Number(value.toPrecision(15)));
}
