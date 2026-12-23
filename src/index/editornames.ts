/**
 * Everyday names the editors give to a few hundred documents: "время тишины", "ставка рефинансирования", "код вычета"
 * (NX1 field 81). The names of one document run on without a sign between them, so a request is looked for as a row of
 * neighbouring words.
 */
import type { Bank } from '../base/bank.js';
import { DataFile } from '../format/file.js';
import { decodeKey, isWordKey } from './keys.js';
import { entries, layout, positions } from './pages.js';
import { wordMatcher } from './rubricator.js';
import { readSections } from './sections.js';

const F_NAMES = 81;
const PAGE_HEAD = 26;
/** Banks where the editors give such names to more than chance documents. */
export const NAMED_BANKS = new Set(['LAW', 'PKP', 'PPN', 'PBUN', 'KOR', 'PDR', 'PKG']);
/** Prepositions are left out of most names, and of the requests then too. */
const SMALL = /^(?:О|ОБ|ОБО|В|ВО|НА|ПО|ПРИ|ДЛЯ|С|СО|К|ЗА|ИЗ|ОТ|ДО|И|РФ|ГОД|ГОДА|ГОДУ|Г|20[0-3]\d)$/;

interface Named {
  words: string[];
  ids: number[];
}

const known = new Map<string, { stamp: string; names: Named[] }>();

function namesOf(bank: Bank): Named[] {
  const file = new DataFile(bank.file('NX1'));
  try {
    const stamp = file.stamp();
    const kept = known.get(bank.file('NX1'));
    if (kept?.stamp === stamp) return kept.names;
    const words = new Map<number, [number, string][]>();
    const section = readSections(file).find((s) => s.field === F_NAMES);
    for (let at = section?.start ?? 0; section && at < section.end; ) {
      const length = file.readUpTo(at, PAGE_HEAD).readUInt32LE(2);
      const page = file.read(at, length);
      at += length;
      const lay = layout(page);
      if (!lay) continue;
      for (const e of entries(page, lay)) {
        if (!isWordKey(e.key)) continue;
        const word = decodeKey(e.key);
        if (word === 'NUL' || word.startsWith('\\')) continue;
        const places = positions(page, lay, e);
        e.ids.forEach((id, i) => {
          const own = words.get(id) ?? [];
          words.set(id, own);
          for (const p of places[i] ?? []) own.push([p, word]);
        });
      }
    }
    const byName = new Map<string, Named>();
    for (const [id, own] of words) {
      const row = own.sort((a, b) => a[0] - b[0]).map(([, w]) => w).filter((w) => !SMALL.test(w));
      const name = byName.get(row.join(' '));
      if (name) name.ids.push(id);
      else byName.set(row.join(' '), { words: row, ids: [id] });
    }
    const names = [...byName.values()].filter((n) => n.words.length);
    known.set(bank.file('NX1'), { stamp, names });
    return names;
  } finally {
    file.close();
  }
}

/** Documents one of whose names is the whole of the request. */
export function namedByEditors(bank: Bank, text: string): number[] {
  const asked = (text.toUpperCase().replace(/Ё/g, 'Е').match(/[\p{L}\d]+/gu) ?? []).filter((w) => !SMALL.test(w));
  if (!asked.length || asked.length > 8 || !asked.some((w) => /\p{L}{3}/u.test(w))) return [];
  const fits = asked.map((w) => (/^\p{L}{4,}$/u.test(w) ? wordMatcher(w) : (x: string) => x === w));
  const out: number[] = [];
  for (const { words, ids } of namesOf(bank)) {
    // A single word is a name only when it is all there is, or is said twice: "КБК КБК 2014".
    const found =
      asked.length === 1
        ? fits[0](words[0]) && (words.length === 1 || words[1] === words[0])
        : words.some((_, i) => i + asked.length <= words.length && fits.every((f, k) => f(words[i + k])));
    if (found) out.push(...ids);
  }
  return out;
}
