import { fork, type ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Bank } from '../base/bank.js';
import { runJob, type BankJob } from './job.js';
import { threadCount, type Answer } from './pool.js';
import { warmBank } from './search.js';

export interface HostRequest {
  id: number;
  baseDir: string;
  banks: string[];
  job?: BankJob;
}

/** Either the answers, or (while tables are being built) the name of a bank whose tables are ready. */
export interface HostReply {
  id: number;
  answers?: Answer[];
  ready?: string;
}

/**
 * The search process is ended after this long without a search. Starting it again and loading the tables adds
 * about a second to the next search, while the tables and what searches leave behind take hundreds of megabytes.
 */
const IDLE_MS = 3 * 60_000;

interface Pending {
  request: HostRequest;
  resolve: (answers: Answer[]) => void;
  onReady?: (bank: string) => void;
  retried?: boolean;
}

/**
 * Runs searches in a process of their own (host.ts), several banks at a time. A process, not only threads: Node
 * keeps most of the memory of ended threads, the end of a process gives all of it back, and a search that runs
 * out of memory does not take the server down.
 */
export class SearchClient {
  private child: ChildProcess | undefined;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private idle: NodeJS.Timeout | undefined;
  /** Set when a process cannot be started here: the server then searches itself. */
  private alone = threadCount() === 0;

  constructor(private readonly idleMs = IDLE_MS) {}

  /** The process that searches, when there is one. */
  get pid(): number | undefined {
    return this.child?.pid;
  }

  /** One answer per bank, in the order given. */
  search(banks: Bank[], job: BankJob): Promise<Answer[]> {
    return this.run(banks, job);
  }

  /** Builds the tables of these banks in the cache folder where they are missing; true when all were built. */
  async prepare(banks: Bank[], onReady?: (bank: string) => void): Promise<boolean> {
    return (await this.run(banks, undefined, onReady)).every((a) => !a.error);
  }

  close(): void {
    clearTimeout(this.idle);
    const child = this.child;
    this.child = undefined;
    child?.kill();
  }

  private async run(banks: Bank[], job?: BankJob, onReady?: (bank: string) => void): Promise<Answer[]> {
    const byBase = new Map<string, number[]>();
    banks.forEach((b, k) => {
      const dir = path.dirname(path.dirname(b.file('NX1')));
      byBase.set(dir, [...(byBase.get(dir) ?? []), k]);
    });
    const out: Answer[] = [];
    await Promise.all(
      [...byBase].map(async ([baseDir, at]) => {
        const some = at.map((k) => banks[k]);
        let answers: Answer[] | undefined;
        if (!this.alone) answers = await this.ask({ id: this.nextId++, baseDir, banks: some.map((b) => b.name), job }, onReady);
        answers ??= await here(some, job, onReady);
        at.forEach((k, n) => (out[k] = answers[n]));
      }),
    );
    return out;
  }

  /** Undefined when no process can be started. */
  private async ask(request: HostRequest, onReady?: (bank: string) => void): Promise<Answer[] | undefined> {
    clearTimeout(this.idle);
    const answers = await new Promise<Answer[]>((resolve) => this.send({ request, resolve, onReady }));
    if (!this.pending.size) {
      clearTimeout(this.idle);
      this.idle = setTimeout(() => this.close(), this.idleMs);
      this.idle.unref();
    }
    return answers.length ? answers : undefined;
  }

  private send(p: Pending): void {
    const child = (this.child ??= this.start());
    this.pending.set(p.request.id, p);
    // The process keeps the server alive only while a search is running.
    child.ref();
    child.channel?.ref();
    child.send(p.request, () => {
      // a process that is gone is dealt with when it ends
    });
  }

  private start(): ChildProcess {
    const child = fork(fileURLToPath(new URL('./host.js', import.meta.url)), [], {
      execArgv: [],
      serialization: 'advanced',
      // Nothing may reach the server's stdout: it carries the protocol.
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      windowsHide: true,
    });
    const ended = (): void => {
      if (this.child !== child) return;
      this.child = undefined;
      const left = [...this.pending.values()];
      this.pending.clear();
      for (const p of left) {
        if (this.alone) p.resolve([]);
        else if (p.retried) p.resolve(p.request.banks.map(() => ({ error: 'the search process ended unexpectedly' })));
        else this.send({ ...p, retried: true });
      }
    };
    child.on('message', (r: HostReply) => {
      const p = this.pending.get(r.id);
      if (!r.answers) {
        if (r.ready) p?.onReady?.(r.ready);
        return;
      }
      this.pending.delete(r.id);
      if (!this.pending.size) {
        child.unref();
        child.channel?.unref();
      }
      p?.resolve(r.answers);
    });
    child.on('error', (e) => {
      if (child.pid !== undefined) return;
      process.stderr.write(`consultant-mcp: no search process (${e.message}), searching in the server itself\n`);
      this.alone = true;
      ended();
    });
    child.on('exit', ended);
    return child;
  }
}

/** The same work in this process, one bank after another. */
async function here(banks: Bank[], job?: BankJob, onReady?: (bank: string) => void): Promise<Answer[]> {
  const out: Answer[] = [];
  for (const b of banks) {
    // Other calls go in between.
    await new Promise((r) => setImmediate(r));
    try {
      out.push(job ? { outcome: runJob(b, job) } : (warmBank(b), {}));
      if (!job) onReady?.(b.name);
    } catch (e) {
      out.push({ error: (e as Error).message });
    }
  }
  return out;
}
