import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Bank } from '../base/bank.js';
import { bankNumberOf, CommonDictionary } from '../index/common.js';
import { encodeKey } from '../index/keys.js';
import { alternateStems, stems } from './morph.js';

export interface PruneQuery {
  /** Document number, a strict condition. */
  number?: string;
  /** Word groups of every alternative query (words written alone take their other forms when `morphology`). */
  text: string[][][];
  title: string[][];
  morphology: boolean;
}

const dictionaries = new Map<string, CommonDictionary>();
/** Longer than any word key: a prefix followed by these bytes is above every word that starts with the prefix. */
const TOP = Buffer.alloc(64, 0xff);

/**
 * Banks the merged dictionary shows cannot give a result, so the search need not open them: those without the
 * document number, or without any word of the query (a bank holding only some words can still give partial
 * matches and form counts, so it stays). A bank whose index is newer than the dictionary (updated or added since
 * the dictionary was built) always stays, as does every bank when the dictionary is missing or cannot be read.
 */
export function banksToSkip(banks: Bank[], q: PruneQuery): Set<Bank> {
  const skip = new Set<Bank>();
  // CONSULTANT_MCP_NO_COMMON=1 searches every bank (to compare, or if a dictionary ever misleads).
  if (process.env.CONSULTANT_MCP_NO_COMMON === '1') return skip;
  if (!q.number && !q.text.length && !q.title.length) return skip;
  const byBase = new Map<string, Bank[]>();
  for (const b of banks) {
    const baseDir = path.dirname(path.dirname(b.file('NX1')));
    byBase.set(baseDir, [...(byBase.get(baseDir) ?? []), b]);
  }
  for (const [baseDir, list] of byBase) {
    try {
      let dict = dictionaries.get(baseDir);
      if (!dict) dictionaries.set(baseDir, (dict = new CommonDictionary(baseDir)));
      if (!dict.exists()) continue;
      const allowed = allowedBanks(dict, q);
      if (!allowed) continue;
      const written = dict.writtenAt();
      const out = list.filter((b) => {
        if (newestIndex(b) > written) return false;
        const number = bankNumberOf(b.file('NX1'));
        return number !== null && !allowed.has(number);
      });
      // One bank is always searched: it reports words missing from the index, which a search of none could not.
      if (out.length === list.length) out.shift();
      for (const b of out) skip.add(b);
    } catch {
      // the dictionary could not be read: every bank of this database is searched
    }
  }
  return skip;
}

function allowedBanks(dict: CommonDictionary, q: PruneQuery): Set<number> | undefined {
  let allowed: Set<number> | undefined;
  const narrow = (s: Set<number>): void => {
    allowed = allowed ? new Set([...allowed].filter((n) => s.has(n))) : s;
  };
  // A bank without the number or the title words gives no results, but with text words it still adds to the
  // counts of their forms: the strict conditions skip banks only when the query has no text words.
  const strict = !q.text.length;
  if (q.number && strict) {
    const s = dict.banksWithNumber(q.number);
    if (!s) return undefined;
    narrow(s);
  }
  const wordSets = strict ? ([[q.title, true]] as const) : ([[q.text.flat(), false]] as const);
  for (const [groups, title] of wordSets) {
    if (!groups.length) continue;
    const s = new Set<number>();
    for (const group of groups) {
      for (const range of wordRanges(group, q.morphology)) {
        if (!range) return undefined;
        const found = dict.banksWithWords(range[0], range[1], title);
        if (!found) return undefined;
        for (const n of found) s.add(n);
      }
    }
    narrow(s);
  }
  return allowed;
}

/** Key ranges covering every form the search itself would look up for a group (see searchBank). */
function wordRanges(group: string[], morphology: boolean): ([Buffer, Buffer] | undefined)[] {
  const out: ([Buffer, Buffer] | undefined)[] = [];
  const prefix = (s: string): [Buffer, Buffer] | undefined => {
    const key = encodeKey(s);
    return key ? [key, Buffer.concat([key, TOP])] : undefined;
  };
  for (const raw of group) {
    const word = raw.toUpperCase().replace(/Ё/g, 'Е');
    if (word.endsWith('*')) {
      out.push(prefix(word.slice(0, -1)));
      continue;
    }
    const key = encodeKey(word);
    out.push(key ? [key, key] : undefined);
    const wordStems = morphology && group.length === 1 ? stems(word) : [];
    if (!wordStems.length) continue;
    out.push(prefix(wordStems[wordStems.length - 1]));
    for (const alt of alternateStems(word, wordStems)) out.push(prefix(alt.stem));
  }
  return out;
}

function newestIndex(b: Bank): number {
  let newest = 0;
  for (const ext of ['NX1', 'NX2', 'RX2', 'RX3']) {
    try {
      newest = Math.max(newest, fs.statSync(b.file(ext)).mtimeMs);
    } catch {
      // a file the bank does not have
    }
  }
  return newest;
}
