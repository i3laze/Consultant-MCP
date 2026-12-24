import type { Bank } from '../base/bank.js';
import { indexOf } from './bankindex.js';
import { IdSet, type IdFilter } from './idset.js';
import { requisiteFilter, type RequisiteQuery } from './requisites.js';
import { searchBank, type FormCount, type Hit, type Mode, type SearchRequest } from './search.js';
import { TopHits, type Keep } from './tophits.js';

/** One search as every bank gets it: plain data, so that it can be sent to another thread. */
export interface BankJob {
  /** Word groups of every alternative query; empty for a search by title or requisites only. */
  alternatives: string[][][];
  /** Quoted runs of every alternative (see phraseSpans). */
  altPhrases: [number, number][][];
  /** Alternative titles: word groups and quoted runs of each; empty for a search without title words. */
  titles: { groups: string[][]; phrases: [number, number][] }[];
  titleMode: 'words' | 'phrase';
  mode: Mode;
  distance: number;
  allEditions: boolean;
  inForceOnly: boolean;
  /** The request named its banks: a draft is then as welcome as an act. */
  banksNamed?: boolean;
  /** Look for the rule itself: see SearchRequest. */
  norms?: boolean;
  /** Leave out rulings by which the Supreme Court refused to take a case up. */
  reviewedOnly?: boolean;
  morphology: boolean;
  conditions: RequisiteQuery;
  keep: Keep;
  /** Fields whose codes are counted over all documents found. */
  tally?: readonly number[];
}

/** What one bank gives for a job. */
export interface BankOutcome {
  /** Documents with each code of the fields of `tally`, and with any of them. */
  tally?: { counts: [number, number][]; any: number };
  total: number;
  /** The kept hits, best first. */
  hits: Hit[];
  /** The newest ones, when `keep` asks for them. */
  recent: Hit[];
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

/** The bank of the supreme courts, and how the titles of its refusals read: "В передаче дела в Судебную коллегию ... отказано". */
const SUPREME = 'ARB';
const REFUSALS = [['В', 'ПЕРЕДАЧЕ', 'ДЕЛА'], ['В', 'ПЕРЕДАЧЕ', 'ЖАЛОБЫ'], ['В', 'ПЕРЕДАЧЕ', 'КАССАЦИОННОЙ']];

function refusals(bank: Bank): IdSet {
  const out = new IdSet();
  for (const words of REFUSALS) {
    const groups = [...words, 'ОТКАЗАНО'].map((w) => [w]);
    const found = searchBank(bank, { groups, mode: 'document', distance: 0, scope: 'title', phrases: [[0, words.length - 1]], allEditions: true, morphology: false, keep: { best: 0, newest: 0 }, collectIds: true });
    for (const id of found.ids!) out.add(id);
  }
  return out;
}

export function runJob(bank: Bank, job: BankJob): BankOutcome {
  const exclude = job.reviewedOnly && bank.name === SUPREME ? refusals(bank) : undefined;
  const common = { allEditions: job.allEditions, inForceOnly: job.inForceOnly, banksNamed: job.banksNamed, norms: job.norms, morphology: job.morphology, exclude };
  const out: BankOutcome = { total: 0, hits: [], recent: [], groups: [], closest: [], withAllWords: 0, titleTotal: 0, titleForms: [], newestDate: 0 };
  let filter: IdFilter | undefined = requisiteFilter(bank, job.conditions);

  if (job.titles.length) {
    const requests = job.titles.map(
      (t): SearchRequest => ({
        ...common,
        groups: t.groups,
        mode: job.titleMode === 'phrase' ? 'phrase' : 'document',
        distance: 0,
        scope: 'title',
        phrases: t.phrases,
        filter,
      }),
    );
    const formsOf = (groups: FormCount[][][]): string[] => groups.flat(2).filter((f) => f.documents).map((f) => f.form);
    if (!job.alternatives.length && job.tally) return tallied(bank, requests, job.tally, out);
    if (!job.alternatives.length) {
      const { total, hits, recent, groups, newestDate } = searchAny(bank, requests, job.keep);
      return { ...out, total, hits, recent, groups, newestDate, titleTotal: total, titleForms: formsOf(groups) };
    }
    const found = requests.map((r) => searchBank(bank, { ...r, keep: { best: 0, newest: 0 }, collectIds: true }));
    let ids = found[0].ids!;
    if (found.length > 1) {
      ids = IdSet.of(ids);
      for (const f of found.slice(1)) for (const id of f.ids!) ids.add(id);
    }
    out.titleTotal = ids.size;
    out.titleForms = formsOf(found.map((f) => f.groups));
    filter = ids;
  }

  const textRequest = (alt: number): SearchRequest => ({
    ...common,
    groups: job.alternatives[alt] ?? [],
    mode: job.mode,
    distance: job.distance,
    phrases: job.altPhrases[alt],
    filter,
  });
  if (job.tally) return tallied(bank, (job.alternatives.length ? job.alternatives : [[]]).map((_, alt) => textRequest(alt)), job.tally, out);
  return { ...out, ...searchAny(bank, (job.alternatives.length ? job.alternatives : [[]]).map((_, alt) => textRequest(alt)), job.keep) };
}

/** Only the numbers: all documents found, and the codes they carry. */
function tallied(bank: Bank, requests: SearchRequest[], fields: readonly number[], out: BankOutcome): BankOutcome {
  const ids = new IdSet();
  for (const r of requests) for (const id of searchBank(bank, { ...r, keep: { best: 0, newest: 0 }, collectIds: true }).ids!) ids.add(id);
  return { ...out, total: ids.size, tally: ids.size ? indexOf(bank).tally(fields, ids) : { counts: [], any: 0 } };
}

type Found = Pick<BankOutcome, 'total' | 'hits' | 'recent' | 'groups' | 'closest' | 'withAllWords' | 'newestDate'>;

/** Documents that any of the requests finds. */
function searchAny(bank: Bank, requests: SearchRequest[], keep: Keep): Found {
  if (requests.length === 1) {
    const r = searchBank(bank, { ...requests[0], keep });
    return {
      total: r.total,
      hits: r.hits,
      recent: r.recent,
      groups: [r.groups],
      closest: (r.closest ?? []).map((h) => ({ ...h, alt: 0 })),
      withAllWords: r.withAllWords,
      newestDate: r.newestDate,
    };
  }

  // A document found by several alternatives counts once, with its best score.
  const out: Pick<Found, 'groups' | 'closest' | 'withAllWords'> = { groups: [], closest: [], withAllWords: 0 };
  const best = new Map<number, Hit>();
  for (let alt = 0; alt < requests.length; alt++) {
    const r = searchBank(bank, requests[alt]);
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
  const top = new TopHits(keep);
  for (const h of best.values()) top.add(h);
  return { ...out, total: top.total, hits: top.list(), recent: top.recent(), newestDate: top.newestDate };
}
