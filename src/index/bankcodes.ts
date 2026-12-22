/**
 * Subjects a bank has besides the common classifier: the plain part of <BANK>.KUB, in the format of RUBRICATOR.CFG
 * (see rubricator.ts). What follows it in the file is a closed archive and is not touched.
 *
 * The codes stand in the cards and in NX1 as u16, by field:
 *   267, 268  kind of control and keywords of cases of the competition authority and other agencies
 *   29        accounts of the chart of accounts; in other banks subjects (health care, construction, international
 *             law) or the stage of a bill
 *   62        business operations        49  kinds of contracts        61  reference lists
 * A dictionary does not name its field, but the ranges of the codes do not meet within a bank.
 */
import * as fs from 'node:fs';
import type { Bank } from '../base/bank.js';
import { indexOf } from '../search/bankindex.js';
import { parseDictionaries, type Rubric } from './rubricator.js';

const SUBJECT_FIELDS = [267, 268, 29, 62, 49, 61] as const;
/** Second byte of a dictionary of subjects. */
const SUBJECTS = 2;
/** Codes in use looked at to tell the dictionary of a field. */
const SAMPLE = 5;

export interface BankSubjects {
  field: number;
  rubrics: Map<number, Rubric>;
  /** Has levels; a flat list holds hundreds of keywords. */
  tree: boolean;
}

const loaded = new WeakMap<Bank, { stamp: string; subjects: BankSubjects[] }>();

/** The dictionaries of subjects a bank uses; empty when it has none or its file cannot be read. */
export function bankSubjects(bank: Bank): BankSubjects[] {
  if (!bank.hasFile('KUB') || !bank.hasFile('NX1')) return [];
  let stamp = '';
  try {
    const file = bank.file('KUB');
    const st = fs.statSync(file);
    stamp = `${st.size}:${st.mtimeMs}`;
    const known = loaded.get(bank);
    if (known?.stamp === stamp) return known.subjects;
    const subjects: BankSubjects[] = [];
    const samples = SUBJECT_FIELDS.map((field) => ({ field, codes: indexOf(bank).someCodes(field, SAMPLE) })).filter((s) => s.codes.length);
    if (samples.length) {
      const dictionaries = parseDictionaries(fs.readFileSync(file)).filter((d) => d.type === SUBJECTS);
      for (const { field, codes } of samples) {
        const found = dictionaries.find((d) => codes.every((c) => d.rubrics.some((r) => r.code === c)));
        if (found) subjects.push({ field, rubrics: new Map(found.rubrics.map((r) => [r.code, r])), tree: found.rubrics.some((r) => r.level > 0) });
      }
    }
    loaded.set(bank, { stamp, subjects });
    return subjects;
  } catch (e) {
    process.stderr.write(`consultant-mcp: ${bank.name}.KUB: ${(e as Error).message}\n`);
    loaded.set(bank, { stamp, subjects: [] });
    return [];
  }
}
