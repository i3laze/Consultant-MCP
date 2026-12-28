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
const bases = process.env.CONSULTANT_BASE || 'D:\\Consultant';
const env = {
  ...process.env,
  CONSULTANT_BASE: bases,
  CONSULTANT_MCP_CONFIG: path.join(feedbackTmp, 'settings.json'),
  CONSULTANT_MCP_FEEDBACK: feedbackTmp,
  CONSULTANT_MCP_LINK_PORT: '47816',
  CONSULTANT_MCP_UPDATE_CHECK: '0',
};

// Without any database configured the server asks for the folder instead of guessing one.
{
  const bare = new Client({ name: 'smoke-bare', version: '0' });
  await bare.connect(new StdioClientTransport({ command: process.execPath, args: ['dist/server.js'], env: { ...env, CONSULTANT_BASE: '' } }));
  const r = await bare.callTool({ name: 'databases', arguments: {} });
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

// The checks below were written for the tools before 0.12; each old call maps onto one of the eight tools.
const EXPECTED_TOOLS = ['card', 'databases', 'editions', 'feedback', 'links', 'read', 'search', 'vocabulary'];
{
  const names = tools.tools.map((t) => t.name).sort();
  const ok = JSON.stringify(names) === JSON.stringify(EXPECTED_TOOLS);
  console.log(`${ok ? 'ok  ' : 'FAIL'} tools are the eight unprefixed tools`);
  if (!ok) process.exitCode = 1;
}
function translate(name, args) {
  switch (name) {
    case 'search': return ['search', args];
    case 'list_banks': return ['databases', {}];
    case 'set_base_path': return ['databases', { add_folder: args.path }];
    case 'get_card': return ['card', args];
    case 'get_links': return ['links', args];
    case 'get_editions': return ['editions', args];
    case 'read_document': return ['read', { what: 'text', ...args }];
    case 'read_article': return ['read', { what: 'article', ...args }];
    case 'get_outline': return ['read', { what: 'outline', ...args }];
    case 'find_in_document': return ['read', { what: 'find', ...args }];
    case 'read_fragments': return ['read', { what: 'fragments', ...args }];
    case 'expand_word': { const { prefix, ...rest } = args; return ['vocabulary', { field: 'word', text: prefix, ...rest }]; }
    case 'list_values': { const { contains, ...rest } = args; return ['vocabulary', { text: contains ?? '', ...rest }]; }
    case 'feedback': return ['feedback', { action: 'report', ...args }];
    case 'whats_new': return ['feedback', { action: 'whats_new', ...args }];
    default: return [name, args];
  }
}

let failures = 0;
async function call(oldName, oldArgs, expect) {
  const t0 = performance.now();
  const [name, args] = translate(oldName, oldArgs);
  const r = await client.callTool({ name, arguments: args });
  const text = r.content.map((c) => c.text).join('\n');
  let ok = !r.isError;
  try {
    if (expect) ok = expect(text, r);
  } catch (e) {
    // An answer without the field looked for is a failure of this check, not the end of the others.
    ok = false;
    console.log(e.message);
  }
  if (!ok) failures++;
  console.log(`\n== ${ok ? 'ok  ' : 'FAIL'} ${name} ${JSON.stringify(args)} ${r.isError ? '[error result] ' : ''}(${Math.round(performance.now() - t0)} ms, ${text.length} chars)`);
  console.log(text.slice(0, show));
  return text;
}
const isError = (_t, r) => r.isError === true;

// The base is updated every month and its counts grow, so the checks name lower bounds and fixed dates; ids of
// acts in force are taken from the answers.
const total = (t) => Number(/"total": (\d+)/.exec(t)?.[1] ?? -1);
const firstId = (t) => Number(/"id": (\d+)/.exec(t)?.[1] ?? -1);
const LABOUR_FIRST = 34683; // first edition of the Labour Code
const LABOUR_2026 = 527116; // the one in force from 2026-09-01

await call('list_banks', {}, (t) => t.includes('"bank_count"') && t.includes('"current_as_of"') && t.length < 1000 && !t.includes('problem') && !t.includes('listed_but_not_installed'));
await call('databases', { banks: 'names' }, (t) => t.includes('LAW Российское законодательство') && t.length < 9000);
await call('databases', { banks: 'counts' }, (t) => /"bank": "LAW",\s+"title": "Российское законодательство",\s+"documents": \d{6}/.test(t));

// Title search: the act itself in force, above the laws amending it and the commentaries.
const labour = firstId(await call('search', { title: 'трудовой кодекс', limit: 1 }, (t) => t.includes('N 197-ФЗ')));
await call('search', { title: 'о защите прав потребителей', limit: 1 }, (t) => t.includes('N 2300-1') && /"current_as_of": "\d{4}-\d\d-\d\d"/.test(t));
await call('search', { title: 'о защите прав потребителей', kind: 'закон', limit: 1 }, (t) => t.includes('N 2300-1'));
await call('search', { title: 'кодекс административных правонарушениях', query: 'пикетирование', limit: 1 }, (t) => t.includes('N 195-ФЗ'));
await call('search', { title: 'кодекс* гражданск* процессуальн*', banks: ['LAW'], limit: 1 }, (t) => t.includes('N 138-ФЗ'));
await call('search', { number: '197-ФЗ', banks: ['LAW'], limit: 1 }, (t) => total(t) > 0 && t.includes('197-ФЗ'));

// Modes: each narrower one finds fewer documents.
const found = {};
for (const mode of ['document', 'paragraph', 'near', 'phrase']) {
  found[mode] = total(await call('search', { morphology: false, query: 'возмещение убытков', banks: ['LAW'], mode, limit: 1 }, (t) => total(t) > 0));
}
{
  const ok = found.document > found.paragraph && found.paragraph > found.phrase && found.near >= found.phrase;
  if (!ok) failures++;
  console.log(`\n== ${ok ? 'ok  ' : 'FAIL'} narrower modes find fewer documents ${JSON.stringify(found)}`);
}
await call('search', { query: 'возмещение убытков', mode: 'paragraph', banks: ['LAW'], limit: 1 }, (t) => total(t) > found.paragraph && t.includes('ВОЗМЕЩЕНИЯ') && t.includes('УБЫТКИ') && t.includes('forms in all'));
// Alternative phrases in parentheses, and a note when | joins different words (feedback d5b5).
await call('search', { title: 'о собраниях митингах', query: 'пикетирование (одним участником)|(группой граждан)', mode: 'paragraph', limit: 1 }, (t) => total(t) > 0 && t.includes('"alternatives"'));
await call('search', { title: 'о собраниях митингах', query: 'пикетирование одним участником|одним лицом', mode: 'paragraph', limit: 1 }, (t) => t.includes('"query_note"'));
// Quoted words stand together; a phrase that misses says how many documents hold the words.
await call('search', { title: 'трудовой кодекс', query: '"срочный трудовой договор"', banks: ['LAW'], limit: 1 }, (t) => t.includes('"id": ' + labour));
await call('search', { title: 'трудовой кодекс', query: 'договор трудовой срочный прогул', mode: 'phrase', banks: ['LAW'], limit: 1 }, (t) => total(t) === 0 && /"documents_with_all_words": [1-9]/.test(t));
// Nothing after a date: the words without the requisites, with the newest date (feedback 17f4).
await call('search', { title: 'трудовой кодекс', date_from: '2036-01-01', limit: 1 }, (t) => total(t) === 0 && t.includes('"without_filters"') && /"newest_date": "20\d\d-\d\d-\d\d"/.test(t));
await call('search', { query: 'возмещение убытков', mode: 'phrase', kind: 'федеральный закон', date_from: '2020-01-01', banks: ['LAW'], limit: 1 }, (t) => total(t) > 0);
await call('search', { title: 'пленума высшего арбитражного суда отдельных вопросах практики договоре аренды', number: '73', limit: 3 }, (t) => t.includes('157919') && t.includes('"also_in"'));
await call('search', { title: 'требование претензия расторжении договора аренды', banks: ['формы'], limit: 20 }, (t) => t.includes('"files": 1'));
await call('search', { query: 'расторжен* аренд* марсианск*', banks: ['арбитражная кассация'], date_from: '2026-01-01', kind: 'постановление' }, (t) => total(t) === 0 && /"without_word": \{\s*"марсианск\*": [1-9]/.test(t));
await call('search', { query: 'ОСАГО восстановительн* ремонт убытки неустойка', banks: ['кассация общей юрисдикции'], date_from: '2026-01-01', limit: 3 }, (t) => /"higher_courts"[\s\S]*"recent"[\s\S]*34-П[\s\S]*"main"[\s\S]*N 31/.test(t));
await call('search', { morphology: false, query: 'защите прав потребителей', mode: 'phrase', banks: ['LAW'], in_force: true, fragments: 3, limit: 1 }, (t) => total(t) > 100);
await call('search', { query: 'неттакогослова' }, (t) => total(t) === 0);
// Alternative titles, a case number, a name with commas (feedback f386, f8a3, e34a).
await call('search', { title: '(письмо минтруда)|(письмо роструда)', query: 'командировк*', limit: 1 }, (t) => total(t) > 50);
await call('search', { query: '305-ЭС23-2969', banks: ['ARB'], limit: 1 }, (t) => total(t) > 0);
await call('search', { title: '"О контрактной системе в сфере закупок товаров, работ, услуг"', banks: ['LAW'], limit: 1 }, (t) => t.includes('N 44-ФЗ'));
// The edition of the day of the update may have ended: the answer names the one in force today.
{
  const t = await call('search', { title: 'кодекс административных правонарушениях', number: '195-ФЗ', banks: ['LAW'], limit: 1 }, (x) => x.includes('N 195-ФЗ'));
  const ended = /"edition_to": "(\d{4}-\d\d-\d\d)"/.exec(t);
  if (ended && !t.includes('"in_force_today"')) { failures++; console.log('\n== FAIL an ended edition without the one in force today'); }
  await call('get_editions', { bank: 'LAW', id: firstId(t) }, (x) => x.includes('"left_out"') && x.includes('"place": "current"') && x.length < 6000);
  await call('read_article', { bank: 'LAW', id: firstId(t), number: '7.30.1' }, (x) => x.includes('Статья 7.30.1'));
}
// A party of a case, by name.
await call('search', { party: 'Норильский никель', limit: 1 }, (t) => total(t) > 100);
// A judge as the cards write the name, with a court of first instance.
{
  const one = await call('search', { query: 'неустойка', banks: ['AMS'], limit: 1 }, (t) => total(t) > 0);
  const card = await call('get_card', { bank: 'AMS', id: firstId(one) }, () => true);
  const judge = /"judges": \[\s*"([^"]+)"/.exec(card)?.[1];
  if (judge) await call('search', { judge, banks: ['AMS'], limit: 1 }, (t) => total(t) > 0 && t.includes(judge));
  await call('search', { judge, banks: ['AMS'], overturned: true, limit: 1 }, (t) => /"total"/.test(t));
  await call('search', { first_court: 'Арбитражный суд города Москвы', banks: ['AMS'], limit: 1 }, (t) => total(t) > 100000);
  await call('search', { title: 'об автомобильных дорогах', limit: 1 }, (t) => t.includes('N 257-ФЗ'));
  await call('search', { first_court: 'Перовский районный', outcome: 'частично', limit: 1 }, (t) => total(t) > 0 && t.includes('"first_court"'));
}
// By category and outcome of a dispute, and by subject; each condition narrows.
{
  const all = total(await call('search', { dispute: 'поставка неустойка', banks: ['ACN'], limit: 1 }, (t) => t.includes('"rubrics"') && t.includes('"dispute"')));
  await call('search', { dispute: 'поставка неустойка', outcome: 'частично', banks: ['ACN'], limit: 1 }, (t) => total(t) > 0 && total(t) < all && t.includes('Исковые требования удовлетворены частично'));
}
await call('search', { dispute: 'поставка неустойка', outcome: 'отказано', limit: 1 }, (t) => total(t) > 1000);
await call('search', { topic: 'средний заработок', query: 'командировка', limit: 1 }, (t) => total(t) > 10);
await call('search', { topic: 'неттакойтемы' }, isError);
await call('search', { topic: 'антидемпинговые меры', banks: ['PAS'], limit: 1 }, (t) => total(t) > 100);
await call('list_values', { field: 'topic', contains: 'списание дебиторской задолженности' }, (t) => t.includes('"near"') && t.includes('29.3.4.'));
// A term in any form of its words: the acts that define it, each with its paragraph.
await call('vocabulary', { field: 'term', text: 'маломерные суда', limit: 6 }, (t) => t.includes('"term": "Маломерное судно"') && t.includes('не должна превышать двадцать метров'));
await call('vocabulary', { field: 'term', text: 'бенефициарный владелец' }, (t) => t.includes('N 115-ФЗ') && t.includes('N 54-ФЗ') && !t.includes('"definition": null'));
await call('vocabulary', { field: 'term', text: 'неттакоготермина' }, (t) => t.includes('"total": 0') && t.includes('search'));
// A short beginning stands for the most used words, not for the first of the alphabet.
await call('search', { query: '"близкие родственники" супруга внуки дет*', title: 'уголовно-процессуальный кодекс', banks: ['LAW'], mode: 'paragraph', limit: 3 }, (t) => total(t) >= 2);
// The exact name of an outcome is that one only; a decision a court declared unlawful says so.
await call('search', { outcome: 'Сведения включены в РНП', banks: ['PAS'], limit: 1 }, (t) => t.includes('"matched": 1') && !t.includes('Отказано во включении'));
await call('search', { number: '066/06/64-447/2021', query: 'жалоба*', banks: ['PAS'], limit: 5 }, (t) => !total(t) || t.includes('"status_reason"'));
// The act named in the reason, without the courts that upheld the decision; a commercial case, whose card names no other instances.
await call('get_card', { bank: 'MARB', id: 2926185 }, (t) => t.includes('/ARB/884670') && !t.includes('/KSOJ002/189295'));
await call('get_card', { bank: 'AZS', id: 210883 }, (t) => t.includes('/ARB/865731'));
// The old fee of a point is its own: that of contracts was one sum of 6 000 for everybody.
await call('get_editions', { bank: 'LAW', id: 538093, article: '333.21', since: '2024-09-08', until: '2024-09-08' }, (t) => /"paragraph": \d+,\s*"now": "для физических лиц - 15 000 рублей;"/.test(t));
await call('get_card', { bank: 'AZS', id: 216195 }, (t) => t.includes('/ARB/883636'));
await call('get_card', { bank: 'KSOJ002', id: 14153 }, (t) => t.includes('"overturned_by"') && t.includes('/ARB/658293'));
await call('get_card', { bank: 'PAS', id: 691801 }, (t) => t.includes('"status_reason"') && t.includes('А60-21969/2021'));
// An article of a large code in one call; the penalty of a new part is no change of another part; a chapter; a point.
await call('get_editions', { bank: 'LAW', id: 541292, article: '14.3', since: '2023-01-01' }, (t) => t.includes('"part": "4.1"') && !t.includes('"unfinished"'));
await call('get_editions', { bank: 'LAW', id: 538093, article: 'глава 26.2', since: '2027-01-01' }, (t) => t.includes('"article": "346.17"'));
await call('get_editions', { bank: 'LAW', id: 543322, article: '2.1.1', since: '2025-01-01' }, (t) => t.includes('"part": "2.1.1"'));
await call('find_in_document', { bank: 'LAW', id: 530174, contains: ['17.02.2026'] }, (t) => t.includes('"in_editors_notes"'));
await call('list_values', { field: 'topic', contains: 'план счетов 60' }, (t) => t.includes('Расчеты с поставщиками') && t.includes('KOR'));
await call('get_editions', { bank: 'LAW', id: 536617, article: '196', since: '2013-01-01' }, (t) => t.includes('N 167-ФЗ') && t.includes('"was"'));
await call('get_editions', { bank: 'LAW', id: 541179, since: '2026-09-01', until: '2026-10-01' }, (t) => t.includes('"added": "14.69, 14.70, 14.71, 23.99"'));
await call('get_editions', { bank: 'LAW', id: 541179, article: '999', since: '2026-09-01' }, isError);
// The exact rubric in quotes, a group of courts, brief cards of several cases.
await call('search', { dispute: '"поставка" неустойка', banks: ['арбитражная кассация'], limit: 1 }, (t) => total(t) > 1000 && !t.includes('электроэнерг') && !/"(RAPS|KSOJ|MARB)/.test(t));
await call('search', { query: 'неустойка', banks: ['нет такой группы'] }, isError);
await call('get_card', { items: [{ bank: 'ACN', id: 168298 }, { bank: 'ADV', id: 144129 }, { bank: 'ACN', id: 999999999 }] }, (t) => t.includes('"Выводы суда"') && !t.includes('"topics"') && t.includes('"error"') && (t.match(/"link"/g) ?? []).length === 2);
await call('get_card', { bank: 'ACN' }, isError);
await call('list_values', { field: 'dispute', contains: 'неустойка поставка', bank: 'ACN' }, (t) => /О взыскании неустойки \(пени, штрафа\) \[[1-9]/.test(t));
await call('list_values', { field: 'topic' }, (t) => t.includes('ГРАЖДАНСКОЕ ПРАВО'));
await call('get_card', { bank: 'LAW', id: 62474 }, (t) => t.includes('6.2.8.5. Средний заработок'));
// A court of a region is not one of a city without a region; the ruling that corrects a misprint overturned nothing.
await call('search', { first_court: 'Арбитражный суд Новосибирской области', banks: ['AMS'], limit: 1 }, (t) => total(t) === 0);
await call('get_card', { bank: 'AMS', id: 466759 }, (t) => t.includes('/ARB/783238') && !t.includes('/ARB/782975'));
await call('get_card', { bank: 'MARB', id: 2862352 }, (t) => t.includes('/KSOJ002/134017'));
// Acts by number and day, a chapter of another part of the code, a code of a region.
await call('search', { query: 'Постановление Пленума Верховного Суда РФ от 08.11.2022 N 31', banks: ['LAW'], limit: 1 }, (t) => t.includes('/LAW/431215'));
await call('search', { query: 'глава 70 ГК РФ', banks: ['LAW'], limit: 1 }, (t) => t.includes('"named_act"') && t.includes('/LAW/509417/'));
await call('search', { query: 'ст. 3.13 КоАП Москвы', banks: ['LAW'], limit: 1 }, (t) => !t.includes('"named_act"'));
await call('search', { query: 'aлименты', banks: ['QUEST'], limit: 1 }, (t) => total(t) > 100 && t.includes('"spelling_note"'));
// The fee the answer names has been another one since 2024; an act is no consultation.
await call('get_card', { bank: 'KGL', id: 45823 }, (t) => t.includes('"norms_changed_since"') && t.includes('Статья 333.21') && t.includes('changed from 2024-09-08 (act of 2024-08-08)'));
await call('search', { query: 'время тишины', banks: ['LAW'], limit: 1 }, (t) => t.includes('"known_as"') && t.includes('тишины и покоя'));
await call('search', { party: '7736050004', banks: ['MARB'], limit: 1 }, (t) => t.includes('"party_note"') && t.includes('check digit'));
await call('search', { query: 'закон о рекламе 2027', banks: ['LAW'], limit: 1 }, (t) => t.includes('"named_act"') && t.includes('38-ФЗ'));
await call('find_in_document', { bank: 'LAW', id: 538093, contains: ['200000 рублей'] }, (t) => t.includes('"found_as"'));
await call('get_card', { bank: 'LAW', id: 541289 }, (t) => !t.includes('"norms_changed_since"'));
await call('get_editions', { bank: 'LAW', id: 538093, article: '224', since: '2023-07-01', until: '2024-01-01' }, (t) => t.includes('N 389-ФЗ') && !t.includes('N 86-ФЗ'));
await call('get_links', { bank: 'LAW', id: 541289, direction: 'incoming', paragraph: 1958, from_banks: ['арбитражная кассация'], limit: 1 }, (t) => t.includes('"earlier_editions"'));
// A paper to draw up: its ready forms, with their files; a question about the law brings none.
await call('search', { title: 'образец договор подряда', limit: 1 }, (t) => t.includes('"forms"') && t.includes('/PAP/90610') && t.includes('/PAP/90610/file/1'));
await call('search', { query: 'срок подачи искового заявления', banks: ['LAW', 'PAP'], limit: 1 }, (t) => !t.includes('"forms"'));
// A list of references is checked one by one, a wrong date is named; amounts of years to come within the text.
await call('search', { query: 'ст. 9 Федерального закона от 06.12.2012 N 402-ФЗ; ст. 81 ТК РФ' }, (t) => t.includes('"references"') && t.includes('WRONG DATE') && t.includes('Статья 81'));
// An item that is no act of the database does not turn the list off; two articles of one act; the number of one act with the name of another.
await call('search', { query: 'Ссылки:\nст. 99 и 152 ТК РФ;\nГОСТ Р 7.0.97-2016;\nГОСТ Р 99.9.97-2016;\nот 27.07.2006 N 153-ФЗ «О персональных данных»;\n273-ФЗ' }, (t) => ['"not_found"', '7.0.97-2025', 'Статья 99', 'Статья 152', '"name_differs"', '"same_number"'].every((s) => t.includes(s)));
await call('search', { query: 'увольнение по ст. 81 ТК РФ; восстановление на работе', banks: ['LAW'], limit: 1 }, (t) => !t.includes('"references"'));
// The question in the words of the user and in those of the law: two lists; what acts call a thing with an everyday name.
await call('search', { query: 'правила полетов дронов', legal_query: 'беспилотное воздушное судно разрешение использование воздушного пространства', banks: ['LAW'], limit: 3 }, (t) => {
  const r = JSON.parse(t);
  return r.by_legal_query?.results.some((d) => /N 138 /.test(d.link)) && /беспилотн/.test(r.words_in_law?.[0]?.definition ?? '') && !r.law_hint;
});
await call('search', { query: 'эвакуация машины с человеком внутри', legal_query: 'задержание транспортного средства устранение причины задержания' }, (t) => JSON.parse(t).by_legal_query?.results.slice(0, 3).some((d) => /об административных правонарушениях/.test(d.link)));
// The words of an act: the article with that heading first, the acts of a region that is named, no calendars.
const byLaw = (t) => JSON.parse(t).by_legal_query;
await call('search', { query: 'выложили мою фотку', legal_query: 'охрана изображения гражданина', banks: ['LAW'], limit: 1 }, (t) => /Гражданский кодекс/.test(byLaw(t).results[0].link) && byLaw(t).searched.includes('(LAW)'));
await call('search', { query: 'вернуть товар без чека', legal_query: 'отсутствие кассового чека отказ в удовлетворении требований потребителя', limit: 1 }, (t) => /защите прав потребителей/.test(byLaw(t).results[0].link) && !/Правовой календарь/.test(JSON.stringify(byLaw(t).results)));
await call('search', { query: 'шум ночью Москва', legal_query: 'соблюдение покоя граждан и тишины', limit: 1 }, (t) => byLaw(t).results[0].id === 175074 && byLaw(t).searched.includes('MLAW'));
// The law itself before orders of agencies, letters and papers that quote it; the paragraph is the article asked for.
await call('search', { query: 'утечка данных', legal_query: 'обработка персональных данных', banks: ['LAW'], limit: 1 }, (t) => /N 152-ФЗ/.test(byLaw(t).results[0].link));
await call('search', { query: 'купить без торгов', legal_query: 'закупка у единственного поставщика', banks: ['LAW'], limit: 3 }, (t) => byLaw(t).results.some((d) => /N 44-ФЗ/.test(d.link)));
await call('search', { query: 'заставляют уволиться', legal_query: 'расторжение трудового договора по инициативе работника', banks: ['LAW'], limit: 1 }, (t) => /^Статья 80/.test(byLaw(t).results[0].snippet));
await call('search', { query: 'парковка на газоне в Питере', legal_query: 'размещение транспортных средств на территории зеленых насаждений', limit: 1 }, (t) => byLaw(t).results[0].id === 333337);
await call('search', { query: 'коллекторы звонят', legal_query: 'взаимодействие с должником телефонные переговоры ночное время', banks: ['LAW'], limit: 1 }, (t) => !!byLaw(t).acts_note);
await call('search', { legal_query: 'правила обеспечения работников средствами индивидуальной защиты', limit: 1 }, (t) => /N 766н/.test(JSON.parse(t).results[0].link) && /acts in force/.test(JSON.parse(t).searched));
await call('search', { query: 'расторжение брака', banks: ['LAW'], limit: 1 }, (t) => !t.includes('words_in_law'));
// "в редакции от" names the edition by the act that made it, which took effect later.
const reference = (t) => JSON.parse(t).references;
await call('search', { query: 'ст. 81 ТК РФ в редакции от 28.06.2014; ст. 12.8 КоАП в редакции от 23.07.2013; статья 158 УК РФ в редакции Федерального закона от 03.07.2016 № 323-ФЗ; Жилищный кодекс ст. 169 на дату 01.09.2022; Закон о защите прав потребителей от 07.02.1992 ст. 18; п. 1 ст. 126.1 ГК РФ' }, (t) => {
  const [labour, offences, criminal, housing, consumers, none] = reference(t);
  const named = (r) => [...(r.editions_of_that_date ?? []).map((e) => e.id), r.edition_with_the_change?.id];
  return named(labour).includes(164929) && named(offences).includes(148888) && /Статья 158/.test(criminal.place) && /^20\d\d/.test(criminal.edition_with_the_change.valid_from)
    && housing.edition_on_the_date.id === 419231 && /Статья 18/.test(consumers.place) && /126\.1 is not in this document/.test(none.note);
});
// The change of an article takes effect later than the edition of its date; the place after the number; days that never were.
const act = (t) => JSON.parse(t).named_act;
const inLaw = (query, ok) => call('search', { query, banks: ['LAW'], limit: 1 }, (t) => ok(act(t)));
await inLaw('ст. 224 НК в редакции ФЗ от 12.07.2024 N 176-ФЗ', (a) => a.edition_with_the_change.id === 466890);
await inLaw('ст. 178 ТК РФ в редакции ФЗ от 13.07.2020 N 210-ФЗ', (a) => a.edition_with_the_change.id === 357134);
await inLaw('ст. 81 ТК РФ на 01.05.2027', (a) => a.edition_on_the_date.id === 540439);
await inLaw('ст. 81 ТК РФ в марте 2019', (a) => a.edition_on_the_date.id === 314838);
// The law that made the edition by its number, not by its day alone; an article that was not there yet.
await inLaw('ст. 134 Закона о банкротстве в редакции ФЗ от 30.12.2008 N 306-ФЗ', (a) => a.edition_with_the_change.id === 83539);
await inLaw('ст. 193 ТК РФ в редакции Федерального закона N 90-ФЗ', (a) => a.edition_with_the_change.id === 61477);
await inLaw('ст. 193 ТК РФ в редакции ФЗ от 30.06.2006 N 91-ФЗ', (a) => a.edition_with_another_change.id === 61477 && /N 90-ФЗ/.test(a.note) && !a.edition_with_the_change);
await inLaw('ст. 20.3.3 КоАП РФ в марте 2019', (a) => /had no article 20\.3\.3: it was added by .*N 31-ФЗ/.test(a.note) && !a.edition_on_the_date);
await inLaw('ст. 13.15 КоАП РФ в марте 2019', (a) => a.edition_on_the_date.id === 317659 && a.edition_at_the_end_of_the_month.id === 320559);
await inLaw('постановление Конституционного Суда 41-П', (a) => a.acts.length > 5 && a.acts[0].id === 537317);
await inLaw('41-П Конституционный Суд 2021', (a) => a.id === 396319 && !a.note);
await call('search', { query: 'законопроект 9999999-8' }, (t) => /No bill N 9999999-8/.test(JSON.parse(t).bill_note));
await call('search', { query: '33-1234/2022', limit: 1 }, (t) => /every region/.test(JSON.parse(t).number_note));
await call('search', { query: '33-1234/2022 залив квартиры', legal_query: 'решение суда возмещение ущерба залив', limit: 1 }, (t) => t.includes('"case'));
// Authorities by the names people use.
for (const [authority, bank] of [['Правительство Московской области', 'MOB'], ['Мосгордума', 'MLAW'], ['ЦБ РФ', 'LAW'], ['Соцфонд', 'LAW']]) await call('search', { authority, banks: [bank], limit: 1 }, (t) => JSON.parse(t).total > 100);
await call('search', { authority: 'Минестерство финансов', limit: 1 }, (t) => /Минфин России/.test(JSON.parse(t).authority_note));
await call('vocabulary', { field: 'authority', text: 'финансов' }, (t) => JSON.parse(t).bank === 'LAW' && t.includes('Минфин России'));
for (const query of ['ключевая ставка Банка России на 15.03.2022', 'какая сегодня ставка ЦБ']) await call('search', { query, banks: ['LAW'], limit: 1 }, (t) => JSON.parse(t).acts_by_title?.[0]?.id === 12453);
// Building rules beside the acts; the act that lacks a word of the question; a policy paper is no norm.
await call('search', { legal_query: 'толщина стяжки пола' }, (t) => JSON.parse(t).standards.results.some((r) => /СП 29\.13330/.test(r.link ?? r.title)) && !t.includes('"devoted"'));
await call('search', { legal_query: 'тишина и покой граждан Московская область ночное время' }, (t) => { const a = JSON.parse(t); return !!a.acts_note && a.with_fewer_words.results[0].id === 337312; });
await call('search', { query: 'лимит доходов УСН НДС', legal_query: 'упрощенная система налогообложения снижение порога доходов НДС', banks: ['LAW'], limit: 3 }, (t) => /no norm/.test(JSON.parse(t).by_legal_query.reference_note));
await call('read', { bank: 'STR', id: 34820, what: 'text', from_paragraph: 270, max_chars: 900 }, (t) => t.includes('марша пандуса до 100‰ при длине') && t.includes('более 80‰ (1:12,5)'));
await call('search', { query: 'сколько дней отпуск в Беларуси', banks: ['LAW'], limit: 1 }, (t) => { const a = JSON.parse(t); return a.database !== undefined || /Belarus is not here/.test(a.scope_note ?? ''); });
await inLaw('ст. 105 УК РФ в первоначальной редакции', (a) => a.original_edition.id === 10699);
await inLaw('ст. 105 УК на 01.06.1995', (a) => /did not exist/.test(a.note));
await inLaw('ст. 105 УК на 31.02.2020', (a) => /no such day/.test(a.note));
await inLaw('ФЗ от 21.12.2013 N 353-ФЗ ст. 99', (a) => /article 99 is not/.test(a.note));
await inLaw('ФЗ от 27.07.2006 N 152-ФЗ ст. 9 ч. 4', (a) => /^Статья 9\..*ч 4/.test(a.place));
await inLaw('постановление Правительства РФ 354 коммунальные услуги', (a) => a.id === 522272);
await call('search', { query: 'ставка рефинансирования сегодня', banks: ['LAW'], limit: 1 }, (t) => JSON.parse(t).acts_by_title[0].id === 12453);
// Bills and their fate; the numbers people cut short.
await call('search', { query: 'законопроект 481586-8' }, (t) => JSON.parse(t).bill.documents.every((d) => /Отклонен/.test(d.stage)));
await call('search', { query: 'платформенная экономика', banks: ['PRJ'], limit: 3 }, (t) => JSON.parse(t).results.some((d) => /N 289-ФЗ/.test(d.adopted_as)));
await call('search', { query: 'определение 5-КГ23-12' }, (t) => JSON.parse(t).case.documents[0].id === 755033);
await call('search', { query: '305-ЭС19-16942(2)' }, (t) => JSON.parse(t).case.documents[0].id === 609760);
await call('search', { query: '305-ЭС19-16942(999)' }, (t) => /no ruling/.test(JSON.parse(t).case.remark));
await call('search', { query: 'чем закончилось дело 33-1234/2022', limit: 1 }, (t) => total(t) > 5 && /every region/.test(JSON.parse(t).number_note));
await call('search', { query: '20АП-4646/2023', limit: 1 }, (t) => JSON.parse(t).results[0].id === 100119);
await call('search', { legal_query: 'высота ограждения садового земельного участка', limit: 4 }, (t) => JSON.parse(t).results.some((d) => d.bank === 'STR'));
// The acts consultations rest on, whatever the words of legal_query; laws of one number; two regions.
const citedIn = (t, act, place) => JSON.parse(t).acts_cited.acts.some((a) => act.test(a.link ?? a.title) && (!place || (a.places ?? []).some((p) => place.test(p))));
await call('search', { query: 'уволиться на испытательном сроке, сколько дней отрабатывать', legal_query: 'увольнение' }, (t) => citedIn(t, /Трудовой кодекс/, /Статья 71\./) && !!byLaw(t).acts_note);
await call('search', { query: 'приехал из Узбекистана, за сколько дней оформить патент на работу', legal_query: 'патент' }, (t) => citedIn(t, /N 115-ФЗ/, /Статья 13\.3\./) && !!byLaw(t).acts_note);
await call('search', { legal_query: 'ширина эвакуационных выходов в свету' }, (t) => citedIn(t, /СП 1\.13130/));
// An act that is the whole request, and the editions of one book.
await call('search', { query: 'ст 81 ТК РФ' }, (t) => { const a = JSON.parse(t); return a.named_act.id > 0 && a.results.length === 5 && a.next_offset >= 5; });
await call('search', { query: 'ст 81 ТК РФ', limit: 7 }, (t) => JSON.parse(t).results.length === 7);
await call('search', { query: 'можно ли вернуть деньги за подарочный сертификат' }, (t) => { const a = JSON.parse(t); return a.results.length === 15 && a.results.some((r) => /10-е издание/.test(r.link) && r.older_editions.length > 1); });
await inLaw('115-ФЗ ст. 13.3', (a) => a.id === 540513 && /several laws/.test(a.note));
await inLaw('424-ФЗ ст. 7', (a) => a.id === 511242 && /^Статья 7\./.test(a.place));
await inLaw('115-ФЗ ст. 7', (a) => /отмыванию/.test(a.link ?? a.title));
await call('search', { query: 'вывоз мусора Подмосковье', legal_query: 'обращение с отходами Москва' }, (t) => /different regions/.test(byLaw(t).searched));
await call('search', { query: 'потерял военный билет', legal_query: 'утрата документов воинского учета административная ответственность', banks: ['LAW'], limit: 1 }, (t) => !byLaw(t).acts_note);
await call('search', { dispute: 'защита прав потребителей', banks: ['RAPS001'], limit: 1 }, (t) => /whole section/.test(JSON.parse(t).rubrics.dispute.note));
await call('editions', { bank: 'LAW', id: 10699, on_date: '1990-01-01' }, (t) => /first edition is valid from 1997-01-01/.test(JSON.parse(t).in_force_note));
// Numbers of cases as people write them.
await call('search', { query: 'определение ВС РФ № 49-КГ21-1-К6', limit: 1 }, (t) => JSON.parse(t).results[0].id === 664112);
await call('search', { query: 'постановление Ф05-6972/2019', limit: 1 }, (t) => JSON.parse(t).total === 2);
await call('search', { query: 'УИД 69RS0038-03-2021-003572-77', limit: 1 }, (t) => JSON.parse(t).total >= 2);
await call('search', { query: '305-ES19-16064', limit: 1 }, (t) => JSON.parse(t).total >= 6);
await call('search', { query: 'решение по делу А60-6293/2023', limit: 1 }, (t) => JSON.parse(t).total >= 1);
await call('search', { query: '78-КГ20-18 305-КГ16-10570', limit: 1 }, (t) => JSON.parse(t).cases.length === 2);
await call('search', { query: 'А40-12345/2019 поставка', limit: 1 }, (t) => /No document/.test(JSON.parse(t).case_note));
// The bank of Moscow holds the city court too: the group of commercial appeals leaves it out.
await call('search', { query: 'увольнение за прогул восстановление на работе', banks: ['арбитражная апелляция'], limit: 5 }, (t) => JSON.parse(t).results.every((d) => /арбитражного апелляционного/.test(d.link)));
await call('search', { query: 'средства индивидуальной мобильности', title: '"дорожного движения"', banks: ['PRJ'] }, (t) => JSON.parse(t).results.some((d) => /прекращена/.test(d.stage)));
await call('search', { query: 'собираются ли запретить электросамокаты в городах', legal_query: 'средства индивидуальной мобильности', limit: 1 }, (t) => /legal_query/.test(JSON.parse(t).drafts_note));
await call('search', { query: 'самокат на тротуаре', legal_query: 'п. 24.6 ПДД; ст. 12.29 КоАП', limit: 1 }, (t) => byLaw(t).references?.length === 2);
// The number of a case as the query or among its words; an act on a past day; a question of one word.
await call('search', { query: 'дело А41-74275/24', limit: 1 }, (t) => t.includes('N 305-ЭС26-192') && total(t) < 10);
await call('search', { query: 'вайлдберриз А41-74275/2024 доставка', limit: 1 }, (t) => JSON.parse(t).case?.total >= 3);
await call('search', { query: 'ГК 395 на 1 мая 2015', limit: 1 }, (t) => JSON.parse(t).named_act?.edition_on_the_date?.id === 177647);
await call('search', { query: 'ст. 164 НК РФ редакция 2015', limit: 1 }, (t) => /for 2015/.test(JSON.parse(t).named_act?.note ?? ''));
await call('search', { query: 'Постановление Правительства РФ от 06.05.2011 N 354', limit: 1 }, (t) => !!JSON.parse(t).named_act && !/edition in force today/.test(JSON.parse(t).named_act.note ?? ''));
await call('search', { query: 'алименты', limit: 1 }, (t) => t.includes('"law_hint"'));
await call('search', { query: 'запрет продажи вейпов', limit: 1 }, (t) => /PRJ/.test(JSON.parse(t).drafts_note ?? ''));
await call('search', { query: 'спам звонки', limit: 1 }, (t) => /телематическ/.test(JSON.parse(t).words_in_law?.[0]?.definition ?? ''));
await call('search', { title: 'апелляционное определение', banks: ['апелляция общей юрисдикции'], limit: 1 }, (t) => t.includes('"SOCN"') && !t.includes('"MARB"'));
// Values the database keeps away from their rows are put back by the order of the years.
await call('read_article', { bank: 'MLAW', id: 438057, number: '2', max_chars: 3000 }, (t) => t.includes('свыше 125 л.с. до 150 л.с. (свыше 91,94 кВт до 110,33 кВт) включительно: 35}'));
await call('get_links', { bank: 'LAW', id: 541275, direction: 'incoming', paragraph: 2080, from_banks: ['высшие суды'], limit: 1 }, (t) => JSON.parse(t).earlier_editions?.some((e) => e.id === 450444));
await call('search', { legal_query: 'средство индивидуальной мобильности', banks: ['LAW'], limit: 1 }, (t) => t.includes('"results"') && t.includes('"searched"') && !t.includes('by_legal_query'));
await call('search', { query: 'договор аренды квартиры', banks: ['LAW'], limit: 1 }, (t) => !t.includes('words_in_law'));
await call('search', { query: 'беспилотных воздушных судов', title: 'Московской области', limit: 1 }, (t, r) => r.isError || !/О бюджете|исполнении бюджета/.test(t));
// Rules repealed inside an act that stays in force; a draft and the act it became; the tables and digests of the editors.
await call('search', { query: 'правила продажи', banks: ['LAW'], limit: 1 }, (t) => t.includes('"repealed_rules"') && t.includes('"see_instead"'));
await call('search', { query: 'предельная величина базы взносов 2027', banks: ['PNPA', 'LAW'], limit: 3 }, (t) => t.includes('"adopted_as"'));
await call('search', { query: 'ключевая ставка', banks: ['LAW'], limit: 1 }, (t) => t.includes('Справочная информация'));
await call('search', { query: 'изменения трудовой кодекс 2027', banks: ['LAW'], limit: 1 }, (t) => t.includes('Основные изменения в трудовом'));
// How the cases of a category ended, every kind of result; what the court itself decided.
await call('search', { dispute: 'увольнение за прогул', banks: ['KSOJ002'], limit: 2 }, (t) => t.includes('"per_outcome"') && t.includes('"decision"'));
await call('read', { what: 'find', bank: 'LAW', id: 541289, contains: ['2027'], limit: 1 }, (t, r) => r.isError || t.includes('in_editors_notes'));
await call('search', { query: 'проводки недостача', banks: ['проводки'], limit: 1 }, (t) => t.includes('"KOR"'));
await call('search', { query: 'сл*во' }, isError);
await call('search', {}, isError);
await call('search', { query: 'штраф', database: 'nosuch' }, isError);
await call('search', { query: 'убытков', database: 'Россия', banks: ['LAW'], limit: 2 }, (t) => /"link": "\[.+\]\(http:\/\/127\.0\.0\.1:47816\/LAW\/\d+/.test(t));
await call('list_values', { field: 'kind', bank: 'LAW', limit: 3 }, (t) => t.includes('Постановление'));
await call('expand_word', { prefix: 'возмещ', bank: 'LAW', limit: 8 }, (t) => /"ВОЗМЕЩЕНИЕ": \d{4,}/.test(t));

// Cards. Federal court practice has 2-byte field ids; federal acts name the authority in another field.
await call('get_card', { bank: 'LAW', id: LABOUR_2026 }, (t) => t.includes('197-ФЗ') && !t.includes('case_summary') && t.includes('](http://127.0.0.1:47816/LAW/' + LABOUR_2026 + ')'));
await call('get_card', { bank: 'LAW', id: 1 }, (t) => t.includes('Письмо Минфина СССР от 29.12.1990 N 142'));
await call('get_card', { bank: 'ACN', id: 168298 }, (t) => t.includes('Арбитражного суда Центрального округа') && t.includes('"Выводы суда"') && t.includes('(Истец)')
  && t.includes('"date": "2026-06-10"') && /"kind": \[\s*"Постановление"/.test(t) && /"authority": \[\s*"Арбитражный суд Центрального округа"/.test(t)
  && t.includes('"court": "Арбитражный суд Республики Крым"'));
await call('get_card', { bank: 'EXP', id: 896276 }, (t) => /"authority": \[\s*"Росстат"/.test(t));
await call('get_card', { bank: 'NOPE', id: 1 }, isError);

// Reading.
await call('read_document', { bank: 'law', id: LABOUR_2026, max_chars: 800 }, (t) => t.includes('ТРУДОВОЙ КОДЕКС'));
await call('read_document', { bank: 'LAW', id: 999999999 }, isError);
await call('get_outline', { bank: 'LAW', id: LABOUR_2026, depth: 'chapter', limit: 5 }, (t) => /ГЛАВА 1\. /i.test(t));
await call('read_article', { bank: 'LAW', id: LABOUR_2026, number: '192' }, (t) => t.includes('Дисциплинарные взыскания') && !t.includes('Статья 193.'));
await call('read_article', { bank: 'LAW', id: LABOUR_2026, number: '9999' }, isError);
const place = await call('find_in_document', { bank: 'LAW', id: LABOUR_2026, contains: ['Статья 81.'], limit: 1 }, (t) => t.includes('http://127.0.0.1:47816/LAW/' + LABOUR_2026 + '/'));
await call('read_fragments', { items: [{ bank: 'LAW', id: LABOUR_2026, paragraph: 978, before: 0, after: 1 }, { bank: 'LAW', id: 1, paragraph: 99999 }] }, (t) => t.includes('[979]') && t.includes('"error"'));

// Editors' notes, the database's own contents, attached files.
await call('read_article', { bank: 'LAW', id: LABOUR_2026, number: '6' }, (t) => /\{КонсультантПлюс: примечание\. .*Постановление КС РФ/.test(t) && !t.includes('см. текст в предыдущей редакции'));
await call('get_outline', { bank: 'CMB', id: 100 }, (t) => t.includes('Глава 3. Дисциплинарные взыскания') && t.includes('3.1. Дисциплинарные'));
await call('read', { what: 'attachments', bank: 'GRZN', id: 115 }, (t) => t.includes('ZAP_30613.278.XLSX](http://127.0.0.1:47816/GRZN/115/file/1)'));
await call('read', { what: 'attachments', bank: 'GRZN', id: 115, number: '1' }, (t) => t.includes('Единая форма'));
await call('read', { what: 'attachments', bank: 'GRZN', id: 115, number: '99' }, isError);
// An XLS whose characters stand in a box each.
await call('read', { what: 'attachments', bank: 'FKRNK', id: 200, number: '1', contains: ['непредставленной'] }, (t) => t.includes('придется подать заново'));
await call('read', { what: 'attachments', bank: 'PNPA', id: 16883, number: '1', max_chars: 600 }, (t) => t.includes('сводного отчета'));
await call('search', { title: 'закон о банкротстве 127-ФЗ ст. 213.4 п. 4', banks: ['LAW'], limit: 1 }, (t) => t.includes('"named_act"') && t.includes('Статья 213.4.'));
await call('search', { title: 'КоАП Москвы ст. 8.25', banks: ['MLAW'], limit: 1 }, (t) => t.includes('/MLAW/449213/'));
await call('read', { what: 'attachments', bank: 'PAP', id: 103682, number: '1' }, (t) => t.includes('ФЕДЕРАЛЬНОЕ ГОСУДАРСТВЕННОЕ БЮДЖЕТНОЕ') && t.includes('ИНН | 7727098760'));

// The link endpoint: HEAD answers without starting the program.
const label = new RegExp('/LAW/' + LABOUR_2026 + '/(\\d+)').exec(place)?.[1];
for (const [url, want] of [['/LAW/' + LABOUR_2026 + '/' + label, 200], ['/GRZN/115/file/1', 200], ['/GRZN/115/file/99', 404], ['/NOPE/file/1', 404], ['/NOPE/1', 404], ['/LAW/../x', 404]]) {
  const status = (await fetch('http://127.0.0.1:47816' + url, { method: 'HEAD' })).status;
  if (status !== want) failures++;
  console.log(`\n== ${status === want ? 'ok  ' : 'FAIL'} link endpoint HEAD ${url} -> ${status}`);
}

// Acts that lost force, by their names, with what took their place.
await inLaw('СП 2.4.3648-20', (a) => a.id === 522968 && /2\.4\.2\.4283-26/.test(a.ended_by) && !!a.lost_force);
await inLaw('закон о милиции', (a) => a.id === 102036 && /3-ФЗ/.test(a.ended_by));
await inLaw('КЗоТ ст 33', (a) => a.id === 32447 && /^Статья 33\./.test(a.place) && /197-ФЗ/.test(a.ended_by));
await inLaw('закон о полиции', (a) => !a.lost_force);
await inLaw('закон об аттракционах', (a) => a.id === 548066 && !a.lost_force && /not yet in force/.test(a.status));
// The article lost its force in the best known law of this number.
await inLaw('7-ФЗ ст. 15', (a) => a.acts.some((x) => x.id === 510610) && /lost its force/.test(a.note));
await call('search', { query: 'командировка | аванс', banks: ['QUEST'], limit: 1 }, (t) => total(t) > 5000);
await call('get_links', { bank: 'LAW', id: 527116, direction: 'incoming', paragraph: 1569, from_banks: ['кассация общей юрисдикции'] }, (t) => /"earlier_editions"/.test(t) && t.includes('519026'));
await call('get_editions', { bank: 'LAW', id: 483052, on_date: '2011-10-01' }, (t) => /not in force yet: signed on 2011-07-18.*2012-01-01/.test(t) && t.includes('116964'));
// A formula that is a picture is written out, in every way to read it.
await call('read_article', { bank: 'LAW', id: 538710, number: '6' }, (t) => t.includes('∑_{k=1}^m ДП_k/((1 + e_{k}i)(1 + i)^{q_k}) = 0,') && t.includes('"formulas"'));
await call('read_document', { bank: 'LAW', id: 522272, from_paragraph: 1908, max_chars: 1500 }, (t) => t.includes('P_i = (V_i + ') && !t.includes('{рисунок}'));
await call('find_in_document', { bank: 'LAW', id: 522272, contains: ['по формуле 3:'], context: 2 }, (t) => t.includes('P_i = (V_i + '));
await inLaw('УК РСФСР на 1 января 1995 года', (a) => a.id === 4199 && /64-ФЗ/.test(a.ended_by));
await inLaw('КЗоТ на 01.09.1995', (a) => a.id === 1035 && /may be missing/.test(a.note));
await inLaw('закон об образовании 1992 года ст. 55', (a) => a.id === 137707 && /^Статья 55/.test(a.place) && a.act_of_today.id === 527217);
await call('search', { query: 'прожиточный минимум в Москве на 2026 год', limit: 1 }, (t) => JSON.parse(t).named_act.id === 438049);
await call('search', { query: 'бюджет ТФОМС Московской области на 2026 год', limit: 1 }, (t) => JSON.parse(t).named_act.id === 457062);
await call('search', { query: 'возмещение убытков', mode: 'phrase', banks: ['LAW'], limit: 3 }, (t) => JSON.parse(t).results.every((r) => /возмещени\S* убытков/i.test(r.snippet)));
await call('search', { query: 'СП 30-102-99', banks: ['STR'], limit: 3 }, (t) => /rules of 1999/.test(JSON.parse(t).results.find((r) => r.id === 361).old_rules));
// A year before the act: the one of the same name that was there.
await inLaw('закон о занятости населения 1991 года', (a) => a.id === 464355 && a.act_of_today.id === 520110);
await inLaw('закон о занятости населения 1991 года ст. 25', (a) => a.id === 464355);
await inLaw('закон о рекламе 1995 года', (a) => a.id !== 0 && !/на 1995|for 1995 take/.test(a.note));
await inLaw('закон о рекламе 2006 года', (a) => /N 38-ФЗ/.test(a.link));
// Parts of an act that took effect later than its first day.
await inLaw('ПДД на 1 марта 1994 года', (a) => a.edition_on_the_date.id === 2709 && /1994-07-01/.test(a.note));
await call('get_editions', { bank: 'LAW', id: 536617, on_date: '1994-12-15' }, (t) => /MIND: 1994-12-05 .*1995-01-01.*главы 4/.test(JSON.parse(t).in_force_note));
await call('get_editions', { bank: 'LAW', id: 536617, on_date: '1995-03-15' }, (t) => !/MIND/.test(t));
await call('search', { query: 'законопроект N 620-9', limit: 2 }, (t) => JSON.parse(t).bill.documents.some((d) => d.id === 278978));
await call('search', { query: 'законопроект 9999-9', limit: 2 }, (t) => /No bill N 9999-9/.test(JSON.parse(t).bill_note));
await call('search', { query: 'на каком расстоянии от дома должны стоять мусорные баки', legal_query: 'расстояние от контейнерных площадок до многоквартирных жилых домов', limit: 3 }, (t) => !JSON.parse(t).law_hint);
await call('search', { query: 'выгул собак без намордника Санкт-Петербург', title: 'внесении изменений административных правонарушениях', banks: ['SPB'], limit: 3 }, (t) => JSON.parse(t).results.some((r) => r.amends_other_acts));
await call('search', { query: 'до скольки можно делать ремонт в квартире в выходные Московская область', legal_query: 'тишина и покой граждан ремонтные работы выходные дни Московская область', limit: 3 }, (t) => !(JSON.parse(t).acts_cited?.acts ?? []).some((c) => c.bank === 'MLAW'));
await call('find_in_document', { bank: 'LAW', id: 530174, contains: ['моральный вред|"морального вреда"'] }, (t) => JSON.parse(t).found >= 3 && !!JSON.parse(t).syntax_note);
await call('find_in_document', { bank: 'PBI', id: 372165, contains: ['15 млн', '2027'] }, (t) => JSON.parse(t).norms_changed_since.some((n) => n.startsWith('[Статья 145,')));
// A part that is new was no other part before.
await call('get_links', { bank: 'LAW', id: 527116, direction: 'incoming', paragraph: 1728, limit: 1 }, (t) => (JSON.parse(t).earlier_editions ?? []).every((e) => ![474024, 419240].includes(e.id)));
await call('get_editions', { bank: 'LAW', id: 41412, on_date: '2002-06-01' }, (t) => /"in_force_note": "not known: .*34765, of 2001-10-19/.test(t));
await call('get_editions', { bank: 'LAW', id: 30941, on_date: '1990-01-01' }, (t) => /"in_force_note": "not known: the database has no edition for 1990-01-01.*signed on 1984-06-20/.test(t));
await call('get_editions', { bank: 'LAW', id: 30941, on_date: '1980-01-01' }, (t) => /was not in force: it was signed on 1984-06-20/.test(t));
await inLaw('постановление пленума верховного суда от 22.10.1969 N 50 на 01.01.1990', (a) => /no edition of this act for 1990-01-01: it was adopted on 1969-10-22/.test(a.note));
await inLaw('ст. 230 НК РФ в редакции Федерального закона от 31.07.2023 N 389-ФЗ', (a) => a.edition_with_the_change.id === 466890);
await inLaw('закон о федеральном бюджете на 2025 год', (a) => a.id === 518143 && !a.note);
await inLaw('закон о федеральном бюджете на 2019 год', (a) => /на 2019 год/.test(a.link ?? a.title));
await inLaw('закон о федеральном бюджете', (a) => a.id === 520057);
await call('search', { query: 'определение 88-26577/2022 неустойка', limit: 1 }, (t) => /courts of every region/.test(JSON.parse(t).case.remark));
await call('search', { query: 'определение 88-999999/2022 неустойка', legal_query: 'уменьшение неустойки судом', limit: 1 }, (t) => /No document/.test(JSON.parse(t).case_note) && !!JSON.parse(t).by_legal_query);
await call('search', { title: 'Постатейный комментарий к Налоговому кодексу Российской Федерации', banks: ['PBI'] }, (t) => JSON.parse(t).results.some((r) => r.id === 239506 && r.older_editions?.[0].startsWith('PBI 216540')) && !JSON.parse(t).results.some((r) => /часть вторая/i.test(r.link) && String(r.older_editions).includes('216075')));
await call('read_document', { bank: 'LAW', id: 58195, from_paragraph: 2127, max_chars: 500 }, (t) => /от {1,2}25 января 2002/.test(t) && !t.includes('рисунок'));
await call('get_editions', { bank: 'LAW', id: 92946, on_date: '2008-02-01' }, (t) => t.includes('not in force yet: signed on 2007-10-17'));
await call('search', { title: 'Корпоративное право учебный курс в 6 томах', banks: ['CMB'] }, (t) => JSON.parse(t).results.length === 2 && !t.includes('older_editions'));
await call('read_article', { bank: 'LAW', id: 527116, number: 'ст. 99 ч. 6' }, (t) => t.includes('Статья 99. Сверхурочная работа'));

// Links between documents and editions.
await call('get_editions', { bank: 'LAW', id: LABOUR_FIRST, on_date: '2026-10-30' }, (t) => t.includes('"in_force_id": ' + LABOUR_2026));
await call('get_editions', { bank: 'LAW', id: LABOUR_2026, on_date: '2020-06-01' }, (t) => t.includes('"in_force_id": 351274'));
await call('get_links', { bank: 'LAW', id: LABOUR_2026, direction: 'incoming', limit: 2 }, (t) => total(t) > 5000 && t.includes('most_cited_paragraphs') && t.includes('"PAP"') && t.includes('](http://127.0.0.1:47816/'));
await call('get_links', { bank: 'LAW', id: LABOUR_2026, direction: 'outgoing', limit: 3 }, (t) => t.includes('to_paragraphs'));
await call('get_links', { bank: 'RGSS', id: 9152, direction: 'outgoing' }, (t) => t.includes('/LAW/148890'));

// Feedback loop.
await call('whats_new', {}, (t) => t.includes('"server_version"') && /"version": "\d+\.\d+\.\d+"/.test(t));
await call('whats_new', { since_version: '0.1.0' }, (t) => /"version": "\d+\.\d+\.\d+"/.test(t) && t.includes('feedback'));
await call('whats_new', { since_version: '99.0.0' }, (t) => t.includes('Nothing changed'));
await call('feedback', {}, (t) => t.includes('tools_that_already_exist') && t.includes('whats_new') && t.includes('## Problem'));
await call('feedback', { content: 'no topic' }, isError);
const saved = await call('feedback', { topic: 'Проверка обратной связи', content: '# Consultant-MCP feedback - smoke\n\n**Verdict:** works.' }, (t) => t.includes('"written": true')
  && t.includes('```markdown\n# Consultant-MCP feedback - smoke\n') && !/Generated[^\n]*[A-Z]:\\/.test(t) && /\/issues\/new\?template=feedback\.yml&title=[^)\s]+\)[^\n]*$/.test(t));
const savedName = /"filename": "([^"]+)"/.exec(saved)?.[1] ?? '';
await call('feedback', { content: 'One more thing.', append_to: savedName }, (t) => t.includes('"appended": true') && t.includes('One more thing.') && t.split('````').length + t.split('```').length > 2 && t.length > 900);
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
