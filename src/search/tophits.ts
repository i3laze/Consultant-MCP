import type { Hit } from './search.js';

/** Which hits of a bank are worth keeping: a common word finds a million documents, an answer shows a few. */
export interface Keep {
  /** The best by score (0: none, only the total is wanted). */
  best: number;
  /** As many of the newest as well, for a search sorted by date. */
  newest: number;
  /** Newest hits wanted on their own, apart from the list (see TopHits.recent). */
  recent?: number;
}

/** Best first: score, then date, then id. */
export const byScore = (a: Hit, b: Hit): number => b.score - a.score || b.date - a.date || b.id - a.id;
const byDate = (a: Hit, b: Hit): number => b.date - a.date || b.score - a.score || b.id - a.id;

/** The first `limit` hits in one order. Trimmed when it holds twice as many, so adding is cheap. */
class Leading {
  private hits: Hit[] = [];
  private last: Hit | undefined;

  constructor(
    private readonly limit: number,
    private readonly order: (a: Hit, b: Hit) => number,
  ) {}

  add(hit: Hit): void {
    if (this.limit <= 0 || (this.last && this.order(this.last, hit) <= 0)) return;
    this.hits.push(hit);
    if (this.hits.length >= this.limit * 2 + 16) this.trim();
  }

  private trim(): void {
    this.hits.sort(this.order);
    if (this.hits.length <= this.limit) return;
    this.hits.length = this.limit;
    this.last = this.hits[this.limit - 1];
  }

  list(): Hit[] {
    this.trim();
    return this.hits;
  }
}

/** Counts every hit and keeps those `keep` asks for (all when it is omitted). */
export class TopHits {
  total = 0;
  /** Packed date of the newest hit. */
  newestDate = 0;
  private readonly all: Hit[] | undefined;
  private readonly best: Leading;
  private readonly newest: Leading;
  private readonly latest: Leading;

  constructor(keep?: Keep) {
    this.all = keep ? undefined : [];
    this.best = new Leading(keep?.best ?? 0, byScore);
    this.newest = new Leading(keep?.newest ?? 0, byDate);
    this.latest = new Leading(keep?.recent ?? 0, byDate);
  }

  add(hit: Hit): void {
    this.total++;
    if (hit.date > this.newestDate) this.newestDate = hit.date;
    this.latest.add(hit);
    if (this.all) this.all.push(hit);
    else {
      this.best.add(hit);
      this.newest.add(hit);
    }
  }

  /** The `recent` newest hits, newest first. */
  recent(): Hit[] {
    return this.latest.list();
  }

  /** The kept hits, best first. */
  list(): Hit[] {
    return (this.all ?? [...new Set([...this.best.list(), ...this.newest.list()])]).sort(byScore);
  }
}
