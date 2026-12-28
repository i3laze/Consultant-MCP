// Asks the questions of questions.jsonl and tells whether the governing act was found and where: does a change of the
// search make the answers better or worse? Takes 10 to 20 s a question.
//   node scripts/check-questions.mjs [--root D:\Consultant] [--set good|poor|mixed] [--every 5] [--part 1/2] [--ids good-3,poor-7]
//                                    [--save] [--dist dist]
// Compares with questions-baseline.json, the results of the last release; --save writes the results of this run there
// (only the questions asked are replaced). good and poor = the same question with a well and a badly worded legal_query;
// act = a pattern of the title of the governing act, article = its article.
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const option = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? otherwise : process.argv[at + 1];
};
const here = import.meta.dirname;
const BASELINE = path.join(here, 'questions-baseline.json');
const [part, of] = option('part', '1/1').split('/').map(Number);
const every = Number(option('every', 1));
const ids = option('ids')?.split(',');
const questions = fs
  .readFileSync(path.join(here, 'questions.jsonl'), 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .filter((q) => (ids ? ids.includes(q.id) : !option('set') || q.id.startsWith(`${option('set')}-`)))
  .filter((_, k) => ids || k % every === 0)
  .filter((_, k) => k % of === part - 1);

const client = new Client({ name: 'check-questions', version: '1' });
const root = option('root', process.env.CONSULTANT_BASE ?? 'D:\\Consultant');
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [path.join(here, '..', option('dist', 'dist'), 'server.js')],
    stderr: 'ignore',
    env: { ...process.env, CONSULTANT_BASE: root, CONSULTANT_MCP_NO_WARM: '1', CONSULTANT_MCP_UPDATE_CHECK: '0', CONSULTANT_MCP_LINK_PORT: String(47900 + part) },
  }),
);

/** Where the act stands in a list: 1 = first, 0 = not there. */
const placeIn = (list, act) => (list ?? []).findIndex((r) => act.test(r.title ?? r.link ?? '')) + 1;
/** The better of two places. */
const better = (x, y) => (x && y ? Math.min(x, y) : x || y);

const before = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
const found = {};
for (const q of questions) {
  const { content, isError } = await client
    .callTool({ name: 'search', arguments: { query: q.query, legal_query: q.legal_query } }, undefined, { timeout: 180_000 })
    .catch((e) => ({ isError: true, content: [{ text: e.message }] }));
  if (isError) {
    console.log(`ERROR  ${q.id}: ${content[0].text.slice(0, 160)}`);
    continue;
  }
  const answer = JSON.parse(content[0].text);
  const legal = answer.by_legal_query ?? {};
  const act = new RegExp(q.act, 'i');
  const cited = answer.acts_cited?.acts ?? [];
  const article = q.article && new RegExp(`(?:Статья |\\[)(?:${q.article.replace(/\./g, '\\.')})(?![\\d-])(?!\\.\\d)`);
  // The article shown in the governing act, and where see_also_article leads from it.
  const own = (legal.results ?? []).slice(0, 3).find((x) => act.test(x.title ?? x.link ?? ''));
  const shown = !!article && !!own && article.test(`${own.article ?? ''} ${own.snippet ?? ''}`);
  const hint = article && own?.see_also_article ? (article.test(own.see_also_article.text) ? 'right' : shown ? 'WRONG' : 'other') : undefined;
  const r = {
    // The place among the acts found by legal_query, or 1 when the act was recognised by its name.
    act: legal.named_act && placeIn([legal.named_act], act) ? 1 : placeIn(legal.results, act),
    beside: better(placeIn(legal.with_fewer_words?.results, act), placeIn(legal.standards?.results, act)),
    cited: placeIn(cited, act),
    ...(article ? { article: cited.some((a) => placeIn([a], act) && (a.places ?? []).some((p) => article.test(p))) } : {}),
    ...(article && own ? { shown } : {}),
    ...(hint ? { hint } : {}),
    warned: !!(legal.acts_note || answer.law_hint),
  };
  found[q.id] = r;
  const seen = (x) => (x.act > 0 && x.act <= 3) || x.beside > 0 || x.cited > 0;
  const old = before[q.id];
  const change = !old ? '' : seen(r) && !seen(old) ? ' BETTER' : !seen(r) && seen(old) ? ' WORSE' : '';
  if (hint === 'WRONG') console.log(`HINT   ${q.id}: the right article is shown, see_also_article leads to ${own.see_also_article.text.slice(0, 80)}`);
  if (!seen(r) || change) console.log(`${(seen(r) ? 'found' : r.warned ? 'missed' : 'SILENT').padEnd(6)} ${q.id}:${change} act ${r.act}, beside ${r.beside}, cited ${r.cited} | ${q.legal_query.slice(0, 70)}`);
}
await client.close();

const summary = (results) => {
  const list = Object.values(results);
  const count = (f) => String(list.filter(f).length).padStart(4);
  const top = (r) => r.act > 0 && r.act <= 3;
  return `first ${count((r) => r.act === 1)}, in the first three ${count(top)}, with the lists beside ${count((r) => top(r) || r.beside)}, with acts_cited ${count((r) => top(r) || r.beside || r.cited)}, first in acts_cited ${count((r) => r.cited === 1)}, article in acts_cited ${count((r) => r.article)}, article shown ${count((r) => r.shown)}, see_also_article right ${count((r) => r.hint === 'right')} wrong ${count((r) => r.hint === 'WRONG')} other ${count((r) => r.hint === 'other')}, missed without a warning ${count((r) => !top(r) && !r.beside && !r.cited && !r.warned)} of ${list.length}`;
};
for (const set of new Set(Object.keys(found).map((id) => id.split('-')[0]))) {
  const own = Object.fromEntries(Object.entries(found).filter(([id]) => id.startsWith(`${set}-`)));
  const old = Object.fromEntries(Object.keys(own).filter((id) => before[id]).map((id) => [id, before[id]]));
  console.log(`\n${set}\n  now    ${summary(own)}`);
  if (Object.keys(old).length) console.log(`  before ${summary(old)}`);
}
if (process.argv.includes('--save')) {
  // Read again: another part may have been saved meanwhile.
  const all = { ...(fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {}), ...found };
  const order = fs.readFileSync(path.join(here, 'questions.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line).id);
  fs.writeFileSync(BASELINE, `{\n${order.filter((id) => all[id]).map((id) => `"${id}": ${JSON.stringify(all[id])}`).join(',\n')}\n}\n`);
}
