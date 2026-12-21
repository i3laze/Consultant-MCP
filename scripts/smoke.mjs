// End-to-end check: starts the built server over stdio and calls every tool.
//   node scripts/smoke.mjs [maxCharsShown]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const show = Number(process.argv[2] ?? 500);
// Reports written by this test go to a temporary folder, not to the real feedback folder.
const feedbackTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'consultant-mcp-smoke-'));
// The databases are named explicitly (the server never searches for them); the settings of this
// installation are not read: a settings file in the temporary folder stands in for them.
const bases = process.env.CONSULTANT_BASE || 'D:\\Consultant_Bel;D:\\Consultant';
const env = {
  ...process.env,
  CONSULTANT_BASE: bases,
  CONSULTANT_MCP_CONFIG: path.join(feedbackTmp, 'settings.json'),
  CONSULTANT_MCP_FEEDBACK: feedbackTmp,
  CONSULTANT_MCP_LINK_PORT: '47816',
};

// Without any database configured the server asks for the folder instead of guessing one.
{
  const bare = new Client({ name: 'smoke-bare', version: '0' });
  await bare.connect(new StdioClientTransport({ command: process.execPath, args: ['dist/server.js'], env: { ...env, CONSULTANT_BASE: '' } }));
  const r = await bare.callTool({ name: 'law_databases', arguments: {} });
  const text = r.content?.[0]?.text ?? '';
  const ok = /Ask the user/.test(text) && /add_folder/.test(text);
  console.log(`${ok ? 'ok  ' : 'FAIL'} no database configured -> asks the user`);
  if (!ok) process.exitCode = 1;
  await bare.close();
}

const transport = new StdioClientTransport({ command: process.execPath, args: ['dist/server.js'], env });
const client = new Client({ name: 'smoke', version: '0' });
await client.connect(transport);

const tools = await client.listTools();
console.log('tools:', tools.tools.map((t) => t.name).join(', '));

// The checks below were written for the tools before 0.12; each old call maps onto a law_* tool.
const EXPECTED_TOOLS = ['law_card', 'law_databases', 'law_editions', 'law_feedback', 'law_links', 'law_read', 'law_search', 'law_vocabulary'];
{
  const names = tools.tools.map((t) => t.name).sort();
  const ok = JSON.stringify(names) === JSON.stringify(EXPECTED_TOOLS);
  console.log(`${ok ? 'ok  ' : 'FAIL'} tools are the eight law_* tools`);
  if (!ok) process.exitCode = 1;
}
function translate(name, args) {
  switch (name) {
    case 'search': return ['law_search', args];
    case 'list_banks': return ['law_databases', {}];
    case 'set_base_path': return ['law_databases', { add_folder: args.path }];
    case 'get_card': return ['law_card', args];
    case 'get_links': return ['law_links', args];
    case 'get_editions': return ['law_editions', args];
    case 'read_document': return ['law_read', { what: 'text', ...args }];
    case 'read_article': return ['law_read', { what: 'article', ...args }];
    case 'get_outline': return ['law_read', { what: 'outline', ...args }];
    case 'find_in_document': return ['law_read', { what: 'find', ...args }];
    case 'read_fragments': return ['law_read', { what: 'fragments', ...args }];
    case 'expand_word': { const { prefix, ...rest } = args; return ['law_vocabulary', { field: 'word', text: prefix, ...rest }]; }
    case 'list_values': { const { contains, ...rest } = args; return ['law_vocabulary', { text: contains ?? '', ...rest }]; }
    case 'feedback': return ['law_feedback', { action: 'report', ...args }];
    case 'whats_new': return ['law_feedback', { action: 'whats_new', ...args }];
    default: return [name, args];
  }
}

