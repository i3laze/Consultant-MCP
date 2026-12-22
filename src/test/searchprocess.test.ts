import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import type { Bank } from '../base/bank.js';
import { SearchClient } from '../search/client.js';
import { runJob, type BankJob } from '../search/job.js';
import { parseQuery, phraseSpans, type Hit } from '../search/search.js';
import { byScore, TopHits } from '../search/tophits.js';

const ROOTS = [process.env.CONSULTANT_TEST_BASE ?? 'D:\\Consultant_Bel', process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant'];
const root = ROOTS.find((r) => Base.resolveBaseDir(r));
/** A few small banks: enough for every thread to get one. */
const banks: Bank[] = root
  ? new Base(root)
      .installedBanks()
      .filter((b) => !b.problem() && b.hasFile('NX1') && b.hasFile('NX2'))
      .sort((a, b) => a.documentCount() - b.documentCount())
      .slice(0, 6)
  : [];

function jobFor(query: string, extra: Partial<BankJob> = {}): BankJob {
  return {
    alternatives: [parseQuery(query)],
    altPhrases: [phraseSpans(query)],
    titles: [],
    titleMode: 'words',
    mode: 'document',
    distance: 20,
    allEditions: false,
    inForceOnly: false,
    morphology: true,
    conditions: {},
    keep: { best: 10, newest: 0 },
    ...extra,
  };
}

test('the kept hits are the first ones of the whole list, by score and by date', () => {
  const hits: Hit[] = [];
  let x = 7;
  const next = (n: number): number => (x = (x * 48271) % 2147483647) % n;
  for (let id = 1; id <= 5000; id++) hits.push({ bank: 'A', id, score: next(40) / 4, date: next(300) });
  const top = new TopHits({ best: 25, newest: 10 });
  for (const h of hits) top.add(h);
  const newest = [...hits].sort((a, b) => b.date - a.date || b.score - a.score || b.id - a.id).slice(0, 10);
  const wanted = new Set([...[...hits].sort(byScore).slice(0, 25), ...newest]);
  assert.deepEqual(top.list(), [...wanted].sort(byScore));
  assert.equal(top.total, 5000);
  assert.equal(top.newestDate, newest[0].date);

  const none = new TopHits({ best: 0, newest: 0 });
  for (const h of hits) none.add(h);
  assert.deepEqual([none.total, none.list().length], [5000, 0]);
  const all = new TopHits();
  for (const h of hits) all.add(h);
  assert.equal(all.list().length, 5000);
});

test('the search process answers as the search itself, and is started again when it ends', { skip: !banks.length }, async () => {
  const client = new SearchClient(200);
  try {
    const jobs = [
      jobFor('договор аренды'),
      jobFor('"договор аренды"', { mode: 'paragraph' }),
      jobFor('', { alternatives: ['срок договора', 'срок действия'].map(parseQuery), altPhrases: [[], []] }),
      jobFor('', { alternatives: [], altPhrases: [], titles: [{ groups: parseQuery('о порядке'), phrases: [] }] }),
      jobFor('договор', { titles: ['о порядке', 'об утверждении'].map((t) => ({ groups: parseQuery(t), phrases: [] })) }),
    ];
    for (const job of jobs) {
      const answers = await client.search(banks, job);
      assert.deepEqual(answers.map((a) => a.outcome), banks.map((b) => runJob(b, job)));
    }
    const wrong = await client.search(banks.slice(0, 1), jobFor('ф*'));
    assert.match(wrong[0].error ?? '', /at least 2/);

    // Ended while it searches: the search is asked again of a new process.
    const running = client.search(banks, jobs[0]);
    const pid = client.pid!;
    process.kill(pid);
    assert.equal((await running).filter((a) => a.outcome).length, banks.length);
    assert.notEqual(client.pid, pid);

    // Not used for a while: ended, and its memory given back.
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(client.pid, undefined);
  } finally {
    client.close();
  }
});

test('while tables are built every bank is reported once, and a search does not wait for all of them', { skip: !banks.length }, async () => {
  const client = new SearchClient(200);
  try {
    const ready: string[] = [];
    const built = client.prepare(banks, (b) => ready.push(b));
    const [answer] = await client.search(banks.slice(-1), jobFor('договор'));
    assert.ok(answer.outcome);
    assert.equal(await built, true);
    assert.deepEqual([...ready].sort(), banks.map((b) => b.name).sort());
  } finally {
    client.close();
  }
});
