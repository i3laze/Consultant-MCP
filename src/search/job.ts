import type { Bank } from '../base/bank.js';
import type { IdFilter } from './idset.js';
import { requisiteFilter, type RequisiteQuery } from './requisites.js';
import { searchBank, type FormCount, type Hit, type Mode, type SearchRequest } from './search.js';
import { TopHits, type Keep } from './tophits.js';

/** One search as every bank gets it: plain data, so that it can be sent to another thread. */
export interface BankJob {
  /** Word groups of every alternative query; empty for a search by title or requisites only. */
  alternatives: string[][][];
  /** Quoted runs of every alternative (see phraseSpans). */
  altPhrases: [number, number][][];
  titleGroups: string[][];
  titlePhrases: [number, number][];
  titleMode: 'words' | 'phrase';
  mode: Mode;
  distance: number;
  allEditions: boolean;
  inForceOnly: boolean;
  morphology: boolean;
  conditions: RequisiteQuery;
  keep: Keep;
}

/** What one bank gives for a job. */
export interface BankOutcome {
  total: number;
  /** The kept hits, best first. */
  hits: Hit[];
  /** Forms looked up, per alternative and word group. */
  groups: FormCount[][][];
  /** Documents holding every word but not in the asked order, when nothing was found. */
  closest: Hit[];
  withAllWords: number;
  /** Documents matching the title words alone. */
  titleTotal: number;
  titleForms: string[];
  /** Packed date of the newest document found. */
  newestDate: number;
}

export function runJob(bank: Bank, job: BankJob): BankOutcome {
  const common = { allEditions: job.allEditions, inForceOnly: job.inForceOnly, morphology: job.morphology };
  const out: BankOutcome = { total: 0, hits: [], groups: [], closest: [], withAllWords: 0, titleTotal: 0, titleForms: [], newestDate: 0 };
  let filter: IdFilter | undefined = requisiteFilter(bank, job.conditions);

  if (job.titleGroups.length) {
    const alone = !job.alternatives.length;
    const title = searchBank(bank, {
      ...common,
      groups: job.titleGroups,
      mode: job.titleMode === 'phrase' ? 'phrase' : 'document',
      distance: 0,
      scope: 'title',
      phrases: job.titlePhrases,
      filter,
      keep: alone ? job.keep : { best: 0, newest: 0 },
      collectIds: !alone,
    });
    out.titleTotal = title.total;
    out.titleForms = title.groups.flat().filter((f) => f.documents).map((f) => f.form);
    if (alone) return { ...out, total: title.total, hits: title.hits, groups: [title.groups], newestDate: title.newestDate };
    filter = title.ids;
  }

  const textRequest = (alt: number): SearchRequest => ({
    ...common,
    groups: job.alternatives[alt] ?? [],
    mode: job.mode,
    distance: job.distance,
    phrases: job.altPhrases[alt],
    filter,
  });
  if (job.alternatives.length <= 1) {
    const r = searchBank(bank, { ...textRequest(0), keep: job.keep });
    return {
      ...out,
      total: r.total,
      hits: r.hits,
      groups: [r.groups],
      closest: (r.closest ?? []).map((h) => ({ ...h, alt: 0 })),
      withAllWords: r.withAllWords,
      newestDate: r.newestDate,
    };
  }

  // A document found by several alternatives counts once, with its best score.
  const best = new Map<number, Hit>();
  for (let alt = 0; alt < job.alternatives.length; alt++) {
    const r = searchBank(bank, textRequest(alt));
    out.groups.push(r.groups);
    // Several alternatives may hold the same documents: the largest is a lower bound of their union.
    out.withAllWords = Math.max(out.withAllWords, r.withAllWords);
    for (const h of r.closest ?? []) out.closest.push({ ...h, alt });
    for (const h of r.hits) {
      const known = best.get(h.id);
      if (known && h.score <= known.score) continue;
      h.alt = alt;
      best.set(h.id, h);
    }
  }
  const top = new TopHits(job.keep);
  for (const h of best.values()) top.add(h);
  return { ...out, total: top.total, hits: top.list(), newestDate: top.newestDate };
}