let failures = 0;
async function call(oldName, oldArgs, expect) {
  const t0 = performance.now();
  const [name, args] = translate(oldName, oldArgs);
  const r = await client.callTool({ name, arguments: args });
  const text = r.content.map((c) => c.text).join('\n');
  const ok = expect ? expect(text, r) : !r.isError;
  if (!ok) failures++;
  console.log(`\n== ${ok ? 'ok  ' : 'FAIL'} ${name} ${JSON.stringify(args)} ${r.isError ? '[error result] ' : ''}(${Math.round(performance.now() - t0)} ms, ${text.length} chars)`);
  console.log(text.slice(0, show));
  return text;
}
const isError = (_t, r) => r.isError === true;

await call('list_banks', {}, (t) => t.includes('BELAW'));
await call('get_card', { bank: 'BELAW', id: 242278 }, (t) => t.includes('359-З'));
await call('read_document', { bank: 'belaw', id: 242278, max_chars: 800 }, (t) => t.includes('КОДЕКС ГРАЖДАНСКОГО СУДОПРОИЗВОДСТВА'));
await call('find_in_document', { bank: 'BELAW', id: 242278, contains: ['возмещени', 'убытк'], limit: 3 }, (t) => t.includes('"found": 3'));
await call('expand_word', { prefix: 'возмещ', bank: 'BEARB', limit: 8 }, (t) => t.includes('"ВОЗМЕЩЕНИЕ": 1351'));
// Counts confirmed against the native program's result lists (October 2026 snapshot).
await call('search', { morphology: false, query: 'возмещение убытков', banks: ['BELAW'], limit: 2 }, (t) => t.includes('"total": 1136'));
await call('search', { morphology: false, query: 'таксометров', banks: ['BELAW'], limit: 1 }, (t) => t.includes('"total": 105'));
// Whole Belarus base, exact forms: confirmed on the native search card on 2026-12-21.
await call('search', { database: 'Беларусь', morphology: false, query: 'возмещение убытков', mode: 'phrase', limit: 1 }, (t) => t.includes('"total": 1935'));
await call('search', { database: 'Беларусь', morphology: false, query: 'возмещение убытков', mode: 'near', distance: 20, limit: 1 }, (t) => t.includes('"total": 2953'));
// Every search names the date its database is current as of.
await call('search', { database: 'Беларусь', title: 'о массовых мероприятиях', limit: 1 }, (t) => /"current_as_of": "\d{4}-\d\d-\d\d"/.test(t));
// Title search: the act itself above the laws amending it (feedback d984).
await call('search', { database: 'Беларусь', title: 'о массовых мероприятиях', kind: 'закон', limit: 1 }, (t) => t.includes('"id": 209304'));
// Title search without kind: the code itself first, not articles or rulings about it.
await call('search', { database: 'Беларусь', title: 'гражданский кодекс', limit: 1 }, (t) => t.includes('"id": 233435'));
// Nothing after a date: the words without the requisites, with the newest date (feedback 17f4).
await call('search', { database: 'Беларусь', title: 'изменени* кодекс* административн*', date_from: '2026-07-01', all_editions: true, limit: 1 }, (t) => t.includes('"total": 0') && t.includes('"without_filters"') && /"newest_date": "2026-\d\d-\d\d"/.test(t));
// Title and text words together: still the act itself first, not a commentary on it.
await call('search', { database: 'Беларусь', title: 'кодекс административных правонарушениях', query: 'пикетирование', limit: 1 }, (t) => t.includes('"id": 242304'));
await call('search', { database: 'Беларусь', title: 'о массовых мероприятиях', limit: 1 }, (t) => t.includes('"id": 209304'));
// Alternative phrases in parentheses, and a note when | joins different words (feedback d5b5).
await call('search', { database: 'Беларусь', title: 'о массовых мероприятиях', query: 'пикетирование (одним гражданином)|(группой граждан)', mode: 'paragraph', limit: 1 }, (t) => t.includes('"id": 209304') && t.includes('"alternatives"'));
await call('search', { database: 'Беларусь', title: 'о массовых мероприятиях', query: 'пикетирование одним гражданином|одним лицом', mode: 'paragraph', limit: 1 }, (t) => t.includes('"query_note"'));
await call('search', { database: 'Беларусь', title: 'базовой величины', title_mode: 'phrase', kind: 'постановление', sort: 'date', limit: 5 }, (t) => !t.includes('арендной'));
// Nothing in the named bank: the other banks of the database are counted.
await call('search', { query: 'одиночн* пикет*', mode: 'near', distance: 3, banks: ['BELAW'], limit: 1 }, (t) => t.includes('"other_banks"'));
// Quoted words stand together; the snippet shows the phrase (UK 342-2). A phrase that misses says how many hold the words.
await call('search', { title: 'уголовный кодекс', query: '"организации или проведения массовых мероприятий"', banks: ['BELAW'], limit: 1 }, (t) => t.includes('"id": 226101') && t.includes('Статья 342-2'));
await call('search', { title: 'уголовный кодекс', query: 'нарушение порядка организации проведения массовых мероприятий', mode: 'phrase', banks: ['BELAW'], limit: 1 }, (t) => t.includes('"total": 0') && /"documents_with_all_words": [1-9]/.test(t) && t.includes('"closest"') && t.includes('"title_matches"'));
// A repealed act is marked; a current one carries the date its edition took effect.
await call('search', { title: 'кодекс административных правонарушениях', query: '"порядка организации или проведения массовых мероприятий"', banks: ['BELAW'], limit: 2 }, (t) => /"id": 186906,[^}]*"not_in_force": true/.test(t) && /"id": 242304,[^}]*"edition_from": "20\d\d-/.test(t));
await call('read_article', { bank: 'BELAW', id: 242304, number: '24.23' }, (t) => t.includes('"link":"[Кодекс Республики Беларусь об административных правонарушениях, Статья 24.23]('));
// Paragraph mode: every bank and the whole base match the native card exactly.
await call('search', { database: 'Беларусь', morphology: false, query: 'возмещение убытков', mode: 'paragraph', limit: 1 }, (t) => t.includes('"total": 3058'));
await call('search', { morphology: false, query: 'возмещение убытков', banks: ['BEARB'], mode: 'paragraph', limit: 1 }, (t) => t.includes('"total": 241'));
// Native count 690, whole base 3058 (base of 2026-11-27, checked 2026-12-21). BELAW 194599 needs the paragraph starts continued in "/n1".. keys.
await call('search', { morphology: false, query: 'возмещение убытков', banks: ['BELAW'], mode: 'paragraph', limit: 1 }, (t) => t.includes('"total": 690'));
await call('search', { morphology: false, query: 'возмещение убытков', banks: ['BEKOR'], mode: 'paragraph', limit: 1 }, (t) => t.includes('"total": 217'));
await call('search', { morphology: false, query: 'возмещение убытков', banks: ['BECMB'], mode: 'paragraph', limit: 1 }, (t) => t.includes('"total": 865'));
await call('search', { morphology: false, query: 'возмещение убытков', banks: ['BEARB'], mode: 'phrase', limit: 1 }, (t) => /"total": 1\d\d,/.test(t));
await call('search', { database: 'Беларусь', query: 'возмещени* убытк*', mode: 'phrase', limit: 3, sort: 'date' });
await call('search', { database: 'Беларусь', query: 'неттакогослова' }, (t) => t.includes('"total": 0'));
await call('search', { database: 'Беларусь', query: 'а-б' }, isError);
await call('search', { query: 'убытк*', database: 'Consultant', limit: 1 }, (t) => !t.includes('BELAW') && t.includes('Consultant'));
await call('search', { query: 'убытк*', database: 'nosuch' }, isError);
await call('search', { number: '359-З', banks: ['BELAW'], limit: 1 }, (t) => t.includes('242278'));
await call('search', { title: 'кодекс гражданск* судопроизводств*', banks: ['BELAW'] }, (t) => t.includes('242278'));
await call('search', { query: 'возмещение убытков', mode: 'phrase', kind: 'закон', date_from: '2020-01-01', banks: ['BELAW'], limit: 1 }, (t) => /"total": [1-9]/.test(t));
await call('list_values', { field: 'kind', bank: 'BELAW', limit: 3 }, (t) => t.includes('Постановление'));
await call('search', {}, isError);
await call('search', { query: 'убытков', database: 'Bel', limit: 1 }, (t) => t.includes('Consultant_Bel') && !t.includes('"ACN"'));
// A country picks the database; without one the federal database is searched.
await call('search', { query: 'штраф', database: 'РБ', limit: 1 }, (t) => t.includes('"BELAW"') && !t.includes('"ACN"'));
await call('search', { query: 'штраф', limit: 1 }, (t) => t.includes('"ACN"') && !t.includes('"BELAW"'));
// Federal court practice: cards with 2-byte field ids have a title.
await call('get_card', { bank: 'ACN', id: 168298 }, (t) => t.includes('Арбитражного суда Центрального округа') && t.includes('"Выводы суда"') && t.includes('(Истец)')
  && t.includes('"date": "2026-06-10"') && /"kind": \[\s*"Постановление"/.test(t) && /"authority": \[\s*"Арбитражный суд Центрального округа"/.test(t)
  && t.includes('"Попов А.А."') && t.includes('"court": "Арбитражный суд Республики Крым"'));
// Belarus articles share the court-practice layout; federal acts name the authority in another field.
await call('get_card', { bank: 'BEARB', id: 305 }, (t) => t.includes('"date": "1996-03-21"') && t.includes('ВХС Республики Беларусь'));
await call('get_card', { bank: 'EXP', id: 896276 }, (t) => /"authority": \[\s*"Росстат"/.test(t));
await call('get_card', { bank: 'BELAW', id: 209304 }, (t) => !t.includes('case_summary'));
await call('read_document', { bank: 'BELAW', id: 999999999 }, isError);
await call('get_card', { bank: 'NOPE', id: 1 }, isError);
await call('get_card', { bank: 'LAW', id: 1 }, isError);
// Links that open a document in the installed program (need the program registered in Windows).
await call('get_card', { bank: 'BELAW', id: 242278 }, (t) => t.includes('](http://127.0.0.1:47816/BELAW/242278)'));
await call('find_in_document', { bank: 'BELAW', id: 242278, contains: ['Статья 101. Копии'], limit: 1 }, (t) => t.includes('http://127.0.0.1:47816/BELAW/242278/101500'));
await call('search', { query: 'таксометров', banks: ['BELAW'], limit: 2 }, (t) => /"link": "\[.+\]\(http:\/\/127\.0\.0\.1:47816\/BELAW\/\d+\/\d+\)/.test(t));
// The link endpoint: HEAD answers without starting the program.
for (const [url, want] of [['/BELAW/242278/101500', 200], ['/NOPE/1', 404], ['/BELAW/../x', 404]]) {
  const status = (await fetch('http://127.0.0.1:47816' + url, { method: 'HEAD' })).status;
  if (status !== want) failures++;
  console.log(`\n== ${status === want ? 'ok  ' : 'FAIL'} link endpoint HEAD ${url} -> ${status}`);
}
await call('list_banks', {}, (t) => !t.includes('problem') && !t.includes('listed_but_not_installed'));

// Links between documents and editions.
await call('get_editions', { bank: 'BELAW', id: 230124 }, (t) => t.includes('"in_force_id": 242278') && t.includes('"valid_to": "2026-07-24"'));
await call('get_editions', { bank: 'BELAW', id: 242278, on_date: '2026-03-01' }, (t) => t.includes('"in_force_id": 230124') && t.includes('"in_force_on_date": true') && !t.includes('"in_force":'));
await call('get_links', { bank: 'BELAW', id: 242278, direction: 'incoming', limit: 2 }, (t) => t.includes('most_cited_paragraphs') && t.includes('"BEARB"') && t.includes('](http://127.0.0.1:47816/'));
await call('get_links', { bank: 'BELAW', id: 242278, direction: 'outgoing', limit: 3 }, (t) => t.includes('"amended by"') && t.includes('to_paragraphs'));
await call('get_links', { bank: 'BEMLAW', id: 148767, direction: 'outgoing' }, (t) => t.includes('/BELAW/236241/101801'));

// Structure and reading for synthesis.
await call('get_outline', { bank: 'BELAW', id: 242278, depth: 'chapter', limit: 5 }, (t) => t.includes('15     ГЛАВА 1. ОСНОВНЫЕ ПОЛОЖЕНИЯ') && t.includes('"headings":75'));
await call('get_outline', { bank: 'BELAW', id: 233435 }, (t) => t.includes('"headings":1367'));
await call('read_article', { bank: 'BELAW', id: 242278, number: '101' }, (t) => t.includes('[980] Процессуальный документ подается в суд с копиями') && !t.includes('Статья 102'));
await call('read_article', { bank: 'BELAW', id: 242278, number: '9999' }, isError);
await call('read_fragments', { items: [{ bank: 'BELAW', id: 242278, paragraph: 978, before: 0, after: 1 }, { bank: 'BELAW', id: 1, paragraph: 99999 }] }, (t) => t.includes('[980] Процессуальный') && t.includes('"error"'));
await call('get_card', { bank: 'BELAW', id: 28674 }, (t) => t.includes('"dates"') && t.includes('1994-02-09') && !t.includes('1910-08-01'));

await call('search', { morphology: false, query: 'защите прав потребителей', mode: 'phrase', banks: ['BELAW'], in_force: true, fragments: 3, limit: 1 }, (t) => /"total": [1-6]\d\d,/.test(t) && t.includes('more_fragments'));
await call('search', { query: 'возмещение убытков', mode: 'paragraph', banks: ['BELAW'], limit: 1 }, (t) => /"total": 1[3-9]\d\d,/.test(t) && t.includes('ВОЗМЕЩЕНИЯ') && t.includes('УБЫТКАМИ'));

// Feedback loop.
await call('whats_new', {}, (t) => t.includes('"server_version"') && /"version": "\d+\.\d+\.\d+"/.test(t));
await call('whats_new', { since_version: '0.1.0' }, (t) => t.includes('"0.2.0"') && t.includes('feedback'));
await call('whats_new', { since_version: '99.0.0' }, (t) => t.includes('Nothing changed'));
await call('feedback', {}, (t) => t.includes('tools_that_already_exist') && t.includes('whats_new') && t.includes('## Problem'));
await call('feedback', { content: 'no topic' }, isError);
const saved = await call('feedback', { topic: 'Проверка обратной связи', content: '# Consultant-MCP feedback - smoke\n\n**Verdict:** works.' }, (t) => t.includes('"written": true'));
const savedName = /"filename": "([^"]+)"/.exec(saved)?.[1] ?? '';
await call('feedback', { content: 'One more thing.', append_to: savedName }, (t) => t.includes('"appended": true'));
await call('feedback', { content: 'x', append_to: '..\\..\\evil.md' }, isError);
{
  const text = savedName ? fs.readFileSync(path.join(feedbackTmp, savedName), 'utf8') : '';
  const ok = text.includes('> Generated by `feedback` of consultant-mcp') && text.includes('One more thing.') && fs.readdirSync(feedbackTmp).length === 1;
  if (!ok) failures++;
  console.log(`\n== ${ok ? 'ok  ' : 'FAIL'} saved report has the provenance line and the appended part (${savedName})`);
}
await client.close();
fs.rmSync(feedbackTmp, { recursive: true, force: true });

console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
