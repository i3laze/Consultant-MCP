import * as fs from 'node:fs';
import * as os from 'node:os';
import { Worker } from 'node:worker_threads';
import type { Bank } from '../base/bank.js';
import type { BankJob, BankOutcome } from './job.js';

/** Work for one bank; without a job the thread only loads (or builds) the bank's tables. */
export interface Task {
  id: number;
  baseDir: string;
  bank: string;
  job?: BankJob;
}

export interface Reply {
  id: number;
  outcome?: BankOutcome;
  error?: string;
}

/** What a bank gave: its outcome, or why it could not be searched. */
export type Answer = Pick<Reply, 'outcome' | 'error'>;

/** More threads than this gain little: the largest bank alone takes a sixth of the work. */
const MAX_THREADS = 4;
/** Default of V8 is several times more per thread; the searches are as fast with this and take a third less memory. */
const YOUNG_GENERATION_MB = 24;

/** CONSULTANT_MCP_THREADS sets the number of search threads; 0 searches in the server itself, one bank after another. */
export function threadCount(): number {
  const set = process.env.CONSULTANT_MCP_THREADS;
  if (set !== undefined && /^\d+$/.test(set)) return Math.min(16, Number(set));
  return Math.max(1, Math.min(MAX_THREADS, os.availableParallelism() - 1));
}

interface Pending {
  task: Task;
  resolve: (a: Answer) => void;
  /** The thread ended under this task once already. */
  retried?: boolean;
}

/** One search thread, started when first needed. One that ends by itself (out of memory) starts again with its tasks. */
class Thread {
  /** Bytes of the indexes of the banks given to this thread. */
  load = 0;
  private worker: Worker | undefined;
  private readonly pending = new Map<number, Pending>();
  /** Tables to build, one at a time while there is nothing to search: a search never waits for all of them. */
  private readonly waiting: Pending[] = [];

  run(p: Pending): void {
    if (p.task.job) return this.post(p);
    this.waiting.push(p);
    this.next();
  }

  private next(): void {
    if (this.pending.size) return;
    const p = this.waiting.shift();
    if (p) this.post(p);
  }

  private post(p: Pending): void {
    this.worker ??= this.start();
    this.pending.set(p.task.id, p);
    this.worker.postMessage(p.task);
  }

  stop(): void {
    const worker = this.worker;
    this.worker = undefined;
    void worker?.terminate();
  }

  private start(): Worker {
    const worker = new Worker(new URL('./worker.js', import.meta.url), {
      argv: [],
      execArgv: [],
      resourceLimits: { maxYoungGenerationSizeMb: YOUNG_GENERATION_MB },
    });
    let reason = 'the search thread ended';
    worker.on('message', (r: Reply) => {
      const p = this.pending.get(r.id);
      this.pending.delete(r.id);
      p?.resolve({ outcome: r.outcome, error: r.error });
      this.next();
    });
    worker.on('error', (e) => {
      reason = e.message;
    });
    worker.on('exit', () => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      const left = [...this.pending.values()];
      this.pending.clear();
      // Tasks are answered in order, so the first one left is the one the thread ended on.
      left.forEach((p, k) => {
        if (k === 0 && p.retried) p.resolve({ error: reason });
        else this.post(k === 0 ? { ...p, retried: true } : p);
      });
      this.next();
    });
    return worker;
  }
}

/**
 * Searches banks in several threads. A bank always goes to the same thread, so its tables are in memory once;
 * the banks are shared out by the size of their indexes.
 */
export class SearchPool {
  private readonly threads: Thread[];
  private readonly owner = new Map<string, Thread>();
  private nextId = 1;

  constructor(count: number) {
    this.threads = Array.from({ length: Math.max(1, count) }, () => new Thread());
  }

  /**
   * One answer per bank, in the order given. Without a job the banks' tables are loaded or built: the legislation
   * first, then the small banks, so that most banks can be searched soon; `onReady` is told of each.
   */
  run(baseDir: string, banks: Bank[], job?: BankJob, onReady?: (bank: string) => void): Promise<Answer[]> {
    const fresh = banks.filter((b) => !this.owner.has(keyOf(b))).map((bank) => ({ bank, size: indexSize(bank) }));
    for (const { bank, size } of fresh.sort((a, b) => b.size - a.size)) {
      const thread = this.threads.reduce((least, t) => (t.load < least.load ? t : least));
      thread.load += size;
      this.owner.set(keyOf(bank), thread);
    }
    const out: Answer[] = [];
    const order = banks.map((bank, at) => ({ bank, at, size: job ? 0 : bank.name === 'LAW' ? -1 : indexSize(bank) }));
    if (!job) order.sort((a, b) => a.size - b.size);
    return Promise.all(
      order.map(async ({ bank, at }) => {
        out[at] = await new Promise<Answer>((resolve) =>
          this.owner.get(keyOf(bank))!.run({ task: { id: this.nextId++, baseDir, bank: bank.name, job }, resolve }),
        );
        if (!out[at].error) onReady?.(bank.name);
      }),
    ).then(() => out);
  }

  close(): void {
    for (const t of this.threads) t.stop();
  }
}

function keyOf(bank: Bank): string {
  return bank.file('NX1').toLowerCase();
}

function indexSize(bank: Bank): number {
  let size = 0;
  for (const ext of ['NX1', 'NX2', 'RX2']) {
    try {
      size += fs.statSync(bank.file(ext)).size;
    } catch {
      // the bank has no such file
    }
  }
  return size;
}
