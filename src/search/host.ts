import { Base } from '../base/base.js';
import type { HostReply, HostRequest } from './client.js';
import { SearchPool, threadCount } from './pool.js';

/** The search process: started by the server when a search comes, ended by it after a while without one. */
const pool = new SearchPool(threadCount());
const bases = new Map<string, Base>();

process.on('message', (r: HostRequest) => {
  let base = bases.get(r.baseDir);
  if (!base) bases.set(r.baseDir, (base = new Base(r.baseDir)));
  const found = r.banks.map((name) => base.bank(name));
  void pool.run(r.baseDir, found.filter((b) => b !== undefined), r.job, r.job ? undefined : (bank) => process.send!({ id: r.id, ready: bank } satisfies HostReply)).then((answers) => {
    let k = 0;
    const reply: HostReply = { id: r.id, answers: found.map((b) => (b ? answers[k++] : { error: 'the bank is not installed' })) };
    process.send!(reply);
  });
});
// The server is gone.
process.on('disconnect', () => process.exit(0));
