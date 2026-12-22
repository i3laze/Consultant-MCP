import { parentPort } from 'node:worker_threads';
import { Base } from '../base/base.js';
import { runJob } from './job.js';
import { warmBank } from './search.js';
import type { Reply, Task } from './pool.js';

/** A search thread: it keeps the tables of the banks the pool gives it, and answers one task at a time. */
const bases = new Map<string, Base>();

parentPort!.on('message', (task: Task) => {
  let reply: Reply;
  try {
    let base = bases.get(task.baseDir);
    if (!base) bases.set(task.baseDir, (base = new Base(task.baseDir)));
    const bank = base.bank(task.bank);
    if (!bank) throw new Error(`bank ${task.bank} is not installed`);
    reply = { id: task.id, outcome: task.job ? runJob(bank, task.job) : (warmBank(bank), undefined) };
  } catch (e) {
    reply = { id: task.id, error: (e as Error).message };
  }
  parentPort!.postMessage(reply);
});
