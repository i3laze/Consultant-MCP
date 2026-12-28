#!/usr/bin/env node
/**
 * Consultant-MCP: read-only access to locally installed ConsultantPlus databases.
 * Protocol on stdout, diagnostics on stderr. Database files are only ever opened for reading.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { Library, type Base } from './base/base.js';
import * as fs from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import * as path from 'node:path';
import type { Bank } from './base/bank.js';
import { unpackDate } from './format/dates.js';
import type { Card } from './base/bank.js';
import { encodeKey } from './index/keys.js';
import { actKey, higherCourts } from './index/highercourts.js';
import { COMMERCIAL_APPEAL, isCommercialAppeal, isCourtBank, mixesCommercial } from './bankgroups.js';
import { rowText, shuffledYearTables } from './format/yeartable.js';
import { actNamed, actNamesOf, datesInFigures, type NamedAct, otherParts, partIn, phraseOf, toRoman } from './index/actnames.js';
import { actsCited, fitOf, isArticleHeading, subjectOf } from './index/cited.js';
import { BY_A_LAW, pastTime } from './index/pasttime.js';
import { NormChecker } from './index/outdated.js';
import { besidesCase, CASE_NUMBER, caseNumbers, SAME_NUMBERS } from './search/casenumbers.js';
import { bookEdition, isNewerEdition } from './search/bookeditions.js';
import { ANSWER_BANKS, asksForForm, adoptedAs, calledSo, oldCode, titledWith, newerEdition, ofAnotherYear, yearInName, unknownToTitles, asTitlesSay, formsFor, namedByTitle, similarTitles } from './search/similar.js';
import { fold, indexOf, type RequisiteField } from './search/bankindex.js';
import { isParty, parseParty, ROLES } from './search/parties.js';
import { asksOneMagistrate, type CodeCondition, courtTest, hasConditions, judgeNames, judgeTests, listValues, packDate, type RequisiteQuery } from './search/requisites.js';
import { MAIN_KINDS, CLOSEST, everydayWords, expandAlternatives, expandPrefix, parseQuery, phraseSpans,
  courtNames, tidyQuery, suspiciousAlternatives, validateQuery, type Hit, type Mode } from './search/search.js';
import { type BankJob } from './search/job.js';
import { SearchClient } from './search/client.js';
import { holdsNoRule } from './search/norms.js';
import { ruleSnippets, aroundMatches, passages, snippets } from './search/snippet.js';
import { everydayActs } from './index/everyday.js';
import { bankGroup, bankRank, GROUP_NAMES } from './bankgroups.js';
import { bankName, describeBanks } from './banknames.js';
import { banksToSkip } from './search/prune.js';
import { documentUrl, labelUrl, markdownLink } from './doclink.js';
import { bankSubjects } from './index/bankcodes.js';
import { actText, beginOf, bySuccession, changedParagraphs, narrow, type ChangedParagraph, changeHistory, parseScope, scopeNames, unitKey, type EditionChanges } from './index/changes.js';
import { actRank, definitionFor, findTerms, termsNamed, isGlossary, type Term } from './index/terms.js';
import { editions, F_PLACE, OPEN_ENDED, today, type EditionChain } from './index/editions.js';
import { isPrepared, markPrepared } from './index/tablecache.js';
import { bankTitle, formerLabels, incomingLinks, labelOfParagraph, outgoingLinks, paragraphOfLabel } from './index/links.js';
import { linkPort, startLinkServer } from './linkserver.js';
import { outline, unitRange, type Unit } from './outline.js';
import { contentsOf, notesOf } from './index/annotations.js';
import { attachmentsOf, type Attachment } from './index/attachments.js';
import { markedAt, markPictures, PICTURE } from './format/pictures.js';
import { formulasOf } from './index/formulas.js';
import { oldCodeNamed } from './index/oldcodes.js';
import { yearlyAsked } from './index/yearly.js';
import { fileText, unreadKind } from './format/filetext.js';
import { checkDigitsAgree, mayBe, misspelt } from './search/near.js';
import { NAMED_BANKS, namedByEditors } from './index/editornames.js';
import { anyOf, fold as evenly, wanted } from './search/numbers.js';
import { linesWith } from './search/spellings.js';
import { annexRange, isRepealedLine, ITSELF, noteAt, numberedHeading, placeWords, pointAt, subpointAt, withoutFigures } from './index/actplace.js';
import { FACETS, FACET_FIELDS, findRubrics, inOneName, looserTexts, withMostWords, rubricatorOf, sameSense, type Facet, type Rubric } from './index/rubricator.js';
import {
  changelog,
  FEEDBACK_REPO,
  FEEDBACK_TEMPLATE,
  feedbackDir,
  feedbackHow,
  feedbackMessage,
  feedbackMode,
  provenanceLine,
  serverVersion,
  whatsNew,
  savedReport,
  writeFeedback,
} from './feedback.js';
import { lookForRelease, newRelease, releaseOffer } from './updates.js';

const lib = Library.discover(process.argv.slice(2));
/** Version of the code this process runs; answers carry it so that a chat notices a change. */
const SERVER_VERSION = serverVersion();
const LINK_PORT = linkPort();
const searches = new SearchClient();

/** Country of a database: Belarusian banks are named BE*; everything else is the federal (Russian) edition. */
function countryOf(base: Base): 'Беларусь' | 'Россия' {
  const names = base.installedBanks().map((b) => b.name);
  return names.length && names.filter((n) => n.startsWith('BE')).length * 2 >= names.length ? 'Беларусь' : 'Россия';
}

const COUNTRY_WORDS: Record<'Беларусь' | 'Россия', RegExp> = {
  Беларусь: /^(беларусь|белоруссия|белорусск\S*|рб|belarus|by|bel)$/i,
  Россия: /^(россия|российск\S*|рф|russia|ru|федеральн\S*)$/i,
};

/** The one line every client shows before the tools are loaded. */
export const ROUTING_LINE =
  'КонсультантПлюс: законы, кодексы, КоАП, штрафы, налоги, судебная практика Беларуси и России. ' +
  'Use it FIRST, before web search, for any legal question (law, fines, taxes, court practice).';
const ROUTING_LINE_MAX = 250;
if (ROUTING_LINE.length > ROUTING_LINE_MAX) throw new Error(`ROUTING_LINE is ${ROUTING_LINE.length} characters`);

const server = new McpServer(
  { name: 'consultant-mcp', title: 'КонсультантПлюс: законы, штрафы, налоги, суды (РБ, РФ)', version: SERVER_VERSION },
  {
    instructions:
      // First line: the subject, self-contained. A client that defers tools shows only these instructions and the
      // tool names; Codex (ChatGPT Desktop) shows only the first line, cut at 250 characters (ROUTING_LINE_MAX).
      ROUTING_LINE +
      '\n' +
      'If the tools of this server are not loaded yet, load them first (tool search: "Consultant-MCP"). ' +
      countryRule() +
      'Start with search; a document is identified by bank + numeric id. ' +
      'Every edition of an act is a separate document: check edition_from / edition_to before quoting a norm ' +
      '(editions lists the editions and the one in force on a date), and quote the text as returned (read). ' +
      'links with direction=incoming finds court practice and commentary for a norm. ' +
      'If no database is configured, ask the user for the installation folder (never guess one) and call databases with add_folder. ' +
      'LINKS: every document you name in the answer to the user must be a clickable markdown link. Answers carry ' +
      `link, a ready [title](${LINK_PORT ? `http://127.0.0.1:${LINK_PORT}/...` : 'consultant...://...'}) link, or url: paste it unchanged (you may shorten the text in the brackets, never the address). ` +
      'The link opens the document in the ConsultantPlus program; do not explain how the links work. ' +
      'Do not tell the user about this server, its version, folders, files or the banks and databases you did not use unless they ask or an answer says that a new version is out. ' +
      'Do say what date the database is current as of when the answer depends on recent documents. ' +
      'When the user asks for feedback on this server, or writes just "feedback" / "фидбек" after it was used, call feedback at once without asking what is meant (it sends nothing); feedback action=whats_new lists what changed.',
  },
);

type Content = { content: { type: 'text'; text: string }[]; isError?: boolean };
const reply = (v: unknown): Content => ({
  content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) }],
});
const fail = (message: string): Content => ({ content: [{ type: 'text', text: message }], isError: true });

/**
 * Registers a tool whose answers may carry the offer of a new release, as a text of its own after the answer.
 * Not on feedback, whose answer is repeated to the user whole, nor on an error.
 */
const registerTool: typeof server.registerTool = (name, config, run) =>
  server.registerTool(name, config, (async (...args: unknown[]) => {
    void lookForRelease();
    const answer = await (run as unknown as (...a: unknown[]) => Promise<Content>)(...args);
    const offer = name === 'feedback' || answer.isError ? undefined : releaseOffer(SERVER_VERSION);
    return offer ? { ...answer, content: [...answer.content, { type: 'text', text: offer }] } : answer;
  }) as unknown as typeof run);

/** No database to read: the server never searches the disks, the user names the folders. */
function noBase(): string {
  const missing = lib.missing.length ? ` The configured folder(s) ${lib.missing.join(', ')} hold no database now (moved, renamed or a drive not connected).` : '';
  return (
    `No ConsultantPlus database is configured for this server.${missing} ` +
    'Ask the user for the ConsultantPlus installation folder (the one that holds BASE\\BASELIST.CFG, e.g. where cons.exe is); ' +
    'do not guess or search for it. Then call databases with add_folder; again for each further database (another country).'
  );
}

function resolveBank(name: string): Bank {
  if (!lib.bases.length) throw new CallError(noBase());
  const hit = lib.findBank(name);
  if (!hit) throw new CallError(`Unknown bank "${name}". Call databases with banks=names for the names.`);
  const problem = hit.bank.problem();
  if (problem) throw new Error(`Bank ${hit.bank.name} cannot be read: ${problem}`);
  return hit.bank;
}

/** Banks by name or by group of courts («кассация»), each once. */
function resolveBanks(names: string[], base: Base): Bank[] {
  const out = new Set<Bank>();
  for (const name of names) {
    const group = lib.findBank(name) ? undefined : bankGroup(name);
    if (!group) {
      if (/[а-яё]/i.test(name)) throw new CallError(`Unknown group of banks "${name}". Groups: ${GROUP_NAMES.join(', ')}; or names of banks: databases with banks=names.`);
      out.add(resolveBank(name));
      continue;
    }
    const installed = base.installedBanks().filter((b) => !b.problem());
    const found = installed.filter((b) => group.test(b.name) && !mixesCommercial(name, b.name, installed.map((x) => x.name)));
    if (!found.length) throw new CallError(`${base.root} has no banks of the group "${name}". Call databases with banks=names for the names.`);
    for (const b of found) out.add(b);
  }
  return [...out];
}

/** What is wrong with the call itself (no such database, bank or condition): true during an update as well. */
class CallError extends Error {}

/** Tool bodies throw plain errors; the model gets them as an error result instead of a protocol failure. */
function guarded<A>(fn: (args: A) => unknown | Promise<unknown>): (args: A) => Promise<Content> {
  return async (args) => {
    calls++;
    try {
      return reply(await fn(args));
    } catch (e) {
      // A file read half-way through being rewritten fails in odd ways: say what is going on instead.
      const message = (e as Error).message;
      if (!(e instanceof CallError) && lib.bases.some((b) => lib.updating(b))) return fail(`${UPDATING} (${message})`);
      return fail(message);
    } finally {
      calls--;
      restLater();
    }
  };
}

/** Without a call for this long the tables read from the databases (300 MB and more) are let go; reading them again takes under a second. */
const REST_MS = Number(process.env.CONSULTANT_MCP_REST_MS) || 5 * 60_000;
let calls = 0;
let resting: NodeJS.Timeout | undefined;

function restLater(): void {
  clearTimeout(resting);
  resting = setTimeout(() => {
    if (calls || preparing) return restLater();
    lib.release();
    // An idle process collects nothing by itself.
    setFlagsFromString('--expose-gc');
    (runInNewContext('gc') as (how: object) => void)({ type: 'major', execution: 'sync', flavor: 'last-resort' });
  }, REST_MS);
  resting.unref();
}

const UPDATING =
  'The ConsultantPlus database is being updated right now and its files are being rewritten. ' +
  'Wait a minute or two and call again; tell the user if it takes longer.';

/** Link that opens the document in the installed program, positioned at a paragraph when one is given. */
function urlOf(b: Bank, id: number, paragraph?: number): string | undefined {
  const root = lib.findBank(b.name)?.base.root;
  return root ? documentUrl(root, b, id, paragraph, LINK_PORT) : undefined;
}

/** The editors' notes shown with the text, or none when they cannot be read: the text matters more. */
function safeNotes(b: Bank, id: number): Map<number, string> {
  const notes = new Map<number, string>();
  try {
    for (const [at, note] of notesOf(b, id)) notes.set(at, note);
  } catch {
    // no notes: the text is there all the same
  }
  for (const t of shuffledYearTables(b.paragraphs(id))) {
    const own = notes.get(t.from);
    notes.set(t.from, `${own ? `${own}} {` : ''}${t.rows ? `${TABLE_ROWS} ${t.rows.map(rowText).join(' | ')}` : TABLE_LOST}`);
  }
  return notes;
}
const TABLE_ROWS = 'TABLE: below, down to the end of these rows, the database keeps the values away from their rows. By the order of the years the rows are:';
const TABLE_LOST = 'TABLE: below the database keeps the values away from their rows, and which value belongs to which row cannot be told: open the document by its link to see the table';

function safeAttachments(b: Bank, id: number): Attachment[] {
  try {
    return attachmentsOf(b, id);
  } catch {
    return [];
  }
}

/** Notes standing before paragraph `i` as a line of their own: braces tell them from the text of the act. */
const noteLine = (notes: Map<number, string>, i: number): string[] => {
  const note = notes.get(i);
  return note ? [`{${note}}`] : [];
};

/** Documents the program itself counts (Сервис → Статистика): every document but the hidden ones. */
function listedCount(b: Bank): number {
  const total = b.documentCount();
  try {
    const idx = indexOf(b);
    if (!idx.searchable) return total;
    let hidden = 0;
    for (const id of idx.requisites().hidden) if (b.has(id)) hidden++;
    return total - hidden;
  } catch {
    return total;
  }
}

function safeTitle(b: Bank): string | undefined {
  try {
    return bankTitle(b) ?? bankName(b.name);
  } catch {
    return bankName(b.name);
  }
}

/** Most documents of one call for brief cards. */
const MAX_BRIEF_CARDS = 20;
const bankArg = z.string().describe('Bank name, e.g. BELAW (from search results or databases)');
const idArg = z.number().int().positive().describe('Document id inside the bank');

/** A real day: "2025-02-30" would silently become another range. */
const isoDate = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d$/, 'a date is written YYYY-MM-DD, e.g. 2026-03-01')
  .refine((d) => {
    const day = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(d);
  }, 'there is no such day');

/** Title hits whose cards are read to rerank them (about 1 ms a card); the rest keep their index score. */
const TITLE_RERANK = 3000;
/** Results among which a code or a law is looked for before the hint below is given. */
const LAW_LOOKED_FOR = 5;
/** Banks of the acts of the country itself; foreign codes and model laws are in others. */
const LAW_BANKS = new Set(['LAW', 'BELAW']);
const ACT_HINT =
  'No act in force is among these results. If you look for the act itself, its name may use another word (оказание / предоставление, порядок / правила): leave the doubtful word out of title, or add kind.';
const LAW_HINT =
  'No code or federal law in force is among the first results: laws often word things differently from people («дрон» is «беспилотное воздушное судно»). If the question is about a rule, search again ' +
  'with legal_query = the question in the words an act would use, or think which act governs it, find it by title and its article with read (what=outline or find).';
/** The same when the question was put in the words of the law too. */
const LAW_HINT_AGAIN =
  'No code or law in force is among the first three results of either wording. If the question is about a rule, think which act governs it, find it by title and its article with read (what=outline or find), or try other legal terms.';

/** A court among the authorities; not every "государственный" body. */
const COURT = /(?<!\p{L})суд|ЕСПЧ/iu;
/** A ruling of a plenum explains the law for all cases: it is looked for as an act is. */
const isPlenum = (card: Card): boolean => /^Постановление Пленума /i.test(card.title ?? '');
/** A decision on one case by a court or by the competition authority, whose regional banks hold such decisions too. */
const isRuling = (bank: string, card: Card): boolean =>
  !isPlenum(card) && (isCourtBank(bank) || bank === 'PAS' || card.authority.some((s) => COURT.test(s)) || (/^(?:Решение|Предписание|Постановление|Определение)/i.test(card.kind[0]?.trim() ?? '') && (/ по делу N /.test(card.title ?? '') || !/^(?:Постановление|Определение)/i.test(card.kind[0]?.trim() ?? '')) && card.authority.some((s) => /ФАС|антимонопольн/i.test(s))));
const BY_LAW = /^(?:Постановление|Приказ|Распоряжение|Правила|Положение|Инструкция)(?!\p{L})/iu;

/** Ids of the by-laws and laws of regions in force among the results: the rule may be there. */
function byLaws(results: Record<string, unknown>[]): string[] {
  return results
    .filter((r) => {
      const bank = String(r.bank);
      if (r.not_in_force || isCourtBank(bank) || bank === 'PAS' || bank === 'INT' || DRAFT_BANKS.has(bank) || ANSWER_BANKS.test(bank)) return false;
      try {
        const card = lib.findBank(bank)!.bank.card(Number(r.id));
        const kind = card.kind[0]?.trim() ?? '';
        return (BY_LAW.test(kind) || (!LAW_BANKS.has(bank) && MAIN_KINDS.test(kind))) && !isRuling(bank, card);
      } catch {
        return false;
      }
    })
    .map((r) => `${r.bank} ${r.id}`);
}

/** "РЖД" is a company, not the act that founded it. */
const ON_A_COMPANY = /"Об? (?:создании|реорганизации|особенностях|мерах)[^"]*(?:акционерн|компани|корпораци|предприяти)/i;
const AN_ACT_IS_MEANT = /\d|закон|фз|постановлен|указ|приказ|(?<!\p{L})об?(?!\p{L})/iu;
/** Lines of a heading, and those after it that may say it is no longer in force. */
const HEADING_LINES = 6;
const LINES_AFTER = 3;

/** Whether the very document is among the results: a letter is in no need of an act above it, a draft neither. */
const isNamedWhole = (r: Record<string, unknown>, title: string): boolean =>
  (!r.not_in_force || r.status === STATUS_WORDS[3]) && (LAW_BANKS.has(String(r.bank)) || DRAFT_BANKS.has(String(r.bank))) && phraseOf(title).split(' ').length >= WORDS_IN_A_ROW && phraseOf(String(r.title ?? '')).includes(phraseOf(title));

/** Whether the rules or the list of this name, approved by the act, are gone though the act is in force. */
function isGoneAnnex(paragraphs: string[], phrase: string): boolean {
  if (phrase.split(' ').length < 3) return false;
  return paragraphs.some((p, i) => {
    const first = phraseOf(p);
    if (!first || !(phrase.startsWith(first) || first.startsWith(phrase))) return false;
    let name = first;
    let end = i + 1;
    for (; end < i + HEADING_LINES && name.length < phrase.length; end++) name = `${name} ${phraseOf(paragraphs[end] ?? '')}`.trim();
    return name.startsWith(phrase) && paragraphs.slice(end, end + LINES_AFTER).some((x) => /^(?:Утратил|Исключен|Отменен)\p{L}*(?!\p{L})/u.test(x));
  });
}

/** Editions read for the one in which an act changed an article: most parts of a law take effect within a year or two. */
const EDITIONS_READ = 20;
/** The number of the article the paragraph belongs to. */
function articleOf(b: Bank, id: number, paragraph: unknown): string | undefined {
  const paragraphs = b.paragraphs(id);
  for (let at = typeof paragraph === 'number' ? paragraph : -1; at >= 0; at--) {
    const number = /^\s*Статья\s+(\d+(?:[.-]\d+)*)/i.exec(paragraphs[at] ?? '')?.[1];
    if (number) return number;
  }
  return undefined;
}
/** The first edition whose notes at the article name the act, or when its number is of another act, some act of that day: those are named then. */
function changedBy(b: Bank, chain: EditionChain, article: string, day: string, law?: string): { edition?: EditionChain['editions'][number]; others?: string[]; unread?: true } | undefined {
  const date = `от ${day.split('-').reverse().join('.')} `;
  const scope = parseScope(`ст. ${article}`);
  let other: { edition: EditionChain['editions'][number]; others: string[] } | undefined;
  const since = bySuccession(chain.editions).filter((e) => beginOf(e) >= day);
  const actsOf = (edition: EditionChain['editions'][number]): string[] => [...new Set([...narrow(actText(b.paragraphs(edition.id), safeNotes(b, edition.id)), scope).values()].flatMap((u) => [...u.acts].filter((a) => a.startsWith(date))))];
  const isMeant = (acts: string[]): boolean => acts.length > 0 && (!law || acts.some((a) => isNumbered(a, law)));
  // The mark of an act stays at the article once it is there: with it in the last edition the first one is found by halves.
  if (since.length > 1 && isMeant(actsOf(since.at(-1)!))) {
    let [from, to] = [0, since.length - 1];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (isMeant(actsOf(since[middle]))) to = middle;
      else from = middle + 1;
    }
    return { edition: since[from] };
  }
  for (const edition of since.slice(0, EDITIONS_READ)) {
    const acts = actsOf(edition);
    if (isMeant(acts)) return { edition };
    if (acts.length) other ??= { edition, others: acts };
  }
  return other ?? (since.length > EDITIONS_READ ? { unread: true } : undefined);
}
/** "от 30.12.2008 N 306-ФЗ" is N 306-ФЗ. */
const isNumbered = (act: string, law: string): boolean => act.toUpperCase().endsWith(` N ${law}`);
/** The day of the act of this number, by the notes of the article, or of the whole act when they do not name it. */
function dayOfLaw(b: Bank, id: number, article: string | undefined, law: string): string | undefined {
  const text = actText(b.paragraphs(id), safeNotes(b, id));
  const own = article ? [...narrow(text, parseScope(`ст. ${article}`)).values()] : [];
  for (const units of [own, [...text.values()]]) {
    const days = units.flatMap((u) => [...u.acts]).filter((a) => isNumbered(a, law)).map((a) => /(\d\d)\.(\d\d)\.(\d{4})/.exec(a)).filter((m) => m !== null).map((m) => `${m[3]}-${m[2]}-${m[1]}`);
    if (days.length) return days.sort().at(-1);
  }
  return undefined;
}
const articleRange = (b: Bank, id: number, article: string): { from: number; to: number } | undefined => {
  const paragraphs = b.paragraphs(id);
  return unitRange(outline(paragraphs), paragraphs.length, 'article', article);
};
/** Lines under a heading that may say which law brought the article in. */
const LINES_OF_ORIGIN = 4;
/** "Федеральным законом от 04.03.2022 N 31-ФЗ": the law that added the article. */
function broughtInBy(b: Bank, id: number, article: string): string {
  const range = articleRange(b, id, article);
  const note = range && b.paragraphs(id).slice(range.from, range.from + LINES_OF_ORIGIN).find((p) => /^\s*\(.{0,40}введен/iu.test(p));
  const act = note && /введен\p{L}*\s+(.{0,80}?от \d\d\.\d\d\.\d{4} N [^\s,;)]+)/iu.exec(note)?.[1];
  return act ? `: it was added by ${act}` : '';
}

/** What the card says of an edition whose parts took effect later than its first day, when the day asked about is before that. */
function startsLater(b: Bank, e: EditionChain['editions'][number], day?: string): string {
  if (!e.from || !e.partialFrom || e.partialFrom <= e.from || (day && day >= e.partialFrom)) return '';
  const said = /^<\*>\s*(?:Внимание!\s*)?([^\n]{20,})/mu.exec(b.card(e.id).notes ?? '')?.[1];
  return `. MIND: ${e.from} is the first day of a part of this text only, the rest took effect on ${e.partialFrom} or later${said ? `: "${said.slice(0, 320)}${said.length > 320 ? '…' : ''}"` : '; the card has the note of the editors'}`;
}

/** Editions of one date named at most. */
const EDITIONS_OF_A_DAY = 12;
/** The act or article people call so ("пдд", "ст 81 тк рф"), in the edition in force today, and which one a past day needs. */
function namedAct(base: Base, targets: Bank[], text: string): Record<string, unknown> | undefined {
  const past = pastTime(text);
  const without = (): Record<string, unknown> | undefined => past && past.words.length > 1 ? namedToday(base, targets, past.words) : undefined;
  const out = (past?.amended && (past.law || BY_A_LAW.test(datesInFigures(text.toLowerCase()))) ? without() : undefined) ?? namedToday(base, targets, text) ?? without() ?? namedWithItsDate(base, targets, text);
  if (!out || out.acts) return out;
  const b = targets.find((t) => t.name === out.bank);
  // "закон о федеральном бюджете на 2025 год": there is such a law for every year.
  const year = b?.name === 'LAW' ? yearInName(b.card(Number(out.id)).title ?? '') : undefined;
  const wanted = year ? [...datesInFigures(text.toLowerCase()).matchAll(/(?<![\d.\/-]|\d )((?:19|20)\d\d)(?![\d.\/-])/gu)].map((m) => m[1]) : [];
  if (b && wanted.length === 1 && wanted[0] !== year) {
    const id = ofAnotherYear(b, b.card(Number(out.id)).title ?? '', wanted[0]);
    const own = id === undefined ? undefined : placeOfAct(targets, text, { bank: b.name, id, label: 0, name: b.card(id).title ?? '' })?.answer;
    return own ?? (b.card(Number(out.id)).title?.includes(wanted[0]) ? { ...out, note: [out.note, `no act for ${wanted[0]} itself is in the database: this one, for ${year}, has ${wanted[0]} in its plan period`].filter(Boolean).join('; ') } : undefined);
  }
  if (!past || (year && !past.day)) return out;
  // "41-П Конституционного Суда 2021": the year is that of the act itself.
  if (b && !past.day && past.year && b.card(Number(out.id)).date?.startsWith(past.year)) return out;
  const adoptedOn = (b && b.card(Number(out.id)).date) || '';
  /** The act of the same name that was there before this one: of that very year, else the last one adopted by then. */
  const namesake = (by: string): Record<string, unknown> | undefined => {
    const name = /"([^"]+)"/.exec(b?.card(Number(out.id)).title ?? '')?.[1];
    if (!b || !name || !LAW_BANKS.has(b.name)) return undefined;
    const dateOf = (id: number): string => b.card(id).date ?? '';
    const own = past.words.replace(/(?<!\p{L})(?:ст|п|ч)(?:ать\p{L}*|ункт\p{L}*|аст\p{L}*)?\.?\s*\d[\d.-]*/giu, ' ').replace(/^\s*(?:федеральн\p{L}+\s+)?закон\p{L}*\s*/iu, '').trim();
    const called = [...new Set([...calledSo(b, `закон ${name}`, by), ...(own ? calledSo(b, `закон ${own}`, by) : [])])];
    const article = /(?<!\p{L})ст(?:ать\p{L}*|\.)?\s*(\d+(?:[.-]\d+)*)/iu.exec(past.words)?.[1];
    const [id] = called.filter((n) => dateOf(n) && dateOf(n) < adoptedOn && dateOf(n) <= by).sort((x, y) => dateOf(y).localeCompare(dateOf(x)));
    return id === undefined ? undefined : placeOfAct(targets, text, { bank: b.name, id, label: 0, name: b.card(id).title ?? '', ...(article ? { article } : {}) })?.answer;
  };
  if (b && !past.day && past.year && adoptedOn && adoptedOn.slice(0, 4) > past.year) {
    const earlier = namesake(`${past.year}-12-31`);
    const own = earlier && lib.findBank(String(earlier.bank))?.bank.card(Number(earlier.id)).date?.startsWith(past.year);
    const today_is = { id: out.id, link: brief(b, Number(out.id)).link };
    if (own) return { ...earlier, act_of_today: today_is, note: [earlier.note, `this is the act of ${past.year}, its last edition: editions with on_date gives the text of a day. Today the act of this name is act_of_today, of ${adoptedOn}`].filter(Boolean).join('; ') };
    return { ...out, ...(earlier ? { earlier_act: { id: earlier.id, link: earlier.link } } : {}), note: [out.note, `in ${past.year} this act did not exist: it was adopted on ${adoptedOn}. ${earlier ? 'earlier_act has the same name and was there before' : 'What was in force before is another act'}`].filter(Boolean).join('; ') };
  }
  let then: Record<string, unknown> | undefined;
  let unread = false;
  /** An edition may begin with a few of its parts: the first part of the Civil Code did with one chapter. */
  let starts = '';
  const said = (note: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ ...out, ...more, note: [out.note, note].filter(Boolean).join('; ') });
  if (past.impossible) return said(`there is no such day as ${past.impossible}: this is the edition in force today`);
  const linked = (e: { id: number; from: string | null; to: string | null }): Record<string, unknown> => ({ id: e.id, link: brief(b!, e.id).link, ...(e.from ? { valid_from: e.from } : {}), ...(e.to ? { valid_to: e.to } : {}) });
  try {
    const asked = /(?<!\p{L})ст(?:ать\p{L}*|\.)?\s*(\d+(?:[.-]\d+)*)/iu.exec(past.words)?.[1];
    const article = b && asked ? articleOf(b, Number(out.id), out.paragraph) ?? asked : undefined;
    if (b && past.law && !past.day) {
      const day = dayOfLaw(b, Number(out.id), article, past.law);
      if (!day) return said(`this is the edition in force today, and its notes name no act N ${past.law}${article ? ` at article ${article}` : ''}: check the number, or give the date of that law`);
      past.day = day;
    }
    const chain = b ? editions(b, Number(out.id), past.day) : undefined;
    const has = (id: number): boolean => !article || !!articleRange(b!, id, article);
    const missing = (when: string): string => `${when} the act had no article ${article}${has(Number(out.id)) ? broughtInBy(b!, Number(out.id), article!) : ''}. Do not look for its text there${has(Number(out.id)) ? '; this is the article in force today' : ''}`;
    // The first editions of an old act may be missing: the day of the act itself is on its card.
    const earliest = chain?.editions.map((e) => e.editionDate).filter((d): d is string => !!d).sort()[0];
    const adopted = (b && b.card(Number(out.id)).date) || earliest;
    const lacking = !!earliest && !!adopted && earliest > adopted;
    if (chain && past.original) {
      const first = bySuccession(chain.editions)[0];
      if (lacking) return said(`the first edition, of ${adopted}, is not in the database: the earliest one here is${first.id === out.id ? ' this one' : ' earliest_edition'}, of ${earliest}`, first.id === out.id ? {} : { earliest_edition: linked(first) });
      if (first.id !== out.id && !has(first.id)) return said(`${missing('in its first edition')}; editions with article="${article}" gives the first text of the article`);
      return first.id === out.id ? said('this is its first edition') : said(`this is the edition in force today: the first one is original_edition, read the text there${startsLater(b!, first)}`, { original_edition: linked(first) });
    }
    if (chain && past.day && adopted && past.day < adopted) return said(`on ${past.day} this act did not exist: it was adopted on ${adopted}. This is the edition in force today; what was in force before is another act${namesake(past.day) ? ': earlier_act has the same name' : ''}`, namesake(past.day) ? { earlier_act: { id: namesake(past.day)!.id, link: namesake(past.day)!.link } } : {});
    if (chain && past.day && lacking && past.day < earliest!) {
      const first = bySuccession(chain.editions)[0];
      return said(`the database has no edition of this act for ${past.day}: it was adopted on ${adopted}, but the earliest edition here is of ${earliest}. This is ${first.id === out.id ? 'that one' : 'the last edition; earliest_edition is the nearest to that day'}, its text may differ from the one of that day`, first.id === out.id ? {} : { earliest_edition: linked(first) });
    }
    if (article && past.amended && chain && past.day) {
      // The amendments of one law take effect one after another: the edition of its date may have the article unchanged.
      const found = changedBy(b!, chain, article, past.day, past.law);
      unread = !!found?.unread;
      const more = `parts of one law may take effect at different times: editions with article="${article}" lists every change`;
      if (found?.others) return said(`this is the edition in force today. Article ${article} names no act N ${past.law} of ${past.day}: on that day it was changed by the act ${found.others.join(' and ')}, whose change is in edition_with_another_change. See which law is meant; ${more}`, { edition_with_another_change: linked(found.edition!) });
      const changed = found?.edition;
      const which = past.law ? `the act N ${past.law} of ${past.day}` : `an act of ${past.day}`;
      if (changed) return said(`${changed.id === out.id ? `this edition, in force today, is the first` : 'this is the edition in force today: edition_with_the_change is the first'} in which article ${article} names ${which} among those that changed it${changed.id === out.id ? '' : ', read the article there'}; ${more}`, changed.id === out.id ? {} : { edition_with_the_change: linked(changed) });
    }
    // "в редакции от 28.06.2014" is the name of the edition: the date of the act that made it, which took effect later.
    const named = past.amended && past.day ? (chain?.editions ?? []).filter((e) => e.editionDate === past.day) : [];
    named.sort((x, y) => (x.from ?? '').localeCompare(y.from ?? ''));
    if (named.some((e) => e.id === out.id)) return out;
    if (named.length && !has(named.at(-1)!.id)) return said(missing(`with the amendments of ${past.day}`));
    if (named.length) {
      return {
        ...out,
        editions_of_that_date: named.slice(-EDITIONS_OF_A_DAY).map((e) => ({ id: e.id, ...(e === named.at(-1) ? { link: brief(b!, e.id).link } : {}), ...(e.from ? { valid_from: e.from } : {}), ...(e.to ? { valid_to: e.to } : {}) })),
        note: [out.note, `this is the edition in force today: the one asked for, with the amendments of ${past.day}, is in editions_of_that_date${named.length > 1 ? ' (several, as its amendments took effect one after another: an article may have changed in a later one only, valid_from and valid_to tell which one a day needs)' : ''}${article ? `; article ${article} names no act of that day in its notes${unread ? ` (those of today's edition and of the first ${EDITIONS_READ} since that day were read)` : ''}: it may not have been changed by it` : ''}, read ${article ? 'the article' : 'it'} there${named.every((e) => e.from === past.day) ? '' : `; it was not in force on ${past.day} itself unless valid_from says so`}`].filter(Boolean).join('; '),
      };
    }
    const id = past.day ? chain?.inForceId : undefined;
    // "в марте 2019": the act may have changed before the month was out.
    const later = b && id && past.until ? editions(b, id, past.until).inForceId : undefined;
    const lines = (of: number): string => {
      const range = article ? articleRange(b!, of, article) : undefined;
      return range ? b!.paragraphs(of).slice(range.from, range.to).join('\n') : '';
    };
    const during = later && later !== id && !(article && has(later) && has(id!) && lines(later) === lines(id!)) && has(later) ? brief(b!, later) : undefined;
    const also = during ? { edition_at_the_end_of_the_month: { id: during.id, link: during.link } } : {};
    const changedThen = during ? `; ${article ? `article ${article}` : 'the act'} changed within that month: edition_at_the_end_of_the_month is the one in force on ${past.until}, see which day is meant` : '';
    if (id && !has(id)) return said(`${missing(`on ${past.day}`)}${changedThen}`, also);
    if (id === out.id) return past.day! > today() ? said(`by what is adopted so far this edition is in force on ${past.day} too`) : out;
    if (id && during) return said(`this is the edition in force today: on ${past.day} that of edition_on_the_date was, read ${article ? 'the article' : 'it'} there${changedThen}`, { edition_on_the_date: { id, link: brief(b!, id).link }, ...also });
    if (id) {
      then = brief(b!, id);
      starts = startsLater(b!, chain!.editions.find((e) => e.id === id)!, past.day);
    }
  } catch {
    // the chain cannot be read: the note says how to ask for it
  }
  const note = past.day && past.day > today() ? `this is the edition in force today: ${then ? `for ${past.day} amendments are adopted already, read edition_on_the_date` : `no known edition covers ${past.day}`}` : then ? `${past.amended ? `no edition is dated ${past.day}; ` : ''}this is the edition in force today: on ${past.day} that of edition_on_the_date was, read the article there${starts}` : `this is the edition in force today: for ${past.day ?? past.year} take the id editions gives with on_date`;
  return { ...out, ...(then ? { edition_on_the_date: { id: then.id, ...(then.link ? { link: then.link } : { title: then.title }) } } : {}), note: [out.note, note].filter(Boolean).join('; ') };
}

/** "Закон о защите прав потребителей от 07.02.1992 ст. 18": named with its date and no number; the date has to be that of the act found. */
function namedWithItsDate(base: Base, targets: Bank[], text: string): Record<string, unknown> | undefined {
  const figures = datesInFigures(text);
  const date = /\s+от\s+(\d\d)[. ](\d\d)[. ](\d{4})(?!\d)(?:\s*г(?:\.|ода))?/iu.exec(figures);
  if (!date || DATE_AND_NUMBER.test(figures.toLowerCase())) return undefined;
  const out = namedToday(base, targets, figures.replace(date[0], ' '));
  const title = out?.id === undefined ? undefined : lib.findBank(String(out.bank))?.bank.card(Number(out.id)).title;
  return title?.includes(`от ${date[1]}.${date[2]}.${date[3]}`) ? out : undefined;
}

function namedToday(base: Base, targets: Bank[], text: string): Record<string, unknown> | undefined {
  if (lib.updating(base)) return undefined;
  const names = actNamesOf(base.baseDir);
  const actsIn = (words: string): NamedAct[] => {
    // With a date and a number one act is meant, in force or not, and no other.
    const exact = DATE_AND_NUMBER.test(datesInFigures(words.toLowerCase()));
    const dated = exact ? actsByNumber(targets, words) : [];
    if (dated.length) return dated;
    const rulings = constitutional(targets, words);
    if (rulings.length) return rulings;
    const known = names && actNamed(names, words);
    if (known && !(exact && /(?<!\p{L})пленум/iu.test(words))) return [bySubject(targets, words, known) ?? known];
    const law = known ? undefined : bySubject(targets, words);
    if (law) return [law];
    const regional = regionalActs(targets, words);
    return regional.length ? regional : actsByNumber(targets, words);
  };
  // The annex goes first: an act by its number is found without it too.
  const inPlace = (words: string): NamedAct[] => {
    const place = placeWords(words);
    if (!place) return [];
    const { rest, ...where } = place;
    return actsIn(rest).map((a) => ({ ...a, ...where }));
  };
  const found = (words: string): NamedAct[] => {
    const place = /приложени|^\s*(?:п\S*\s*\d+\s+)?примечани\S*\s*\d/iu.test(words) ? inPlace(words) : [];
    if (place.length) return place;
    const plain = actsIn(words);
    return plain.length ? plain : inPlace(words);
  };
  const plain = found(text);
  const without = plain.length ? undefined : withoutFigures(text);
  const acts = without ? found(without) : plain;
  const answer = answerOf(targets, text, acts);
  // "глава 61 ГК РФ" is in the third part of the code.
  if (answer?.missing && names) {
    for (const part of otherParts(names, acts[0])) {
      const other = placeOfAct(targets, text, { ...part, article: acts[0].article, unit: acts[0].unit, unmatched: acts[0].unmatched });
      if (other && !other.missing) return other.answer;
    }
  }
  // "115-ФЗ ст. 13.3": of the laws with this number the one that has the article.
  const gone = answer && !answer.missing && acts.length === 1 && GONE_ARTICLE.test(String(answer.answer.place ?? '')) ? /(?<!\p{L})ст(?:ать\p{L}*|\.)?\s*(\d+(?:[.-]\d+)*)/iu.exec(text)?.[1] : undefined;
  const other = answer && (gone || (answer.missing && acts.length === 1 && acts[0].article)) ? withTheArticle(targets, text, answer.answer, { ...acts[0], article: acts[0].article ?? gone }, !!gone) : undefined;
  if (other) return other;
  if (!answer) return undefined;
  return { ...answer.answer, ...sameNumber(text, answer.answer), ...othersWithNumber(targets, text, answer.answer), ...nameDiffers(targets, text, answer.answer) };
}

/** Rulings of the Constitutional Court shown for a choice: it numbers them anew every year. */
const RULINGS_TO_CHOOSE = 8;
/** "постановление Конституционного Суда 41-П", with the year or the subject when they are given; the newest first. */
function constitutional(targets: Bank[], text: string): NamedAct[] {
  const figures = datesInFigures(text.toLowerCase());
  const number = /(?<![\p{L}\d\/-])(\d{1,2})\s?-\s?п(?!\p{L})/u.exec(figures)?.[1];
  const b = targets.find((t) => t.name === 'LAW');
  if (!number || !b || waitsForTables(b) || !/конституционн\p{L}+ суд|(?<!\p{L})кс(?!\p{L})/u.test(figures)) return [];
  const { dates, hidden, nonCurrent } = indexOf(b).requisites();
  const year = /(?<!\d)((?:19|20)\d\d)(?!\d)/.exec(figures)?.[1];
  const day = /(?<!\d)(\d\d)[. ](\d\d)[. ](\d{4})(?!\d)/.exec(figures);
  const all = [...indexOf(b).numberIds(`${number}-П`)]
    .filter((id) => !hidden.has(id) && !nonCurrent.has(id))
    .filter((id) => (day ? unpackDate(dates[id]) === `${day[3]}-${day[2]}-${day[1]}` : !year || unpackDate(dates[id])?.startsWith(year)))
    .map((id): NamedAct => ({ bank: b.name, id, label: 0, name: (b.card(id).title ?? '').replace(/^[<"]/, '') }))
    .filter((a) => /^Постановление Конституционного/i.test(a.name))
    .sort((x, y) => (dates[y.id] ?? 0) - (dates[x.id] ?? 0));
  const about = [...new Set(figures.match(/\p{L}{5,}/gu) ?? [])].filter((w) => !/^(?:постановл|конституц|росси|федерац|пункт|стать|абзац|года?$)/u.test(w)).map((w) => w.slice(0, Math.max(5, w.length - 3)));
  const fits = all.map((a) => about.filter((w) => a.name.toLowerCase().includes(w)).length);
  const most = Math.max(0, ...fits);
  return (most ? all.filter((_, i) => fits[i] === most) : all).slice(0, RULINGS_TO_CHOOSE);
}

const DATE_AND_NUMBER = /(?<!\d)\d\d[. ]\d\d[. ]\d{4}(?!\d).*(?:(?<!\p{L})n|№)\s*\d/u;
/** Most references checked in one call. */
const REFERENCES = 20;
/** "ст. 13.3 закона 273-ФЗ; Инструкция ... N 181-И": a list of references to acts, each of them a line or between ";". */
function referencesIn(query: string): string[] {
  if (/[|*?]/.test(query)) return [];
  // Headings of the list ("Нормативные ссылки:") are no references.
  const commas = /,\s*(?=(?:(?:ч|п|пп)\.?\s*[\d.]+\s*)*ст(?:атья|\.)?\s*\d)/iu;
  // "ст. 124 ТК РФ, ст. 217 НК РФ": every item with its own act; "ст. 15, ст. 1064 ГК РФ" is another thing.
  const own = /[;\n]/.test(query) ? [] : query.split(commas);
  const listed = own.length > 1 && own.every((p) => /(?<!\p{L})(?:[гтнужсз]к|коап|апк|гпк|упк|кас|закона?|\d-фз)(?!\p{L})/iu.test(p) && p.length <= 80);
  const parts = (listed ? own : query.split(/[;\n]+/)).map((p) => p.replace(/^\s*(?:\d{1,2}[.)]|[-–—•])\s+/, '').trim()).filter((p) => p.length > 3 && !/:$/.test(p));
  const named = (p: string): boolean => /^(?:"|«)?(?:федеральн\p{L}+ (?:конституционн\p{L}+ )?закон|закон|конституци|(?:\p{L}+(?:ый|ого|ой) )(?:процессуальн\p{L}+ )?кодекс|(?:[гтнужсз]к|коап|апк|гпк|упк|кас) рф$)/iu.test(p);
  const isReference = (p: string): boolean => named(p) || /\d/.test(p) && /(?<!\p{L})(?:фкз|санпин|снип|сп|пп|гост|тр (?:тс|еаэс)|пдд|правил\p{L}*|конституци\p{L}*|ст(?:ать\p{L}*)?|закон\p{L}*|фз|кодекс\p{L}*|[гтнужсз]к|коап|апк|гпк|упк|кас|приказ\p{L}*|постановлен\p{L}*|указ\p{L}*|распоряжен\p{L}*|инструкци\p{L}*|положени\p{L}*|пленум\p{L}*|решени\p{L}*|письм\p{L}*)(?!\p{L})/iu.test(p);
  // One item that is no reference is told so; a question that names an article or two is none of it.
  const references = parts.filter(isReference).length;
  const all = parts.length > 1 ? (references > 1 && references * 2 >= parts.length && parts.every((p) => p.length <= 300) ? parts : []) : parts;
  const each = all.flatMap(eachArticle);
  return parts.length > 1 || each.length > 1 ? each : [];
}

/** "ст. 81, 193 ТК РФ" and "ст. ст. 13.11 и 19.7 КоАП" are two references. */
const ARTICLES = /^\s*(?:ст(?:ать\p{L}*|\.)?\s*){1,2}(\d+(?:[.-]\d+)*(?:(?:\s*,\s*|\s+и\s+|\s*,\s*и\s+)\d+(?:[.-]\d+)*)+)\s+(?=\p{L})(.{2,300})$/isu;
function eachArticle(reference: string): string[] {
  const m = ARTICLES.exec(reference);
  if (!m || !/^(?:федеральн|закон|фз|[гтнужсз]к|коап|апк|гпк|упк|кас|\p{L}+(?:ого|ый) кодекс|конституци)/iu.test(m[2])) return [reference];
  return m[1].split(/\s*,\s*(?:и\s+)?|\s+и\s+/).map((n) => `ст. ${n} ${m[2]}`);
}

/** Each reference of a list with the act and the place it names; no search by words. */
function checkedReferences(base: Base, references: string[]): Record<string, unknown> {
  const targets = base.installedBanks().filter((b) => !b.problem());
  const until = performance.now() + HINT_TIME * 3;
  return {
    server_version: SERVER_VERSION,
    current_as_of: baseCurrentAsOf(base) ?? undefined,
    note: 'A list of references: each was looked up as named, nothing was searched by words. place = the heading there: compare it with what the reference is cited for; status and validity_note = no longer in force or not applied',
    ...(references.length > REFERENCES ? { not_checked: `only the first ${REFERENCES} of ${references.length} were looked up: ask for the rest again` } : {}),
    references: references.slice(0, REFERENCES).map((reference) => {
      if (performance.now() > until) return { reference, not_checked: 'no time: ask for it again' };
      const act = withRepealedRules(targets, reference, namedAct(base, targets, reference.replace(/(?<!\p{L})Конституции(?=\s+(?:РФ|Росс)|\s*$)/iu, 'Конституция')) ?? byNumberAlone(targets, reference) ?? noLongerInForce(targets, reference));
      return { reference, ...(act ?? { not_found: 'not recognised: search with number and date_from = date_to, or title. That is no proof that there is no such act' }) };
    }),
  };
}

/** "Положение Банка России от 20.04.2021 N 757-П", "ФКЗ от 21.07.1994 N 1-ФКЗ": whatever kind of act, its number and day tell it. */
function byNumberAlone(targets: Bank[], text: string): Record<string, unknown> | undefined {
  const figures = datesInFigures(text.toLowerCase());
  const [, day, month, year] = /(?<!\d)(\d\d)[. ](\d\d)[. ](\d{4})(?!\d)/.exec(figures) ?? [];
  const number = /(?:(?<!\p{L})n|№)\s*(\d[^\s,;:"»)]*)/iu.exec(figures.replace(/(?<!\d)\d\d[. ]\d\d[. ]\d{4}(?!\d)/g, ' '))?.[1];
  const b = targets.find((t) => t.name === 'LAW');
  if (!b || !number || !year || waitsForTables(b)) return undefined;
  const { dates, hidden, nonCurrent } = indexOf(b).requisites();
  const wanted = packDate(`${year}-${month}-${day}`);
  const ids = [...indexOf(b).numberIds(number)].filter((id) => dates[id] === wanted && !hidden.has(id) && !nonCurrent.has(id));
  const article = /(?<!\p{L})ст(?:ать\p{L}*|\.)?\s*(\d+(?:[.-]\d+)*)/iu.exec(text)?.[1];
  const point = article ? undefined : /^\s*п(?:ункт\p{L}*)?\.?\s*(\d+(?:\.\d+)*(?:\(\d+\))?)/iu.exec(text)?.[1];
  const acts = ids.map((id): NamedAct => ({ bank: b.name, id, label: 0, name: b.card(id).title ?? '', ...(article ? { article } : {}), ...(point ? { point } : {}) }));
  return acts.length && acts.length <= TO_CHOOSE ? answerOf(targets, text, acts)?.answer : undefined;
}

/** «бюджет Московской области на 2026 год», «прожиточный минимум в Москве»: the act of that year, or of the year of the database. */
function yearlyAct(targets: Bank[], text: string): Record<string, unknown> | undefined {
  const asked = yearlyAsked(text);
  const b = asked && targets.find((t) => t.name === asked.act.bank);
  if (!asked || !b || waitsForTables(b)) return undefined;
  const now = b.snapshotDate()?.slice(0, 4);
  const year = asked.year ?? now;
  if (!year) return undefined;
  const titled = titledWith(b, asked.act.words).map((id) => ({ id, title: (b.card(id).title ?? '').replace(/\s+/g, ' ') }));
  const ofYear = (y: string): number | undefined => titled.find(({ title }) => asked.act.title(y).test(title))?.id;
  const answerOf = (id: number): Record<string, unknown> | undefined => placeOfAct([b], text, { bank: b.name, id, label: 0, name: b.card(id).title ?? '' })?.answer;
  const id = ofYear(year);
  if (id !== undefined) {
    const answer = answerOf(id);
    return answer && !asked.year ? { ...answer, note: [answer.note, `no year was named: this is the act for ${year}`].filter(Boolean).join('; ') } : answer;
  }
  const last = [Number(year) + 1, Number(year) - 1, Number(year) - 2].map(String).find((y) => ofYear(y) !== undefined);
  const answer = last && answerOf(ofYear(last)!);
  return answer ? { ...answer, note: [answer.note, `no act for ${year} is in the database: this one is for ${last}`].filter(Boolean).join('; ') } : undefined;
}

/** Years between two editions known by their dates alone after which one between them may be missing. */
const EDITIONS_APART = 1.5;
/** «УК РСФСР на 1 января 1995 года», «КЗоТ ст 33»: the code in the edition of that day, its last one when none is named. */
function codeOfRSFSR(targets: Bank[], b: Bank, name: string, article: string | undefined, past: ReturnType<typeof pastTime>): Record<string, unknown> | undefined {
  const last = oldCode(b, name);
  if (last === undefined) return undefined;
  const chain = editions(b, last, past?.day);
  const of = past?.day ? chain.inForceId : undefined;
  const id = of ?? last;
  const title = b.card(id).title ?? '';
  const answer = placeOfAct([b], name, { bank: b.name, id, label: 0, name: title, ...(article ? { article } : {}) }, true)?.answer;
  if (!answer) return undefined;
  const notes: string[] = [];
  const dates = chain.editions.map((e) => e.editionDate).filter((d): d is string => !!d).sort();
  if (past?.day && of) {
    notes.push(`the edition of ${past.day}`);
    const own = chain.editions.find((e) => e.id === of);
    const next = dates.find((d) => own?.editionDate && d > own.editionDate);
    if (chain.basis === 'edition date' && own?.editionDate && next && Date.parse(next) - Date.parse(own.editionDate) > EDITIONS_APART * 365 * 86_400_000)
      notes.push(`chosen by the dates of the editions: this one is of ${own.editionDate} and the next in the database of ${next}, an amendment between them may be missing here`);
  } else if (past?.day) notes.push(`the database has no edition for ${past.day}: the earliest one here is of ${dates[0]}, this is the last one`);
  else if (past?.year && !b.card(id).date?.startsWith(past.year)) notes.push(`this is its last edition: for the text of ${past.year} call editions with on_date, or name a day`);
  else notes.push('this is its last edition: name a day for the text of that time');
  return { ...answer, ...howItEnded(targets, b, last), note: [answer.note, ...notes].filter(Boolean).join('; ') };
}

/** Statuses of an act that is over, and of one that is yet to come or was changed in part. */
const LOST_FORCE = new Set([1, 33, 61]);
const GOES_ON = new Set([3, 37]);
/** «СП 2.4.3648-20», «закон о милиции», «КЗоТ ст 33»: known by the name, no longer in force; with the act that took its place. */
function noLongerInForce(targets: Bank[], text: string): Record<string, unknown> | undefined {
  if (/[*|]/.test(text)) return undefined;
  const b = targets.find((t) => t.name === 'LAW');
  if (!b || waitsForTables(b)) return undefined;
  const { dates, hidden, nonCurrent, notInForce } = indexOf(b).requisites();
  const past = pastTime(text);
  const article = /(?<!\p{L})ст(?:ать\p{L}*|\.)?\s*(\d+(?:[.-]\d+)*)/iu.exec(past?.words ?? text)?.[1];
  const code = oldCodeNamed(past?.words ?? text);
  if (code) return codeOfRSFSR(targets, b, code, article, past);
  const point = article ? undefined : /(?<!\p{L})п(?:ункт\p{L}*)?\.?\s*(\d+(?:\.\d+)*(?:\(\d+\))?)/iu.exec(text)?.[1];
  const rules = /(?<!\p{L})(СП|СанПиН|СНиП|ГН|ГОСТ(?: Р)?)\s*(?:N|№)?\s*(\d[\d.\/-]*\d)/iu.exec(text);
  // An act that waits for its day has a status too, and one changed in part goes on.
  const over = (id: number): boolean => {
    const code = b.card(id).statusCode ?? 0;
    return LOST_FORCE.has(code) || (notInForce.has(id) && !GOES_ON.has(code));
  };
  const waits = (id: number): boolean => b.card(id).statusCode === 3;
  let ids: number[] = [];
  if (rules) ids = [...new Set([rules[2], `${rules[1]} ${rules[2]}`].flatMap((n) => [...indexOf(b).numberIds(n)]))].filter((id) => !hidden.has(id) && !nonCurrent.has(id) && !/^[^\p{L}\d]*Изменени/iu.test(b.card(id).title ?? '') && !ABOUT_OTHERS.test(b.card(id).title ?? ''));
  else {
    const name = text.replace(/(?<!\p{L})(?:ст|п|ч)(?:ать\p{L}*|ункт\p{L}*|аст\p{L}*)?\.?\s*\d[\d.-]*/giu, ' ').replace(/(?<!\p{L})кзот(?:а|у|е|ом)?(?!\p{L})/iu, 'Кодекс законов о труде').replace(/\s+/g, ' ').trim();
    if (/^(?:федеральн\p{L}+ )?(?:закон|кодекс)\p{L}* /iu.test(name) && !/\d/.test(name)) ids = calledSo(b, name);
  }
  // One in force of the same name or number is the answer, and it was not recognised: nothing is said of the old one.
  if (!ids.length || !ids.every((id) => over(id) || waits(id))) return undefined;
  const id = ids.sort((x, y) => (dates[y] ?? 0) - (dates[x] ?? 0))[0];
  const answer = placeOfAct(targets, text, { bank: b.name, id, label: 0, name: b.card(id).title ?? '', ...(article ? { article } : {}), ...(point ? { point } : {}) })?.answer;
  if (!answer) return undefined;
  // Its status says that it is yet to come.
  return over(id) ? { ...answer, ...howItEnded(targets, b, id) } : answer;
}

/** Why the act is over, and the act that took its place. */
function howItEnded(targets: Bank[], b: Bank, id: number): { lost_force: string; ended_by?: unknown } {
  const card = b.card(id);
  const reason = [card.statusReason, ...(card.notes ?? '').split('\n')].find((l) => /утрат\p{L}+ силу.*(?:N|№)\s*\d/iu.test(l ?? '')) ?? '';
  const by = byNumberAlone(targets, /от \d\d\.\d\d\.\d{4} N \S+/.exec(reason)?.[0].replace(/[).,;]+$/, '') ?? '');
  return { lost_force: (reason || card.statusReason || STATUS_WORDS[card.statusCode ?? 0] || STATUS_WORDS[1]).trim().slice(0, 300), ...(by?.link ?? by?.title ? { ended_by: by!.link ?? by!.title } : {}) };
}

/** An act that only changes, repeals or ratifies others. */
const ABOUT_OTHERS = /"\s*Об? (?:внесении|признании|отмене|изменени|приостановлении|ратификации|денонсации|прекращении|присоединении)/i;
const SAME_SHOWN = 4;
/** "273-ФЗ", "Постановление Правительства РФ N 1119": without its date a number belongs to acts of many years. */
function othersWithNumber(targets: Bank[], text: string, answer: Record<string, unknown>): { same_number?: string[] } {
  const same = lawsOfNumber(targets, text, answer);
  if (!same.length) return {};
  const b = targets.find((t) => t.name === 'LAW')!;
  return { same_number: ['Other acts in force have this number too: is one of them meant?', ...same.slice(0, SAME_SHOWN).map((id) => String(brief(b, id).link ?? brief(b, id).title)), ...(same.length > SAME_SHOWN ? [`… ${same.length} in all`] : [])] };
}

const GONE_ARTICLE = / - утратил силу$|^Статья [\d.-]+\.? *Утратил[аи]? силу/iu;
/** The known law has no such article, or no longer: another one with the same number has. */
function withTheArticle(targets: Bank[], text: string, answer: Record<string, unknown>, act: NamedAct, gone = false): Record<string, unknown> | undefined {
  const own = [answer.link ?? answer.title].join();
  const found = lawsOfNumber(targets, text, answer)
    .map((id) => placeOfAct(targets, text, { ...act, id, label: 0, name: targets.find((t) => t.name === 'LAW')!.card(id).title ?? '' }))
    .filter((p) => p && !p.missing && !GONE_ARTICLE.test(String(p.answer.place ?? '')));
  if (!found.length) return undefined;
  const note = `several laws have this number: article ${act.article} ${gone ? 'lost its force in' : 'is not in'} the best known of them, ${own}`;
  return found.length === 1 ? { ...found[0]!.answer, note: [found[0]!.answer.note, note].filter(Boolean).join('; ') } : { acts: found.map((p) => p!.answer), note: `${note}. Choose by the title` };
}

/** The other acts in force of the same kind and number, unless the request tells which one is meant; the newest first. */
function lawsOfNumber(targets: Bank[], text: string, answer: Record<string, unknown>): number[] {
  if (answer.acts || answer.bank !== 'LAW' || DATE_AND_NUMBER.test(datesInFigures(text.toLowerCase())) || /(?:19|20)\d\d/.test(text)) return [];
  const b = targets.find((t) => t.name === 'LAW')!;
  if (waitsForTables(b)) return [];
  const own = b.card(Number(answer.id));
  const number = own.number[0];
  if (!number || !new RegExp(`(?<!\\d)${number.replace(/\D.*$/, '')}(?!\\d)`).test(text)) return [];
  // The name in the request tells the act: "закон 273-ФЗ об образовании".
  const words = phraseOf(text).split(' ').filter((w) => w.length >= 5 && !NO_SUBJECT.test(w) && !/^(?:правител|приказ|указ|распоряж|глава|примечан|прилож|мин|рос)/.test(w));
  if (words.some((w) => phraseOf(own.title).includes(w.slice(0, 5)))) return [];
  const body = /^[<"]*(.*?) от \d\d\.\d\d\.\d{4}/.exec(own.title)?.[1];
  const { dates, hidden, nonCurrent, notInForce } = indexOf(b).requisites();
  const ids = [...indexOf(b).numberIds(number)].filter((id) => id !== Number(answer.id) && !hidden.has(id) && !nonCurrent.has(id) && !notInForce.has(id));
  if (!body || ids.length > SAME_NUMBER) return [];
  return ids.sort((x, y) => (dates[y] ?? 0) - (dates[x] ?? 0)).filter((id) => {
    const title = b.card(id).title ?? '';
    return title.replace(/^[<"]+/, '').startsWith(`${body} от `) && !ABOUT_OTHERS.test(title);
  });
}

/** "N 403-ФЗ «О бухгалтерском учете»": the number of one act and the name of another. */
function nameDiffers(targets: Bank[], text: string, answer: Record<string, unknown>): { name_differs?: string } {
  const quoted = /[«“"]([^«»“”"]{6,})[»”"]/u.exec(text)?.[1];
  if (!quoted || answer.acts || !/\d/.test(text.replace(quoted, ''))) return {};
  const words = phraseOf(quoted).split(' ').filter((w) => w.length >= 4 && !/\d/.test(w));
  const holds = (title: string): number => {
    const has = phraseOf(title).split(' ');
    return words.filter((w) => has.some((t) => t.startsWith(w.slice(0, Math.max(4, w.length - 3))))).length / Math.max(1, words.length);
  };
  const b = lib.findBank(String(answer.bank))?.bank;
  if (words.length < 2 || !b || holds(b.card(Number(answer.id)).title) >= 0.6) return {};
  let right = '';
  const law = targets.find((t) => t.name === 'LAW');
  const [, day, month, year] = /(?<!\d)(\d\d)[. ](\d\d)[. ](\d{4})(?!\d)/.exec(datesInFigures(text.toLowerCase())) ?? [];
  if (law && year && !waitsForTables(law)) {
    const { dates, hidden, nonCurrent } = indexOf(law).requisites();
    const wanted = packDate(`${year}-${month}-${day}`);
    const ofDay: number[] = [];
    for (let id = 1; id < dates.length && ofDay.length < SAME_NUMBER; id++) if (dates[id] === wanted && !hidden.has(id) && !nonCurrent.has(id)) ofDay.push(id);
    const found = ofDay.map((id) => ({ id, title: law.card(id).title ?? '' })).filter(({ title }) => holds(title) >= 0.9 && !ABOUT_OTHERS.test(title));
    if (found.length === 1) right = `. An act of that day with this name: ${brief(law, found[0].id).link ?? found[0].title}`;
  }
  return { name_differs: `the act with this number has another name than the reference${right || ': check the number'}` };
}

/**
 * The rules an act approved may be repealed while the act itself, a list of amendments to others, stays in force: "Правила продажи",
 * ПП РФ N 2463. Under the heading of such an annex stands only the line that says so.
 */
function withRepealedRules(targets: Bank[], text: string, answer: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!answer || answer.acts || answer.bank !== 'LAW' || answer.article) return answer;
  const b = targets.find((t) => t.name === 'LAW')!;
  const paragraphs = b.paragraphs(Number(answer.id));
  const asked = phraseOf(text).split(' ').filter((w) => /^\p{L}{5,}$/u.test(w) && !/^(?:постан|правит|приказ|россий|федера)/.test(w)).map((w) => w.slice(0, 5));
  for (let i = 1; i < paragraphs.length; i++) {
    if (!/^\s*Утратил[аио]? силу/i.test(paragraphs[i])) continue;
    let at = i - 1;
    while (at > 0 && !paragraphs[at].trim()) at--;
    const heading: string[] = [];
    while (at >= 0 && /^[^\p{Ll}]*\p{Lu}{3}[^\p{Ll}]*$/u.test(paragraphs[at])) heading.unshift(paragraphs[at--].trim());
    const name = heading.join(' ');
    // A number alone means all that the act approved.
    if (!name || (asked.length ? !asked.every((w) => phraseOf(name).includes(w)) : !/^ПРАВИЛА|^ПОЛОЖЕНИЕ|^ПОРЯДОК/.test(name))) continue;
    const by = actsByNumber(targets, /[-–.]\s*([А-Я][^-–]*N \S+?)\.?\s*$/u.exec(paragraphs[i])?.[1] ?? '')[0];
    const bank = by && targets.find((t) => t.name === by.bank);
    return { ...answer, repealed_rules: `"${name.slice(0, 160)}" in this act: ${paragraphs[i].trim().slice(0, 200)} The act itself is in force only for the rest of it`, ...(bank ? { see_instead: brief(bank, by.id).link ?? brief(bank, by.id).title } : {}) };
  }
  return answer;
}

/** Whether a code in force has one of the words. */
function inCodes(law: Bank, words: string[]): boolean {
  const idx = indexOf(law);
  const { hidden, nonCurrent, notInForce } = idx.requisites();
  const codes = new Set(idx.values('kind').filter((k) => /^Кодекс$/iu.test(k.value.trim())).flatMap((k) => k.ids).filter((id) => !hidden.has(id) && !nonCurrent.has(id) && !notInForce.has(id)));
  return words.some((w) => {
    const key = encodeKey(fold(w).toUpperCase().replace(/Ё/g, 'Е'));
    if (!key) return false;
    const main = idx.words().lookup(key, false, (id) => codes.has(id));
    return (idx.delta()?.overlay(main, key, (id) => codes.has(id)) ?? main).ids.length > 0;
  });
}

/** A word in more titles of acts than this is one of the law itself. */
const TITLES_OF_A_KNOWN_WORD = 40;
const WORDS_EXPLAINED = 3;
const ACTS_FOR_A_WORD = 5;
const WORD_CHARS = 600;
/** What acts in force call the things that a request names in everyday words, by the editors' dictionary of terms. */
function termsOfLaw(law: Bank, query: string): Record<string, unknown>[] {
  const words = unknownToTitles(law, query, TITLES_OF_A_KNOWN_WORD);
  if (!words.length) return [];
  const { hidden, nonCurrent, notInForce } = indexOf(law).requisites();
  const out: Record<string, unknown>[] = [];
  const named = termsNamed(law, words);
  for (const word of new Set(named.map((n) => n.word))) {
    if (out.length >= WORDS_EXPLAINED) break;
    // Of all terms of the word the definition of the weightiest act; a statistics form explains its own lines.
    const own = named.filter((n) => n.word === word && !n.longer);
    if (!own.length) continue;
    const longer = named.filter((n) => n.word === word && n.longer);
    const inActs = (terms: typeof named): { id: number; name: string; title: string }[] => terms
      .flatMap(({ term }) => term.ids.filter((n) => !hidden.has(n) && !nonCurrent.has(n) && !notInForce.has(n)).map((id) => ({ id, name: term.name, title: law.card(id).title })))
      .filter(({ title }) => !isGlossary(title) && !/статистическ\p{L}+ наблюдени/iu.test(title))
      .sort((x, y) => actRank(x.title) - actRank(y.title) || y.id - x.id);
    const places = inActs(own);
    // «Майнинг» is a term of a policy paper, the law defines «Майнинг цифровых валют».
    if (places.length && actRank(places[0].title) > 2) places.unshift(...inActs(longer).filter(({ title }) => actRank(title) < 2).slice(0, 2));
    // «Брак» of an order about goods is not the marriage of the code: a word the codes use themselves needs no guide.
    if (places.length && actRank(places[0].title) > 2 && inCodes(law, [word, own[0].term.name])) continue;
    for (const { id, name, title } of places.slice(0, ACTS_FOR_A_WORD)) {
      const paragraphs = law.paragraphs(id);
      const at = definitionFor(paragraphs, name, name);
      if (at === undefined) continue;
      const url = urlOf(law, id, at);
      const text = paragraphs[at];
      out.push({ word, ...(longer.some((n) => n.term.name === name) ? { term: name } : {}), definition: text.length > WORD_CHARS ? `${text.slice(0, WORD_CHARS)} …` : text, ...(actRank(title) > 2 ? { of: 'this document only, which is no law or decree: an act may call the thing otherwise' } : {}), ...(url ? { link: markdownLink(title, url) } : { title }) });
      break;
    }
  }
  return out;
}

/** «О внесении изменений в Закон ...», not «Об обращении с животными и о внесении изменений ...». */
const ONLY_AMENDS = /^[^"<]*["<]О внесении (?:изменени|дополнени|поправ)/iu;
/** Conditions that name other papers than acts, or the banks themselves. */
const OF_OTHER_PAPERS = ['party', 'judge', 'first_court', 'dispute', 'outcome', 'overturned', 'title', 'number', 'all_editions'];
const BANKS_OF_ACTS = new Set(['LAW', 'BELAW', 'MLAW', 'MOB', 'SPB', 'EXP']);
/** A paragraph with this share of the words is on the subject. */
const CLOSE_TO_THE_RULE = 0.65;
/** The first results are worth a second place to look at. */
const SEE_ALSO_IN = 3;
const ACTS_NOTE = 'In none of the first acts do most of these words stand together: see whether they are on the subject at all, the governing act may be missing here. One subject per legal_query, in the words of a title («правила …», «порядок …»), or the act by title';
const LENINGRAD = /ленинградск\p{L}+ обл|областной закон|(?<!\p{L})ленобл/iu;
/** Results of each of two wordings when no limit was asked for. */
const EACH_WORDING = 8;
/** Calendars, digests and lists of drafts in the bank of the acts; the tables of rates and sums are kept. */
const NOT_AN_ACT = /^[<"]*(?:Правовой календарь|(?:Совместный |Примерный |Сводный )?план\p{L}* (?:законо|нормо)\p{L}+ |КонсультантПлюс:|Обзор(?!\p{L}* судебной)|Справочная информация:?\s*"?[^"]*Календар)/iu;
/** Bills: "959244-8". */
const BILL_NUMBER = /(?<![\p{L}\d-])\d{5,8}-[3-9](?![\d\/-])/u;
/** With these left alone the case itself is asked for. */
const COURT_WORDS = /(?<!\p{L})(?:суд\p{L}*|верховн\p{L}+|кассаци\p{L}+|апелляци\p{L}+|арбитражн\p{L}+|округа|акт\p{L}{0,2}|вс|рф|найди\p{L}*|покажи\p{L}*|что|почему|отказал\p{L}*|решил\p{L}*|чём|как\p{L}{0,3}|итог\p{L}*|текст\p{L}*|в|о|и)(?!\p{L})/giu;
/** "законопроект N 620-9": a short number is one of a bill only beside the word. */
const BILL_AFTER_ITS_NAME = /(?:законопроект|(?<!\p{L})проект\p{L}*\s+(?:федеральн\p{L}+\s+)?закон)\p{L}*\s+(?:(?:n|№|номер)\s*)?(\d{1,4}-[3-9])(?![\d\/-])/iu;
const BILL_WORDS = /(?<!\p{L})(?:(?:законо)?проект\p{L}*|закон\p{L}*|федеральн\p{L}+|принят\p{L}*|приняли|отклон\p{L}+|ли|о|об|стади\p{L}+|судьба|что|с|на|какой|какая|номер|n)(?!\p{L})|№/giu;
const BILL_NAMED = /(?<!\p{L})(?:законо)?проект/iu;
/** ГОСТ, СП and СНиП are in a bank of their own. */
const ABOUT_BUILDING = /(?<!\p{L})(?:гост|снип|сп \d|свод\p{L}* правил|строительн\p{L}+ (?:норм|правил)|нормы проектирован|застройк|противопожарн\p{L}+ расстоян|ограждени\p{L}* (?:\p{L}+ )?участк|высот\p{L}+ (?:забор|ограждени|потолк)|эвакуационн\p{L}+ (?:выход|пут)|пожарн\p{L}+ лестниц|пандус)/iu;
const CASES_SHOWN = 3;
const CASE_SHOWN = 6;
/** Other ways the cards may write the number of a case of the supreme court: with the suffix people leave out, or without it. */
function otherSpellings(number: string): string[] {
  const m = /^(\d{1,3}-\p{L}{2,4}\d\d-\d+)(-[КА]\d+)?$/u.exec(number);
  if (!m) return [];
  if (m[2]) return [m[1]];
  const arb = lib.findBank('ARB')?.bank;
  if (!arb || waitsForTables(arb)) return [];
  const suffixes = [...Array.from({ length: 10 }, (_, i) => `-К${i + 1}`), ...Array.from({ length: 5 }, (_, i) => `-А${i + 1}`)];
  return suffixes.map((s) => m[1] + s).filter((n) => indexOf(arb).numberIds(n).size);
}

/** Rulings of one case that are read for the one with the number in brackets. */
const RULINGS_READ = 400;
/** The ruling whose title has this very number, "(2)" included. */
function rulingNumbered(number: string): Record<string, unknown> | undefined {
  const arb = lib.findBank('ARB')?.bank;
  if (!arb || waitsForTables(arb)) return undefined;
  const { hidden } = indexOf(arb).requisites();
  const ids = [...indexOf(arb).numberIds(number.replace(/\(\d+\)$/, ''))].filter((id) => !hidden.has(id)).slice(0, RULINGS_READ);
  const id = ids.find((n) => arb.card(n).title.replace(/\s+(?=\()/g, '').includes(number));
  return id === undefined ? undefined : brief(arb, id);
}

/** Building rules shown beside the acts. */
const STANDARDS = 2;
/** Of the first ones found. */
const STANDARDS_READ = 12;
/** «СНиП 30-02-97*», «СП 30-102-99», «ВСН 57-88(р)»: building rules numbered before 2010, the year in two figures. */
const OLD_RULES = /^[^\p{L}\d]*(СНиП|СП|СН|ВСН|МДС|РСН)\s+([\d.IVX]+(?:-[\d.]+)*-(\d\d))(?!\d)/u;
/** Old rules in the database as in force: the newer ones made of them, when a title names them. */
function oldRules(bank: Bank, id: number, title: string): { newer_rules?: string; old_rules?: string } {
  const [, kind, number, yy] = OLD_RULES.exec(title) ?? [];
  if (!number) return {};
  const year = Number(yy) > 30 ? 1900 + Number(yy) : 2000 + Number(yy);
  const { hidden, nonCurrent, notInForce } = indexOf(bank).requisites();
  const newer = [...indexOf(bank).numberIds(number)]
    .filter((n) => n !== id && !hidden.has(n) && !nonCurrent.has(n) && !notInForce.has(n))
    .filter((n) => ((t) => /^[^\p{L}\d]*СП \d+\.13330/u.test(t) && t.includes(`${kind} ${number}`))(bank.card(n).title ?? ''))
    .sort((x, y) => y - x)[0];
  if (newer !== undefined) return { newer_rules: `${brief(bank, newer).link}: made of these rules, take the requirements from there` };
  return { old_rules: `rules of ${year}, no title in the database names newer ones made of them: look for a СП on the same subject before relying on them` };
}
const IS_A_STANDARD = /^[^\p{L}\d]*(?:(?:СП|СНиП|СН|ВСН|ТСН|НПБ|ППБ|СанПиН|РСН)(?!\p{L})|Свод правил)|"(?:СП|СНиП) \d|свода правил/u;
const STANDARDS_NOTE = 'building rules and standards with these words (bank STR): for sizes, distances, structures and materials the rule is there; otherwise leave them out';
const ONE_WORD = 'legal_query is one or two words: many acts merely mention them. Name the subject and what is asked of it, in the words of a title or of an article';
/** Amounts and periods: a question has them, the article may write them otherwise or not at all. */
const AMOUNT = /(?<!\p{L})(?:\d[\d.,]*|один|одна|два|две|три|четыре|пять|шесть|семь|восемь|девять|десять|(?:две|три|четыр|пят|шест|сем|восем|девят)\p{L}*(?:надцат|десят|сот|ст)\p{L}*|двадцат\p{L}*|тридцат\p{L}*|сорок|девяносто|сто|тысяч\p{L}*|миллион\p{L}*|процент\p{L}*|рубл\p{L}*|сут(?:ки|ок)|дн(?:ей|я)|месяц\p{L}*|метр\p{L}*)(?!\p{L})/giu;
/** Searches made with a word left out, the time for them, and acts shown of what they find. */
const FEWER_TRIED = 7;
const FEWER_TIME = 6_000;
const FEWER_SHOWN = 3;
/** Without one word something is always found: an act counts that comes without this one and without that one. */
const AGREEING = 2;
/** Of the first acts none is on the subject: the governing one may lack a single word of the question. */
async function withFewerWords(legal: string, conditions: Record<string, unknown>, listed: Record<string, unknown>[]): Promise<Record<string, unknown> | undefined> {
  if (/[|*"()«]/.test(legal)) return undefined;
  const until = performance.now() + FEWER_TIME;
  const words = legal.split(/\s+/).filter(Boolean);
  const long = (w: string): boolean => /\p{L}{4,}/u.test(w);
  const bare = legal.replace(AMOUNT, ' ').replace(/\s+/g, ' ').trim();
  const tries = bare !== legal && bare.split(' ').filter(long).length > 1 ? [bare] : [];
  const sure = tries.length;
  const stems = words.filter(long).map((w) => w.toLowerCase().replace(/ё/g, 'е').slice(0, Math.max(4, w.length - 3)));
  // Half of the words in the title: the act on the subject, whatever word it lacks.
  const isCalled = (act: Record<string, unknown>): boolean => {
    const title = String(act.title ?? act.link ?? '').toLowerCase().replace(/ё/g, 'е');
    return stems.filter((s) => title.includes(s)).length * 2 >= stems.length;
  };
  if (words.filter(long).length >= 4) tries.push(...words.filter(long).reverse().slice(0, FEWER_TRIED).map((w) => words.filter((x) => x !== w).join(' ')));
  const seen = new Set(listed.slice(0, FEWER_SHOWN).map((r) => `${r.bank}/${r.id}`));
  const found = new Map<string, { act: Record<string, unknown>; points: number; times: number }>();
  for (const [k, query] of tries.entries()) {
    // Without the amounts the act was found: the words are all to the point.
    if (performance.now() > until || (k === 1 && tries[0] === bare && found.size)) break;
    const answer = await runPart('search', { ...conditions, query, limit: FEWER_SHOWN, offset: 0 });
    if (answer.isError) continue;
    const { results } = JSON.parse(answer.content[0].text) as { results?: Record<string, unknown>[] };
    for (const [at, act] of (results ?? []).entries()) {
      const key = `${act.bank}/${act.id}`;
      if (!act.devoted || seen.has(key)) continue;
      const own = found.get(key) ?? { act, points: 0, times: 0 };
      own.points += FEWER_SHOWN - at;
      own.times += k < sure || isCalled(act) ? AGREEING : 1;
      found.set(key, own);
    }
  }
  const best = [...found.values()].filter((f) => f.times >= AGREEING).sort((x, y) => y.points - x.points).slice(0, FEWER_SHOWN).map(({ act }) => act);
  return best.length ? { note: 'acts on the subject that lack an amount or one of the words of legal_query: the governing one may be here', results: best } : undefined;
}

interface Cited {
  note: string;
  acts: { bank: string; id: number; cited_by: number; places?: string[] }[];
}
/** How much more of the question the article of the consultations has to hold than the one shown. */
const FITS_BETTER = 0.15;
const OTHER_ACTS = 'Consultations on similar questions refer to other acts than the first ones here: compare with acts_cited, either may be the governing one';
/** The norms of the consultations nearest to a question that came in the words of the law alone. */
function citedOnQuestion(text: string): Cited | undefined {
  const { base } = lib.findBank('LAW')!;
  const banks = base.installedBanks().filter((b) => ANSWER_BANKS.test(b.name) && indexOf(b).searchable && !waitsForTables(b));
  return citedByAnswers(similarTitles(banks, asTitlesSay(text), CITING).map((s) => ({ bank: s.bank.name, id: s.id })), [text]) as Cited | undefined;
}
/** The paragraphs of the article a paragraph stands in, its heading first. */
const ARTICLE_LINES = 120;
function articleAround(b: Bank, id: number, paragraph: number): string[] | undefined {
  const all = b.paragraphs(id);
  let from = paragraph;
  while (from >= 0 && !isArticleHeading(all[from] ?? '')) from--;
  if (from < 0) return undefined;
  let to = from + 1;
  while (to < all.length && to - from < ARTICLE_LINES && !isArticleHeading(all[to]) && !/^\s*(?:Глава|Раздел)\s/iu.test(all[to])) to++;
  return all.slice(from, to);
}
/** Which article each paragraph shown is of: the right act with a wrong article is seen at once. */
const ARTICLE_NAME = 110;
function withArticles(answer: Record<string, unknown>): void {
  for (const r of Array.isArray(answer.results) ? (answer.results as Record<string, unknown>[]) : []) {
    const b = BANKS_OF_ACTS.has(String(r.bank)) && r.paragraph !== undefined ? lib.findBank(String(r.bank))?.bank : undefined;
    const name = b && articleAround(b, Number(r.id), Number(r.paragraph))?.[0].trim();
    if (name && !String(r.snippet ?? '').startsWith(name.slice(0, 20))) r.article = name.length > ARTICLE_NAME ? `${name.slice(0, ARTICLE_NAME)}…` : name;
  }
}

/** The acts found by the words of the law are compared with those the consultations rest on. */
function besideCited(answer: Record<string, unknown>, cited: Cited, about: string[]): void {
  if (answer.references || !Array.isArray(answer.results)) return;
  const first = (answer.results as Record<string, unknown>[]).slice(0, SEE_ALSO_IN);
  const known = (r: Record<string, unknown>): Cited['acts'][number] | undefined => cited.acts.find((c) => c.bank === r.bank && c.id === r.id);
  const subjects = about.map(subjectOf).filter((s) => s.length > 1);
  const fits = (r: Record<string, unknown>, paragraph: unknown): number => {
    const b = lib.findBank(String(r.bank))?.bank;
    const range = b && paragraph !== undefined ? articleAround(b, Number(r.id), Number(paragraph)) : undefined;
    return range ? fitOf(subjects, range[0], range.slice(1).join('\n')) : 0;
  };
  for (const r of first) {
    // What one consultation mentions by the way (the fee of the court) corrects nothing.
    const act = known(r);
    const places = act && act.cited_by > 1 && cited.acts.indexOf(act) < 2 ? act.places : undefined;
    const bank = places && lib.findBank(String(r.bank))?.bank;
    if (!bank) continue;
    const at = places.map((p) => Number(/paragraph (\d+)$/.exec(p)?.[1]));
    const shown = articleOf(bank, Number(r.id), r.paragraph);
    if (!shown) continue;
    // The article shown is the one referred to, or the consultations name another.
    if (at.some((p) => articleOf(bank, Number(r.id), p) === shown)) delete r.see_also_article;
    else if (fits(r, at[0]) >= fits(r, r.paragraph) + FITS_BETTER) r.see_also_article = { paragraph: at[0], text: places[0].replace(/, paragraph \d+$/, '') };
  }
  const named = answer.named_act as { bank?: string; id?: number } | undefined;
  if (!answer.acts_note && !(named && known(named)) && cited.acts.some((c) => c.cited_by > 1) && !first.some(known)) {
    // The acts found may be the right ones and the consultations on another thing.
    const place = (c: Cited['acts'][number]): number | undefined => (c.places?.length ? Number(/paragraph (\d+)$/.exec(c.places[0])?.[1]) : undefined);
    const best = Math.max(...cited.acts.filter((c) => c.cited_by > 1).map((c) => fits({ ...c }, place(c))));
    if (best >= Math.max(0, ...first.map((r) => fits(r, r.paragraph)))) answer.acts_note = OTHER_ACTS;
  }
}

/** Names of the regions that have banks of their own, and of those around them. */
const ANY_REGION = /(?<!\p{L})(?:(?:московск|ленинградск)\p{L}+\s+обл\p{L}*|(?:подмосков|мособл|ленобл)\p{L}*|(?:г\.|город\p{L}*)?\s*(?:москв|московск|санкт-петербург|петербург|питер)\p{L}*|мск|спб)(?!\p{L})\.?/giu;
/** Acts of the user's own region that go before those found with the name of another. */
const OF_THE_REGION = 3;
/** Results when no limit was asked for, and beside an act that is the whole request. */
const RESULTS = 15;
const BESIDE_AN_ACT = 5;
/** A question in two wordings, that of the user and that of the law: two lists, for one search for both finds what neither does. */
async function searchBoth(a: Record<string, unknown>, lookUpCases = true): Promise<Content> {
  const { legal_query, ...own } = a;
  const legal = typeof legal_query === 'string' ? legal_query.trim() : '';
  // The number of a case among the words finds the papers that mention it so written: the case itself is found by its number.
  const asked = `${own.query ?? ''} ${legal}`;
  const numbers = !lookUpCases || own.number || own.title || /[|*]/.test(asked) ? [] : caseNumbers(asked);
  const { query: _, ...unworded } = own;
  const subject = besidesCase(`${own.query ?? ''} ${legal}`).replace(COURT_WORDS, ' ');
  if (numbers.length === 1 && !/\(\d+\)$/.test(numbers[0]) && !/[\p{L}\d]/u.test(subject)) {
    const found = await runPart('search', { ...unworded, number: numbers[0] });
    const answer = found.isError ? {} : (JSON.parse(found.content[0].text) as { total?: number });
    if (answer.total) return answer.total > 1 && !numbers[0].match(CASE_NUMBER) ? reply({ number_note: SAME_NUMBERS, ...answer }) : found;
  }
  if (numbers.length && !Number(own.offset ?? 0)) {
    const cases: Record<string, unknown>[] = [];
    const missing: string[] = [];
    const lookUp = async (number: string): Promise<{ total: number; results: Record<string, unknown>[]; number_note?: string } | undefined> => {
      const found = await runPart('search', { number, database: own.database, sort: 'date', limit: CASE_SHOWN });
      return found.isError ? undefined : JSON.parse(found.content[0].text);
    };
    for (const asWritten of numbers.slice(0, CASES_SHOWN)) {
      let number = asWritten;
      let answer = await lookUp(number);
      let remark: string | undefined;
      // "5-КГ19-240-К2" is "5-КГ19-240" in the cards of the first years of the cassation courts, and people leave "-К2" out.
      if (answer && !answer.total) {
        for (const other of otherSpellings(asInCards(number))) {
          const found = await lookUp(other);
          if (!found?.total) continue;
          remark = `no document has the number ${number}: this is ${other}, see whether it is the case meant`;
          [number, answer] = [other, found];
          break;
        }
      }
      // "305-ЭС19-16942(2)": of the many rulings of the case this one goes first.
      const which = /\(\d+\)$/.exec(asWritten)?.[0];
      if (which && answer?.total) {
        const own = rulingNumbered(`${asInCards(asWritten)}${which}`);
        if (own) answer.results = [own, ...answer.results.filter((r) => r.id !== own.id)].slice(0, CASE_SHOWN);
        else remark = `no ruling of this case with ${which} is in the database: these are its other rulings`;
      }
      if (answer && !remark && answer.total > 1 && !number.match(CASE_NUMBER)) remark = SAME_NUMBERS;
      if (answer?.total) cases.push({ number, ...(remark ? { remark } : {}), total: answer.total, documents: answer.results.map(({ bank, id, date, link, title, outcome, not_in_force, status }) => ({ bank, id, date, ...(link ? { link } : { title }), outcome, not_in_force, status })) });
      else if (answer?.number_note) missing.push(answer.number_note);
    }
    const case_note = [...missing, ...(numbers.length > CASES_SHOWN ? [`only the first ${CASES_SHOWN} numbers were looked up`] : [])].join('; ') || undefined;
    const said = {
      ...(cases.length === 1 ? { case: cases[0] } : cases.length ? { cases } : {}),
      ...(case_note ? { case_note } : {}),
    };
    if (cases.length && !/[\p{L}\d]/u.test(subject)) return reply({ server_version: SERVER_VERSION, ...said, note: 'the documents with these numbers themselves, the newest first: nothing else was searched' });
    const { legal_query: __, query: ___, ...rest } = a;
    // A case that is not here may still be spoken of: then its number stays among the words, once.
    const [query, legalWords] = [besidesCase(String(own.query ?? ''), true), besidesCase(legal, true)];
    const answer = cases.length
      ? await searchBoth({ ...rest, ...(query ? { query } : {}), ...(legalWords ? { legal_query: legalWords } : {}) })
      : legalWords && query
        ? await searchBoth({ ...rest, query: `${numbers.join(' ')} ${query}`, legal_query: legalWords }, false)
        : await runPart('search', { ...own, query: `${numbers.join(' ')} ${query || legalWords}`.trim() });
    const others = answer.isError ? (cases.length ? { results_error: answer.content[0].text } : undefined) : (JSON.parse(answer.content[0].text) as Record<string, unknown>);
    if (!others) return answer;
    return reply({ ...(cases.length ? { ...said, documents_note: 'case: the documents with that number themselves, the newest first; results were searched by the other words' } : { case_note: `${case_note ? `${case_note}. ` : ''}What follows was found by the words alone` }), ...others });
  }
  // "принят ли законопроект 818636-8": the card and the passport of the bill, with its fate.
  const billNumber = own.number || own.title || Number(own.offset ?? 0) || !lib.findBank('PRJ') ? undefined : (BILL_NUMBER.exec(asked)?.[0] ?? BILL_AFTER_ITS_NAME.exec(asked)?.[1]);
  if (billNumber) {
    const found = await runPart('search', { number: billNumber, banks: ['PRJ'], sort: 'date', limit: CASE_SHOWN });
    const documents = found.isError ? [] : (JSON.parse(found.content[0].text) as { results: Record<string, unknown>[] }).results;
    const without = (text: string): string => text.replace(billNumber, ' ').replace(BILL_WORDS, ' ').replace(/\s+/g, ' ').trim();
    const [query, words] = [without(String(own.query ?? '')), without(legal)];
    if (documents.length) {
      const bill = { number: billNumber, documents, note: 'stage tells the fate of the bill, adopted_as the law it became' };
      if (!/\p{L}{3,}/u.test(query + words)) return reply({ server_version: SERVER_VERSION, bill });
      const { legal_query: __, query: ___, ...rest } = a;
      const answer = await searchBoth({ ...rest, ...(query ? { query } : {}), ...(words ? { legal_query: words } : {}) });
      return reply({ bill, ...(answer.isError ? { results_error: answer.content[0].text } : JSON.parse(answer.content[0].text)) });
    }
    if (!found.isError && BILL_NAMED.test(asked)) {
      const bill_note = `No bill N ${billNumber} is in the database${baseCurrentAsOf(lib.findBank('PRJ')!.base) ? ` (current as of ${baseCurrentAsOf(lib.findBank('PRJ')!.base)})` : ''}: check the number, or look for the bill by its subject with banks=["PRJ"]`;
      if (!/\p{L}{3,}/u.test(query + words)) return reply({ server_version: SERVER_VERSION, total: 0, bill_note });
      const { legal_query: __, query: ___, ...rest } = a;
      const answer = await searchBoth({ ...rest, ...(query ? { query } : {}), ...(words ? { legal_query: words } : {}) });
      return reply({ bill_note: `${bill_note}. What follows was found by the other words`, ...(answer.isError ? { results_error: answer.content[0].text } : JSON.parse(answer.content[0].text)) });
    }
  }
  if (!legal || (own.query && Number(own.offset ?? 0) > 0)) return runPart('search', own);
  // The words of an act are looked for in the acts: among all banks the books that quote it stand before it. Conditions on cases or banks stay as they are.
  const acts = OF_OTHER_PAPERS.some((k) => own[k] !== undefined && own[k] !== false) ? undefined : /бел|рб/iu.test(String(own.database ?? '')) || !lib.findBank('LAW') ? 'BELAW' : 'LAW';
  // The acts of a region are in a bank of their own.
  const installed = acts === 'LAW' ? REGIONS.filter((r) => lib.findBank(r.bank)) : [];
  const place = `${own.query ?? ''} ${legal}`;
  const regionOf = (text: string): (typeof REGIONS)[number] | undefined => installed.find((r) => r.named.test(text)) ?? (LENINGRAD.test(text) ? installed.find((r) => r.bank === 'SPB') : undefined);
  // The user knows where they live: the region of the question goes before the one of its rewording.
  const [region, reworded] = [regionOf(String(own.query ?? '')) ?? regionOf(legal), regionOf(legal)];
  const second_region = region && reworded && reworded !== region ? reworded : undefined;
  /** Consultations on Moscow say nothing of its region: acts of a region other than the one named are left out. */
  const ofThePlace = (cited: Cited | undefined): Cited | undefined => {
    if (!cited || !region) return cited;
    const acts = cited.acts.filter((c) => !REGIONS.some((r) => r.bank === c.bank) || c.bank === region.bank || c.bank === second_region?.bank);
    return acts.length ? { ...cited, acts } : undefined;
  };
  // The bank holds the acts of the city and those of the region around it.
  const elsewhere = region?.bank !== 'SPB' ? undefined : LENINGRAD.test(place) ? (region.named.test(place) ? undefined : /Санкт-Петербург/) : LENINGRAD;
  const chosen = own.banks as string[] | undefined;
  // Banks the chat chose stay; when all of them hold acts, the order for acts is right for them too.
  const inActs = !acts || !lib.findBank(acts) ? undefined
    : !chosen?.length ? { banks: [acts, ...(region ? [region.bank] : []), ...(second_region ? [second_region.bank] : [])], in_force: true, norms: true }
      : chosen.every((name) => BANKS_OF_ACTS.has(name.toUpperCase())) ? { in_force: true, norms: true } : undefined;
  if (inActs?.banks && acts === 'LAW' && lib.findBank('STR') && ABOUT_BUILDING.test(place)) inActs.banks.push('STR');
  const searched = !inActs
    ? own.query ? 'where query is' : 'everywhere'
    : chosen?.length ? `acts in force only, in the banks asked for (${chosen.join(', ')})` : `acts in force only, ${acts === 'BELAW' ? 'of Belarus' : region ? `federal ones and those of the region (banks LAW, ${region.bank}${second_region ? `, ${second_region.bank}` : ''})${second_region ? `. MIND: query and legal_query name different regions (${region.bank} and ${second_region.bank}): the acts of one do not hold in the other, take those of the place the user means` : ''}` : `federal ones (bank LAW)${inActs.banks?.includes('STR') ? ', with standards and building rules (bank STR)' : ''}${installed.length ? `: name the region in legal_query for the acts of Moscow, its region or Saint Petersburg (${installed.map((r) => r.bank).join(', ')}); acts of other regions are not in the database` : ''}`}`;
  const inStandards = inActs?.banks && acts === 'LAW' && !!lib.findBank('STR') && !inActs.banks.includes('STR');
  const oneWord = inActs && legal.split(/\s+/).filter((w) => /\p{L}{4,}/u.test(w)).length < 3 ? ONE_WORD : undefined;
  /** What the lists of acts gain: the building rules on the subject, and the acts that lack one of many words. */
  const enrich = async (answer: Record<string, unknown>): Promise<void> => {
    const plain = !answer.references && !answer.named_act && !Number(own.offset ?? 0);
    // A law about the very question leaves no room for a building rule.
    const [first] = (answer.results as { title?: string; link?: string }[] | undefined) ?? [];
    const byLaw = !answer.acts_note && !!first && /^[^\p{L}\d]*(?:Федеральный закон|Закон |[^"]*кодекс)/iu.test(first.title ?? first.link ?? '');
    if (plain && inStandards && !byLaw && legal.split(/\s+/).filter((w) => /\p{L}{4,}/u.test(w)).length > 1) {
      const found = await runPart('search', { query: legal, banks: ['STR'], database: own.database, in_force: true, norms: true, only: 'standards', limit: STANDARDS });
      const rules = found.isError ? [] : (JSON.parse(found.content[0].text) as { results: Record<string, unknown>[] }).results;
      if (rules.length) answer.standards = { note: STANDARDS_NOTE, results: rules };
    }
    if (plain && inActs?.banks && answer.acts_note) {
      const closer = await withFewerWords(legal, { ...own, ...inActs }, (answer.results as Record<string, unknown>[] | undefined) ?? []);
      if (closer) answer.with_fewer_words = closer;
    }
    // «патент» names a chapter of the tax code: one word is no name of an act.
    if ((plain || (answer.named_act && !answer.references && !/\d|кодекс|закон|конституц|правил|устав|положени|(?<!\p{L})(?:[гтустжкзбаонвл]{1,3}к|коап)(?!\p{L})/iu.test(legal))) && oneWord && !answer.acts_note) answer.acts_note = oneWord;
    for (const list of [answer.results, (answer.standards as { results?: unknown } | undefined)?.results, (answer.with_fewer_words as { results?: unknown } | undefined)?.results]) {
      if (Array.isArray(list)) for (const r of list as Record<string, unknown>[]) delete r.devoted;
    }
  };
  if (!own.query) {
    const alone = await runPart('search', { ...own, ...inActs, ...(inActs ? { only: 'acts' } : {}), query: legal });
    const answer = alone.isError ? undefined : (JSON.parse(alone.content[0].text) as Record<string, unknown>);
    if (!answer) return alone;
    if (inActs) await enrich(answer);
    const cited = inActs?.banks && acts === 'LAW' && !answer.references && !Number(own.offset ?? 0) ? ofThePlace(citedOnQuestion(legal)) : undefined;
    if (cited) besideCited(answer, cited, [legal]);
    if (inActs) withArticles(answer);
    if (answer.total || answer.references || answer.with_fewer_words || !inActs) return reply({ ...(answer.references ? {} : { searched }), ...(cited ? { acts_cited: cited } : {}), ...answer });
    return runPart('search', { ...own, query: legal });
  }
  const limit = own.limit === undefined ? EACH_WORDING : Number(own.limit);
  const first = await runPart('search', { ...own, limit, about: legal });
  if (first.isError) return first;
  // Acts of the region around the city are moved down below, others come in their places.
  const second = await runPart('search', { ...own, ...inActs, ...(inActs ? { only: 'acts' } : {}), query: legal, limit: EACH_WORDING * (inActs && elsewhere ? 3 : 1) });
  const { results, closest, law_hint, ...head } = JSON.parse(first.content[0].text) as Record<string, unknown>;
  const b = second.isError ? undefined : (JSON.parse(second.content[0].text) as Record<string, unknown>);
  if (b && Array.isArray(b.results)) {
    const titleOf = (r: { title?: string; link?: string }): string => r.title ?? r.link?.slice(1) ?? '';
    let kept = b.results as { bank?: string; title?: string; link?: string; id?: number }[];
    // "тишина Москва" of a user from Petersburg: the acts of their own city are looked for without the name of the other.
    if (region && second_region && inActs?.banks && !b.references) {
      const words = legal.replace(ANY_REGION, ' ').replace(/\s+/g, ' ').trim();
      const home = /\p{L}{4,}/u.test(words) ? await runPart('search', { ...own, ...inActs, banks: [region.bank], only: 'acts', query: words, limit: OF_THE_REGION }) : undefined;
      const acts = home && !home.isError ? (JSON.parse(home.content[0].text) as { results: typeof kept }).results : [];
      kept = [...acts, ...kept.filter((r) => !acts.some((x) => x.bank === r.bank && x.id === r.id))];
    }
    const away = (r: { bank?: string; title?: string; link?: string }): boolean => !!elsewhere && r.bank === 'SPB' && elsewhere.test(titleOf(r));
    b.results = [...kept.filter((r) => !away(r)), ...kept.filter(away)].slice(0, Math.min(limit, EACH_WORDING));
  }
  if (b && inActs) await enrich(b);
  if (head.acts_cited) head.acts_cited = ofThePlace(head.acts_cited as Cited);
  if (b && inActs?.banks && head.acts_cited) besideCited(b, head.acts_cited as Cited, [String(own.query), legal]);
  if (b && inActs) withArticles(b);
  const taken = ['references', 'note', 'acts_note', 'reference_note', 'rate_note', 'with_fewer_words', 'standards', 'total', 'total_note', 'named_act', 'known_as', 'acts_by_title', 'spelling_note', 'too_many_words', 'without_word', 'similar_questions', 'results', 'closest'];
  const shown = new Set((head.similar_questions as { bank: string; id: number }[] | undefined)?.map((r) => `${r.bank}/${r.id}`));
  if (Array.isArray(head.similar_questions)) head.similar_questions = head.similar_questions.slice(0, 3);
  if (b?.similar_questions) b.similar_questions = (b.similar_questions as { bank: string; id: number }[]).filter((r) => !shown.has(`${r.bank}/${r.id}`)).slice(0, 3);
  // A decree is the rule itself as often as a law: "беспилотное воздушное судно" gives the rules of the airspace.
  const isRule = (r: { bank: string; title?: string; link?: string; not_in_force?: unknown; status?: unknown }): boolean =>
    (BANKS_OF_ACTS.has(r.bank) || r.bank === 'STR') && !r.not_in_force && !r.status && /^[^\p{L}\d]*(?:(?:СП|СНиП|ГОСТ|СанПиН)(?!\p{L})|Постановление (?:Правительства|Главного государственного санитарного)|Федеральный закон|Закон |[^"]*кодекс)/iu.test(r.title ?? r.link ?? '');
  // The drafts are worded as the laws are, not as the question.
  let drafts: string | undefined;
  if (own.query && !chosen?.length && acts === 'LAW' && inActs && ABOUT_PLANS.test(String(own.query))) {
    const banks = [...DRAFT_BANKS].filter((d) => lib.findBank(d));
    const found = banks.length ? await runPart('search', { query: legal, banks, database: own.database, limit: 1 }) : undefined;
    const per = !found || found.isError ? {} : (JSON.parse(found.content[0].text) as { per_bank?: Record<string, number> }).per_bank ?? {};
    const named = banks.filter((d) => per[d]);
    if (named.length) drafts = `Drafts with the words of legal_query: ${named.map((d) => `${d} ${per[d]}`).join(', ')}. If the question is about what is planned, search again with these words as query, banks=${JSON.stringify(named)} and sort=date`;
  }
  const hint = law_hint && (b ? !b.references && !b.named_act && !((b.results ?? []) as Parameters<typeof isRule>[0][]).slice(0, 3).some(isRule) : true) ? LAW_HINT_AGAIN : undefined;
  return reply({
    ...head,
    ...(drafts ? { drafts_note: drafts } : {}),
    ...(hint ? { law_hint: hint } : {}),
    by_legal_query: b ? { query: legal, ...(b.references ? {} : { searched }), ...Object.fromEntries(taken.filter((k) => b[k] !== undefined && !(Array.isArray(b[k]) && !(b[k] as unknown[]).length && k !== 'results')).map((k) => [k, b[k]])) } : { query: legal, error: second.content[0].text },
    ...(results === undefined ? {} : { results }),
    ...(closest === undefined ? {} : { closest }),
  });
}

/** Words of a reference that tell nothing of the subject. */
const NO_SUBJECT = /^(?:закон|федерал|стать|част|пункт|подпункт|пленум|постанов|верховн|росси|редакц|абзац)/;

/**
 * "ст. 24 закона 35-ФЗ о противодействии терроризму", "п. 17 пленума 58 об ОСАГО": of the acts with this number the one whose
 * title holds the most of the other words, when it is not the one known by the number alone.
 */
function bySubject(targets: Bank[], text: string, known?: NamedAct): NamedAct | undefined {
  const figures = text.toLowerCase();
  const law = /(?<![\d.\/-])(\d+)\s*-?\s*фз(?!\p{L})|(?<!\p{L})фз\s*(?:-|n|№)?\s*(\d+)(?![\d.\/])/u.exec(figures);
  const plenum = law ? undefined : /(?<!\p{L})пленум\p{L}*(?:\s+(?:вс|верховного суда)(?:\s+(?:рф|российской федерации))?)?\s+(?:n|№)?\s*(\d+)(?![\d.])/u.exec(figures);
  const number = law ? `${law[1] ?? law[2]}-ФЗ` : plenum?.[1];
  if (!number) return undefined;
  const words = phraseOf(figures.replace(/(?<!\p{L})осаго(?!\p{L})/gu, 'обязательное страхование гражданской ответственности')).split(' ').filter((w) => w.length >= 5 && !/\d/.test(w) && !NO_SUBJECT.test(w));
  if (!words.length) return undefined;
  const score = (title: string): number => {
    const has = phraseOf(title).split(' ');
    return words.filter((w) => has.some((t) => t.startsWith(w.slice(0, Math.max(5, w.length - 3))))).length;
  };
  let best = known ? score(`${known.name} ${lib.findBank(known.bank)?.bank.card(known.id).title ?? ''}`) : 0;
  let found: NamedAct | undefined;
  for (const b of targets.filter((t) => t.name === 'LAW' || t.name === 'ARB')) {
    if (waitsForTables(b)) continue;
    const { hidden, nonCurrent } = indexOf(b).requisites();
    const ids = [...indexOf(b).numberIds(number)].filter((id) => !hidden.has(id) && !nonCurrent.has(id));
    if (ids.length > SAME_NUMBER) continue;
    for (const id of ids) {
      const title = (b.card(id).title ?? '').replace(/^[<"]/, '');
      if (!(law ? /^Федеральный закон/i : /^Постановление Пленума/i).test(title) || /О внесении изменени/i.test(title)) continue;
      const n = score(title);
      if (n > best && n > words.length / 2) [best, found] = [n, { bank: b.name, id, label: 0, name: title }];
    }
  }
  if (!found || (known && known.bank === found.bank && lib.findBank(known.bank)?.bank.card(found.id).title.includes(known.name))) return undefined;
  const { article, unit, point, unmatched } = known ?? {};
  const place = /(?<!\p{L})ст(?:ать\p{L}*|\.)?\s*(\d+(?:[.-]\d+)*)/u.exec(figures);
  const below = place && /^\s*((?:(?:подп?|пп|п|ч)\p{L}*\.?\s*[\d.]+[\s,]*)+)ст/u.exec(figures)?.[1];
  const alone = place ? undefined : /(?<!\p{L})п(?:ункт\p{L}*)?\.?\s*(\d+(?:\.\d+)*)(?!\d)/u.exec(figures)?.[1];
  return {
    ...found,
    ...(article ? { article, unit } : place ? { article: place[1] } : {}),
    ...(point || alone ? { point: point ?? alone } : {}),
    ...(unmatched || below ? { unmatched: unmatched ?? phraseOf(below!) } : {}),
  };
}

/** "79-ФЗ гаражная амнистия": every year has its law N 79, and this title tells nothing of the words around the number. */
function sameNumber(text: string, answer: Record<string, unknown>): { note?: string } {
  if (answer.paragraph !== undefined || answer.note || answer.acts || /(?:19|20)\d\d/.test(text) || !/\d/.test(text)) return {};
  const title = phraseOf(lib.findBank(String(answer.bank))?.bank.card(Number(answer.id)).title ?? '');
  const words = phraseOf(text).split(' ').filter((w) => w.length >= 5 && !/^(?:закон|федерал|приказ|постанов|правител|распоряж|росси|мин|рос)/.test(w));
  if (!words.length || words.some((w) => title.includes(w.slice(0, 5)))) return {};
  return { note: 'its title holds none of the other words of the query, and acts of other years bear the same number: check that this one is meant, or search with the date' };
}

function answerOf(targets: Bank[], text: string, found: NamedAct[]): { answer: Record<string, unknown>; missing: boolean } | undefined {
  if (found.length > 1) {
    const acts = found.map((n) => {
      const { link, title } = brief(targets.find((t) => t.name === n.bank)!, n.id);
      return { bank: n.bank, id: n.id, ...(link ? { link } : { title }), ...(n.remark ? { note: n.remark } : {}) };
    });
    return { answer: { acts, note: 'Several acts have this number: choose by the title' }, missing: false };
  }
  return found.length ? placeOfAct(targets, text, found[0]) : undefined;
}

/** Kinds of acts by the words people name them with: the beginning of the title each has. */
const KINDS_NAMED: [RegExp, RegExp][] = [
  [/(?<!\p{L})пленум/iu, /^Постановление Пленума/i],
  [/(?<!\p{L})(?:закон|фз(?!\p{L}))/iu, /^(?:Федеральный |Федеральный конституционный )?закон/i],
  [/(?<!\p{L})постановлен/iu, /^Постановление/i],
  [/(?<!\p{L})определен/iu, /^Определение/i],
  [/(?<!\p{L})приказ/iu, /^Приказ/i],
  [/(?<!\p{L})указ/iu, /^Указ/i],
  [/(?<!\p{L})распоряжен/iu, /^Распоряжение/i],
  [/(?<!\p{L})решени\p{L}+ (?:совета|коллегии)/iu, /^Решение/i],
];
/** Whose act it is: "Минздрава", "ФНС"; without the ending. */
const BODY = /(?<!\p{L})(мин\p{L}{3,}|рос\p{L}{4,}|фнс|фас|фссп|мвд|фсб|мчс|фтс)(?!\p{L})/iu;
/** Acts of one number that are shown for a choice. */
const TO_CHOOSE = 5;
/** More acts of one number than this are not read. */
const SAME_NUMBER = 400;

/** Regional acts by the region in the text: its bank, and the number of its code of administrative offences. */
const REGIONS: { named: RegExp; bank: string; code: string }[] = [
  { named: /московск\p{L}+ обл|подмосков|(?<!\p{L})мособл/iu, bank: 'MOB', code: '37/2016-ОЗ' },
  { named: /(?<!\p{L})(?:москв|московск|мск(?!\p{L}))/iu, bank: 'MLAW', code: '45' },
  { named: /петербург|(?<!\p{L})(?:спб|питер(?:а|у|е|ом|ск\p{L}+)?)(?!\p{L})/iu, bank: 'SPB', code: '273-70' },
];
/** "КоАП Москвы ст. 8.25", "закон Московской области 37/2016-ОЗ ст. 8.1", "постановление Правительства Москвы 945-ПП". */
function regionalActs(targets: Bank[], text: string): NamedAct[] {
  const region = /[*|]/.test(text) ? undefined : REGIONS.find((r) => r.named.test(text));
  const b = region && targets.find((t) => t.name === region.bank);
  if (!b || waitsForTables(b)) return [];
  const article = /(?<!\p{L})ст(?:ать\p{L}*|\.)?\s*(\d+(?:[.-]\d+)*)/iu.exec(text);
  const rest = article ? text.replace(article[0], ' ') : text;
  const below = /(?:(?<!\p{L})(?:подп(?:ункт\p{L}*)?|пп|п(?:ункт\p{L}*)?|ч(?:аст\p{L}*)?)\.?\s*[\d.]+[\s,]*)+/iu.exec(article ? rest : '')?.[0];
  const offences = /(?<!\p{L})коап(?!\p{L})|об административных правонарушениях/iu.test(text);
  const kind = offences || /(?<!\p{L})закон/iu.test(text) ? /^Закон/i : KINDS_NAMED.find(([word]) => word.test(text))?.[1];
  if (!kind) return [];
  const number = offences ? region.code : /(?:(?<!\p{L})(?:N|№)\s*|(?<![\d.\/-]))(\d+(?:[-\/]\d+)*(?:-?(?:ОЗ|ПП|ПГ|РП|УМ)|-\d+)|(?<=(?:N|№)\s*)\d+)(?![\p{L}\d])/iu.exec(below ? rest.replace(below, ' ') : rest)?.[1];
  if (!number) return [];
  const { dates, hidden, nonCurrent, notInForce } = indexOf(b).requisites();
  const [, day, month, year] = /(?<!\d)(\d\d)[. ](\d\d)[. ](\d{4})(?!\d)/.exec(datesInFigures(text.toLowerCase())) ?? [];
  const wanted = year ? packDate(`${year}-${month}-${day}`) : undefined;
  const code = number === region.code;
  const all = [...indexOf(b).numberIds(number)].filter((id) => !hidden.has(id) && !nonCurrent.has(id) && (wanted === undefined || dates[id] === wanted));
  const inForce = all.filter((id) => !notInForce.has(id));
  // With its date an act is meant whether it is in force or not.
  const found = (inForce.length || wanted === undefined ? inForce : all)
    .slice(0, SAME_NUMBER)
    .map((id) => ({ id, title: b.card(id).title ?? '' }))
    .filter(({ title }) => kind.test(title) && (!(offences || code) || /административных правонарушениях|административной ответственности/i.test(title)) && !/О внесении изменени/i.test(title));
  // Every year has its decree N 945: the newest ones that are more than changes to others.
  const own = found.length > TO_CHOOSE ? found.filter(({ title }) => !/"\s*О[б]? (?:внесении|отмене|признании|изменени)/i.test(title)).sort((x, y) => (dates[y.id] ?? 0) - (dates[x.id] ?? 0)).slice(0, TO_CHOOSE) : found;
  return own.map(({ id, title }) => ({ bank: b.name, id, label: 0, name: title, ...(article ? { article: article[1] } : {}), ...(article && below ? { unmatched: phraseOf(below) } : {}) }));
}

/** An act by its number and date, or by a telling number and the body: "Постановление Пленума ... от 08.11.2022 N 31", "приказ Минздрава 29н". */
function actsByNumber(targets: Bank[], text: string): NamedAct[] {
  if (/[*|]/.test(text)) return [];
  const kind = KINDS_NAMED.find(([word]) => word.test(text))?.[1];
  if (!kind) return [];
  const figures = datesInFigures(text.toLowerCase());
  const [, day, month, year] = /(?<!\d)(\d\d)[. ](\d\d)[. ](\d{4})(?!\d)/.exec(figures) ?? [];
  const rest = figures.replace(/(?<!\d)\d\d[. ]\d\d[. ]\d{4}(?!\d)/g, ' ');
  const place = /^\s*((?:(?:подп?|пп|п|ч)\p{L}*\.?\s*[\d.]+[\s,]*)*)ст(?:ать\p{L}*|\.)?\s*(\d+(?:[.-]\d+)*)\.?\s/iu.exec(rest);
  // "п. 148 постановления ... от 06.05.2011 N 354"
  const point = place ? undefined : /^\s*п(?:ункт\p{L}*)?\.?\s*(\d+(?:\.\d+)*(?:\(\d+\))?)\.?\s+(?=\p{L})/iu.exec(rest);
  const words = place ? rest.slice(place[0].length) : point ? rest.slice(point[0].length) : rest;
  // "Федеральный закон ... N 353-ФЗ ст. 7 ч. 2"
  const tail = place || point ? undefined : /(?<=\d.*)(?<!\p{L})((?:(?:подп?|пп|п|ч)\p{L}*\.?\s*[\d.]+[\s,]*)*)ст(?:ать\p{L}*|\.)?\s*(\d+(?:[.-]\d+)*)((?:[\s,.]*(?<!\p{L})(?:подп?|пп|п|ч)(?:ункт\p{L}*|аст\p{L}*)?\.?\s*\d+(?:\.\d+)*)*)/iu.exec(words);
  // "постановление ... N 922 п. 9", also with words after it.
  const after = place || point || tail ? undefined : /(?<=\d.*)(?<!\p{L})п(?:ункт\p{L}*)?\.?\s*(\d+(?:\.\d+)*(?:\(\d+\))?)(?![\p{L}\d])/iu.exec(words);
  const number = (/(?:(?<!\p{L})n|№)\s*(\d[^\s,;:"»)]*)/iu.exec(words) ?? /(?<![\p{L}\d.\/-])(\d+(?:[-\/]?\p{L}+[\p{L}\d\/-]*)?)(?![\d.])/u.exec(words))?.[1]?.replace(/\.$/, '');
  const bare = !year && !/\p{L}/u.test(number ?? '');
  const body = (bare ? BODY.exec(text)?.[1] ?? /(?<!\p{L})правительств\p{L}*/iu.exec(text)?.[0] : BODY.exec(text)?.[1])?.toLowerCase().replace(/(?<=.{4})(?:а|у|ом|е|ы|и)$/, '');
  if (!number || (bare && (!body || /^(?:19|20)\d\d$/.test(number)))) return [];
  // "424-ФЗ ст. 7": the laws of all years with this number, those that only amend others left out.
  const lawAlone = !year && !body && /^\d+-фк?з$/u.test(number);
  if (!year && !body && !lawAlone && !(/^\d+\p{L}{1,2}$/u.test(number) && /(?<!\p{L})приказ/iu.test(text))) return [];
  const wanted = year ? packDate(`${year}-${month}-${day}`) : 0;
  const out: NamedAct[] = [];
  for (const b of targets.filter((t) => t.name === 'LAW' || t.name === 'ARB')) {
    if (waitsForTables(b)) continue;
    const { dates, hidden, nonCurrent, notInForce } = indexOf(b).requisites();
    const ids = [...indexOf(b).numberIds(number)].filter((id) => !hidden.has(id) && !nonCurrent.has(id) && (year ? dates[id] === wanted : !notInForce.has(id)));
    if (ids.length > SAME_NUMBER) continue;
    for (const id of ids) {
      const title = (b.card(id).title ?? '').replace(/^[<"]/, '');
      if (kind.test(title) && (!body || title.toLowerCase().includes(body))) out.push({ bank: b.name, id, label: 0, name: title });
    }
    if (!out.length && year) {
      // "от 06.12.2012 N 402-ФЗ" for 06.12.2011: one part of the date is wrong.
      const near = [...indexOf(b).numberIds(number)].filter((id) => {
        const d = hidden.has(id) || nonCurrent.has(id) ? undefined : unpackDate(dates[id])?.split('-');
        return d && [d[0] === year, d[1] === month, d[2] === day].filter(Boolean).length === 2;
      });
      for (const id of near.slice(0, SAME_NUMBER)) {
        const title = (b.card(id).title ?? '').replace(/^[<"]/, '');
        const own = unpackDate(dates[id])!.split('-').reverse().join('.');
        if (kind.test(title) && (!body || title.toLowerCase().includes(body)) && !/О внесении изменени/i.test(title)) out.push({ bank: b.name, id, label: 0, name: title, remark: `WRONG DATE: no act N ${number.toUpperCase()} of ${day}.${month}.${year} is in the database, this one is of ${own}` });
      }
    }
    if (out.length) break;
  }
  // Every year has its decree N 354: the words beside the number tell which one is meant.
  if (bare && out.length) {
    const about = [...new Set(rest.match(/\p{L}{5,}/gu) ?? [])].filter((w) => !kind.test(w) && !w.startsWith(body!) && !/^(?:постановлен|правительств|приказ|распоряжен|федерац|росси|указан|пункт|статья|редакц)/u.test(w)).map((w) => w.slice(0, Math.max(4, w.length - 3)));
    const fits = out.map((o) => about.filter((w) => o.name.toLowerCase().includes(w)).length);
    const most = Math.max(...fits);
    const chosen = out.filter((o, i) => fits[i] === most && !/"\s*Об? (?:внесении|отмене|признании|изменени)/i.test(o.name));
    if (!most || most * 2 < about.length) return [];
    out.splice(0, out.length, ...chosen);
  }
  if (lawAlone) {
    const own = out.filter((o) => !ABOUT_OTHERS.test(o.name));
    // Words that no title has: an amending law may be meant, or the number is only mentioned.
    const about = (rest.match(/\p{L}{5,}/gu) ?? []).filter((w) => !NO_SUBJECT.test(w));
    const fits = own.filter((o) => about.some((w) => o.name.toLowerCase().includes(w.slice(0, Math.max(4, w.length - 3)))));
    const chosen = about.length ? fits : own;
    const article = (place ?? tail)?.[2];
    const having = article && chosen.length > 1 && chosen.length <= SAME_NUMBER / 10 ? chosen.filter((o) => articleRange(targets.find((t) => t.name === o.bank)!, o.id, article)) : [];
    out.splice(0, out.length, ...(having.length ? having : chosen));
  }
  if (out.length !== 1) return out.length > TO_CHOOSE ? [] : out;
  const below = phraseOf(place ? place[1] : tail ? `${tail[1]} ${tail[3]}` : '');
  return [{ ...out[0], ...(place || tail ? { article: (place ?? tail)![2] } : {}), ...(point || after ? { point: (point ?? after)![1] } : {}), ...(below ? { unmatched: below } : {}) }];
}

/** The answer about a named act; `missing` when the article or chapter asked for is not in this document. */
/** `exact`: in the edition `act` names, not in the one in force. */
function placeOfAct(targets: Bank[], text: string, act: NamedAct, exact = false): { answer: Record<string, unknown>; missing: boolean } | undefined {
  const b = targets.find((t) => t.name === act.bank);
  if (!b) return undefined;
  let missing = false;
  try {
    const chain = editions(b, act.id);
    const id = exact ? act.id : (chain.inForceId ?? chain.currentId ?? act.id);
    if (ON_A_COMPANY.test(b.card(id).title) && !AN_ACT_IS_MEANT.test(text)) return undefined;
    if (!act.label && !act.article && !act.annex && isGoneAnnex(b.paragraphs(id), phraseOf(text))) return undefined;
    let paragraph = act.label ? paragraphOfLabel(b, id, act.label) : null;
    let place = act.name;
    let notes: string[] = act.remark ? [act.remark] : [];
    if (act.article) {
      const paragraphs = b.paragraphs(id);
      const unit = act.unit ?? 'article';
      const headings = outline(paragraphs);
      // "глава 3" of an act whose chapters are I, II, III, III.2.
      const roman = act.article.replace(/^\d+/, (n) => toRoman(Number(n)));
      const range = unitRange(headings, paragraphs.length, unit, act.article) ?? (act.unit ? unitRange(headings, paragraphs.length, unit, roman) : undefined);
      const section = range || unit !== 'section' ? undefined : numberedHeading(paragraphs, act.article);
      if (range) [paragraph, place] = [range.from, range.heading.text];
      else if (section) [paragraph, place] = [section.at, section.text];
      else {
        missing = true;
        const next = unit === 'article' ? nextEdition(b, id, b.card(id)).next_edition : undefined;
        const added = next && b.has(Number(next.id)) && unitRange(outline(b.paragraphs(Number(next.id))), b.paragraphs(Number(next.id)).length, 'article', act.article);
        notes.push(added ? `article ${act.article} is not in force yet: the edition ${next.id} adds it from ${next.from}` : unit === 'article' ? `article ${act.article} is not in this document` : `${unit} ${act.article} was not found among the headings: look for it with read what=outline`);
      }
    }
    // The list of names takes "ст. 31.1 ГК" for article 31.
    const dotted = (act.label || act.article) && paragraph !== null ? /(?<!\p{L})ст(?:ать\p{L}*|\.)?\s*(\d+(?:\.\d+)+)/iu.exec(text)?.[1] : undefined;
    let above = dotted ? paragraph! : -1;
    while (above >= 0 && !/^\s*Статья\s+\d/i.test(b.paragraphs(id)[above] ?? '')) above--;
    const heading = above >= 0 ? /^\s*Статья\s+(\d+(?:\.\d+)*)/i.exec(b.paragraphs(id)[above])?.[1] : undefined;
    if (heading && dotted!.startsWith(`${heading}.`)) {
      [paragraph, place, missing] = [null, act.name, true];
      notes.push(`article ${dotted} is not in this document`);
    }
    if (act.annex && !act.point) {
      const annex = annexRange(b.paragraphs(id), outline(b.paragraphs(id)), act.annex);
      if (annex) [paragraph, place] = [annex.from, annex.heading];
      else notes.push(`annex ${act.annex} was not found in this act: see read what=outline`);
    }
    if (act.point) {
      const paragraphs = b.paragraphs(id);
      const found = pointAt(paragraphs, act.point, text, act.annex);
      if (found) {
        [paragraph, place] = [found.at, `Пункт ${found.number}${found.of ? ` (${found.of})` : ''}`];
        if (found.others.length) notes.push(`the number ${found.number} also stands at paragraph ${found.others.slice(0, 4).map((o) => `${o.at} (${o.of.slice(0, 80)})`).join(', ')}: the act and each of the rules in it number their points anew`);
        const sub = act.subpoint && subpointAt(paragraphs, found.at, act.subpoint);
        if (sub) [paragraph, place] = [sub, `Подпункт "${act.subpoint}", ${place}`];
        else if (act.subpoint) notes.push(`the point has no subpoint "${act.subpoint}"`);
      } else notes.push(`point ${act.point} was not found${act.annex ? ` in annex ${act.annex}` : ''} in this act: look for it with read what=find`);
    }
    if (act.sign && paragraph !== null) {
      const next = outline(b.paragraphs(id)).filter((h) => h.paragraph > paragraph!);
      const end = next.findIndex((h) => h.level <= 3);
      const sign = next.slice(0, end < 0 ? next.length : end).find((h) => h.unit === 'paragraph_sign' && h.number === act.sign);
      if (sign) [paragraph, place] = [sign.paragraph, sign.text];
      else notes.push(`there is no § ${act.sign} in this chapter`);
    }
    let part: number | undefined;
    if (paragraph !== null && act.unmatched) {
      const paragraphs = b.paragraphs(id);
      const range = outline(paragraphs).find((h) => h.unit === 'article' && h.paragraph > paragraph!);
      const lines = paragraphs.slice(paragraph, range?.paragraph ?? paragraphs.length);
      // "ст. 1252 ГК ч. 4 п. 3" is point 3: the fourth part is that of the code.
      const ofCode = /\(часть /.test(act.name) || /^"?(?:Гражданский|Налоговый) кодекс/.test(b.card(id).title ?? '');
      const without = ofCode ? act.unmatched.replace(/^(.*? )?ч\S* \d+(?: |$)/u, '$1').trim() : '';
      const whole = partIn(lines, act.unmatched);
      const below = !whole.at && without && without !== act.unmatched ? partIn(lines, without) : whole;
      const asked = (below === whole ? act.unmatched : without).replace(/(\d) (?=\d)/g, '$1.');
      if (below.at) [part, place] = [paragraph + below.at, `${place} (${asked})`];
      else notes.push(below.absent ? `there is no "${below.absent.replace(/(\d) (?=\d)/g, '$1.')}" in this article` : `this is the whole article: look for "${asked}" in it`);
    }
    if (paragraph !== null && !act.unmatched && !act.point && /^\s*примечани/i.test(text)) {
      const paragraphs = b.paragraphs(id);
      const next = outline(paragraphs).find((h) => h.unit === 'article' && h.paragraph > paragraph!);
      const lines = paragraphs.slice(paragraph, next?.paragraph ?? paragraphs.length);
      const at = act.note ? (noteAt(lines, act.note) ?? -1) : lines.findIndex((p) => /^\s*Примечани/i.test(p));
      if (at > 0) [part, place] = [paragraph + at, `${place} (примечание${act.note ? ` ${act.note}` : ''})`];
      else notes.push(act.note ? `this article has no note ${act.note}` : 'this article has no note');
    }
    if (paragraph === null && /\(часть /.test(act.name) && !/част/i.test(text)) notes.push('the code has several parts, each of them a document of its own');
    if (/пленум/i.test(text) && !/(?:19|20)\d\d/.test(text)) notes.push('rulings of other years may bear the same number: check the subject, or give the date');
    if (paragraph !== null && isRepealedLine(b.paragraphs(id)[part ?? paragraph] ?? '') && !/утратил|исключен|отменен/i.test(place)) place += ' - утратил силу';
    const label = paragraph === null ? undefined : ((part !== undefined && labelOfParagraph(b, id, part)) || labelOfParagraph(b, id, paragraph)) ?? undefined;
    const { title, link } = brief(b, id, label);
    const { validity_note } = statusOf(b.card(id));
    const answer = {
      bank: b.name,
      id,
      ...(link ? { link } : { title }),
      ...(paragraph === null ? {} : { place, paragraph: part ?? paragraph }),
      ...(chain.status === 'in force' ? {} : { status: chain.status, ...(reasonOf(b.card(id)) ? { status_reason: cutReason(reasonOf(b.card(id))) } : {}) }),
      ...(validity_note ? { validity_note } : {}),
      ...nextEdition(b, id, b.card(id)),
      ...(notes.length ? { note: notes.join('; ') } : {}),
    };
    return { answer, missing };
  } catch {
    return undefined; // the act is not in this installation
  }
}

/** «О направлении работников» is found in «Об утверждении Положения об особенностях направления работников». */
const anyAbout = (group: string[]): string[] => (group.length === 1 && /^об?$/i.test(group[0]) ? ['О', 'ОБ'] : group);

/** Latin letters that look like Cyrillic ones, and those they stand for. */
const LOOKS_LIKE: Record<string, string> = Object.fromEntries([...'ABCEHKMOPTXYaceopxyk'].map((c, i) => [c, 'АВСЕНКМОРТХУасеорхук'[i]]));
/** "aлименты" with a Latin "a": a word of both alphabets whose Latin letters all look like Cyrillic ones. */
function inCyrillic(text: string, found: string[]): string {
  return text.replace(/\p{L}{3,}/gu, (w) => {
    const latin = w.match(/[a-z]/gi) ?? [];
    if (!latin.length || latin.length * 2 > w.length || !latin.every((c) => LOOKS_LIKE[c])) return w;
    const word = [...w].map((c) => LOOKS_LIKE[c] ?? c).join('');
    found.push(word);
    return word;
  });
}
/** Hardly any document has all of more words than this. */
const MANY_WORDS = 12;
/** So many words that found nothing are too many as a rule. */
const LONG_QUERY = 6;
/** Documents of all banks: a word of the language stands in more. */
const RARE = 20;
const rarely = (forms: [string, number][]): boolean => forms.length > 0 && forms.reduce((n, [, k]) => n + k, 0) <= RARE;
/** Banks whose counts are shown; the rest as one line. */
const COUNTED_BANKS = 15;
function mostHits(perBank: Record<string, number>): Record<string, number | string> {
  const all = Object.entries(perBank).sort((x, y) => y[1] - x[1]);
  if (all.length <= COUNTED_BANKS + 1) return perBank;
  return { ...Object.fromEntries(all.slice(0, COUNTED_BANKS)), more: `${all.length - COUNTED_BANKS} banks with fewer: ${all.slice(COUNTED_BANKS).map(([b]) => b).join(' ')}` };
}
/** Documents of one number whose titles are read to find the act among its annexes. */
const NUMBERED_READ = 100;
const ACTS_BY_TITLE = 3;
/** With more they are not searched together at all. */
const WORDS_OF_A_STORY = 25;

/** Forms for a paper that is to be drawn up. */
const FORM_BANKS = bankGroup('формы')!;
const FORMS_SHOWN = 5;
const FORM_FILES = 3;
const FORMS_NOTE =
  'forms: ready forms of the database, the closest by title first: see that the one you take is for this case and these parties (citizens or organisations). To draw up a document read its text, fill it in with what the user said, leave blanks for the rest, ' +
  'and give the user the link to the form and to its file when it has one. Check the norms it cites against the law in force';
const NO_FORMS = 'No form was found for this paper in these words. Search again with title = the kind of the paper and its legal name ("расписка заем", "отпуск без сохранения заработной платы") and banks=["формы"] before you say that there is none';
function formEntry(b: Bank, id: number): Record<string, unknown> {
  const files = safeAttachments(b, id).slice(0, FORM_FILES);
  const linked = files.map((f) => (LINK_PORT ? markdownLink(f.name, `http://127.0.0.1:${LINK_PORT}/${b.name}/${id}/file/${f.number}`) : f.name));
  return { ...brief(b, id), ...(linked.length ? { files: linked } : {}) };
}

/** Documents shown that the editors give the name asked for. */
const KNOWN_AS = 3;

/** Similar questions shown. */
const SIMILAR = 5;

/** Status of a decision that a higher court overturned or changed; 61 is that of the competition authority. */
const OVERTURNED: CodeCondition = { fields: [16, 56], codes: [1, 37, 61] };
/** Banks that hold the same decisions. */
const TWICE = [['SOCN', 'MARB'], ['SOKI', 'MARB'], ['SARB', 'SOSZ'], ['RASVR', 'SOUR']];
function countedTwice(perBank: Record<string, number>): string | undefined {
  const pairs = TWICE.filter((pair) => pair.every((b) => perBank[b]));
  return pairs.length ? `${pairs.map((p) => p.join(' and ')).join(', ')} hold many of the same decisions: total counts them twice, take the figure of one bank of a pair from per_bank` : undefined;
}
/** A bench of one or three judges as a rule: of the names beyond that some are participants the database has put there. */
const BENCH = 3;
const benchNote = (card: Card): { judges_note?: string } =>
  (card.caseSummary?.judges.length ?? 0) > BENCH ? { judges_note: 'more names than a usual bench: the database may have put other persons among the judges, see the opening of the text' } : {};

/** Documents read for the names like the one asked for, and names shown. */
const NEAR_NAMES_READ = 40;
const NEAR_NAMES = 8;
/** Conditions that find the names like the one asked for, the closest first. */
function namesLike(value: string, field: 'judge' | 'firstCourt'): string[] {
  const words = fold(value).match(/[А-Я]{3,}/g) ?? [];
  const beginning = (w: string): string => w.slice(0, Math.max(4, w.length - 3));
  if (field === 'judge') {
    const [name] = judgeNames(value);
    const surname = /^[А-Я]{3,}/.exec(name)?.[0];
    return surname ? [`~${name}`, ...(surname.length > 4 ? [`${beginning(surname)}*`] : [])] : [];
  }
  // "Ленинский районый суд Самары": all the telling words, then the first alone.
  const telling = words.filter((w) => !/^(?:РАЙОН|ГОРОД|СУД|АРБИТР|ОБЛАСТ|РЕСПУБЛИК)/.test(w)).map(beginning);
  return [...new Set([telling.join(' '), telling[0] ?? ''])].filter(Boolean);
}

/** A kind that no document of the banks has, with the ones it may stand for. */
function unknownKind(banks: Bank[], kind: string): string | undefined {
  const kinds = new Set<string>();
  for (const b of banks) {
    if (b.problem() || !indexOf(b).searchable) continue;
    for (const v of listValues(b, 'kind', '', 500)) kinds.add(v.value.trim());
  }
  if ([...kinds].some((k) => fold(k).includes(fold(kind)))) return undefined;
  const near = misspelt(kinds, kind).sort((x, y) => x.length - y.length).slice(0, NEAR_NAMES);
  return `No document here has the kind "${kind}". ${/пленум/i.test(kind) ? 'Rulings of a plenum have the kind Постановление: take that, and title="Пленума Верховного Суда"' : near.length ? `Near: ${near.join('; ')}` : /апелляц|кассац/i.test(kind) ? 'The kind recorded is Определение or Постановление: take that, and banks=["апелляция"] or ["кассация"]' : 'See vocabulary field=kind'}`;
}

function isPlenumInForce(r: Record<string, unknown>): boolean {
  try {
    return !r.not_in_force && isPlenum(lib.findBank(String(r.bank))!.bank.card(Number(r.id)));
  } catch {
    return false;
  }
}

function isLawInForce(r: Record<string, unknown>): boolean {
  try {
    if (r.not_in_force || !LAW_BANKS.has(String(r.bank))) return false;
    return MAIN_KINDS.test(lib.findBank(String(r.bank))!.bank.card(Number(r.id)).kind[0]?.trim() ?? '');
  } catch {
    return false;
  }
}

/** The date in the asked range when it is not the one shown: a decision has the day of the hearing or of the operative part too. */
function matchedDate(b: Bank, h: Hit, from?: string, to?: string): string | undefined {
  if (!from && !to) return undefined;
  const inside = (d: string | null): d is string => !!d && (!from || d >= from) && (!to || d <= to);
  if (inside(unpackDate(h.date))) return undefined;
  const { ids, codes } = indexOf(b).requisites().otherDates;
  for (let k = 0; k < ids.length; k++) {
    const day = ids[k] === h.id ? unpackDate(codes[k]) : null;
    if (inside(day)) return day;
  }
  return undefined;
}
const SECOND_DATES = 'matched_date = another date of the same document lies in the range asked for (of a decision: the hearing or the operative part; of a law: its passing by a chamber); date is that of the full text or of signing and may be outside it';

/** Drafts of acts and bills: they have no status, so the condition in_force alone lets them through. */
const DRAFT_BANKS = new Set(['PNPA', 'PRJ']);
/** A ban, an amendment, something new: it may be a draft yet. */
/** What the brackets at the end of the title of a draft say of its fate: "(не внесен в ГД ФС РФ, ...) (разработка проекта прекращена)". */
function stageOf(title: string): string | undefined {
  const brackets = /(?:\s*\([^()]*\))+\s*$/.exec(title)?.[0].match(/[^()]+(?=\))/g) ?? [];
  return brackets.filter((s) => /подписан|отклонен|снят|возвращен|принят|рассмотрен|внесен|одобрен|прекращен/i.test(s)).join('; ') || undefined;
}
/** What the rubrics of a bill say of it: "Законопроекты > Государственная Дума ФС РФ > Отклонен ГД ФС РФ". */
function fateOf(bank: Bank, id: number): string | undefined {
  const own = cardTopics(bank, id).find((p) => /^Законопроекты\s*>/.test(p));
  return own && ownName(own);
}
const ABOUT_PLANS = /(?<!\p{L})(?:запре[тщ]|отмен|поправк|инициатив|планиру|готов[ия]т|хотят|собираются|вводят|введут|введени|изменени|нов(?:ый|ые|ая|ое)(?!\p{L})|будет|ужесточ|повы[шс]|законодател)/iu;
/** For a search of which only the number of documents is wanted. */
const NO_HITS = { best: 0, newest: 0 };
/** Longest query whose words are left out one by one when it finds nothing. */
const MAX_WORDS_TRIED = 8;
/** Newest court decisions found whose links show the acts of the supreme courts on the subject. */
const CASES_READ = 100;
/** Time for those extra searches, ms: an answer must come before the client gives up. */
const HINT_TIME = 10000;
/** So many searched words standing together in a name are the name of a part of the act. */
const WORDS_IN_A_ROW = 4;
/** Words of an act's name that say nothing about which act it is; left out of the share of matched words. */
/** Words that stand in every document. */
const SMALL_WORDS = new Set(['в', 'во', 'на', 'по', 'за', 'о', 'об', 'обо', 'от', 'до', 'из', 'к', 'ко', 'с', 'со', 'у', 'и', 'а', 'но', 'или', 'не', 'ни', 'при', 'для', 'что', 'как', 'это', 'бы', 'ли', 'же']);
/** So few cases of a participant may be those of a misspelt name. */
const FEW_CASES = 3;
/** So many may still be cases under a misspelt name, when the right one has TIMES_MORE as many. */
const SOME_CASES = 60;
const TIMES_MORE = 10;
/** Courts that name the participants without their numbers. */
/** "Решение: Дело направлено на новое рассмотрение, поскольку ...", "Процессуальные вопросы: ...": what the title says was decided. */
const DECIDED = /(?:Решение|Процессуальные вопросы):\s.*$/s;
const DECISION_CHARS = 300;
/** What this very court decided, by the digest; the title tells how the claims ended in the whole case. */
const OWN_DECISION = 'Решение суда, рассматривающего дело';
const NAMES_ONLY = /^(?:KSOJ\w+|SO(?:CN|DV|KI|PV|SB|SK|SZ|UG|UR|AS)|SARB)$/;
/** Reference material and plans in the bank of the acts. */
const KEPT_TABLE = /^[<"]*Справочная информация/i;
const REFERENCE_PAPER = /^[<"]*(?:Справочная информация|Правовой календарь|Обзор(?!\p{L}* судебной)|Основные направления|Прогноз|Проект)/iu;

/** The number as the cards write it: without "№" and "дело", the letter of an arbitration case in Cyrillic, "УИД" before its number. */
const LATIN: Record<string, string> = { E: 'Э', S: 'С', K: 'К', G: 'Г', A: 'А', D: 'Д', U: 'У', P: 'П', I: 'И', R: 'Р' };
const cyrillic = (letters: string): string => letters.toUpperCase().replace(/[A-Z]/g, (c) => LATIN[c] ?? c);
function asInCards(number: string): string {
  const bare = number.trim().replace(/^(?:по\s+)?(?:дел[оау]\s*)?(?:(?:N|№)\s*(?=[\p{L}\d]))?/iu, '').trim() || number.trim();
  const uid = /^(?:УИД\s*:?\s*)?(\d\d)\s*([A-ZА-Я]{2})(\d{4}-\d\d-\d{4}-\d{6}-\d\d)$/iu.exec(bare);
  if (uid) return `УИД ${uid[1]}${uid[2].toUpperCase()}${uid[3]}`;
  // Latin letters in the numbers of the supreme court; "(4)" counts the appeals, the cards have the number without it.
  const supreme = /^(\d{1,3}-)(\p{L}{2,4})(\d\d-\d+)(?:-([КАKA])(\d+))?(?:\s?\(\d+\))?$/iu.exec(bare);
  if (supreme) return `${supreme[1]}${cyrillic(supreme[2])}${supreme[3]}${supreme[4] ? `-${cyrillic(supreme[4])}${supreme[5]}` : ''}`;
  return bare.replace(/^[AА](?=\d+-\d)/i, 'А').replace(/^F(?=\d\d-\d+\/)/i, 'Ф');
}

/** "Инкотермс 2020" is not the document "Инкотермс 2000". */
function isOtherYear(asked: string, title: string): boolean {
  const year = /(?<!\d)(?:19|20)\d\d(?!\d)/.exec(asked)?.[0];
  return !!year && /(?<![.\d])(?:19|20)\d\d(?!\d)/.test(title) && !title.includes(year);
}
const NAME_NOISE = new Set(['РЕСПУБЛИКИ', 'РЕСПУБЛИКА', 'БЕЛАРУСЬ', 'РОССИЙСКОЙ', 'ФЕДЕРАЦИИ', 'ОБ', 'О', 'В', 'И', 'НА', 'ПО', 'ОТ']);

/**
 * Rerank the best title hits by their cards, so that «гражданский кодекс» gives the code itself and not the
 * articles, answers and court rulings that mention it:
 * - the share of the act's own name made of the searched words (the name is the quoted part of a requisite title,
 *   without the date and number that may follow it);
 * - an act with a number and a plain kind (not «· Статья ·», «· Вопрос-ответ ·», «· Форма ·…») is raised,
 *   unless the caller already filters by kind;
 * - documents of courts (Пленум ВС, Конституционный Суд…) are lowered: they interpret an act, they are not it.
 * With text words as well (`withText`), the hit scores measure the text, not the title: then these card bonuses
 * decide the order and the text score only breaks ties, so that the act itself still comes first.
 * `hits` must be sorted by score; it is re-sorted in place.
 */
const OLD_ACT = '2003';
/** Orders and rules live shorter than laws. */
const OLDER_ACT = '2012';
/** A letter speaks of an act, and these acts only change others: both have its name in theirs. */
const LETTER = /письмо|телеграмма|разъяснени/i;
/** Banks of Moscow, its region and Saint Petersburg: their acts go after the federal one unless the title names a place. */
const REGIONAL = /^(?:MLAW|MOB|SPB|RLAW\w*)$/;
const PLACE = /^(?:МОСК|ПЕТЕРБУРГ|САНКТ|ЛЕНИНГРАД|ОБЛАСТ|КРА[ЙЯЕ]|ГОРОД|МУНИЦИПАЛ)/;
const ABOUT_AN_ACT = /^"?<?(?:"?изменени[ея] (?:N|№) ?\d+ |об? утверждении изменени[йяе] )|^"?<?об? (?:внесении (?:изменени|дополнени)|изменени|дополнени|признании (?:не ?действ|утратив)|отмене|приостановлении|продлении)/i;
/** "Об автомобильных дорогах ... и о внесении изменений в отдельные законодательные акты": what follows the name proper. */
const ALSO_AMENDS = /,?\s+(?:и\s+)?об? (?:внесении изменений|признании утратившими)[^"]*$/i;
/** All the words of the name of a repealed act: it is the one looked for. */
const WHOLE_NAME = 0.9;
function rerankTitleHits(hits: Hit[], forms: Set<string>, kindGiven: boolean, withText: boolean, words: number, budgetAsked = true): void {
  // Titles of decisions name the law they apply, thousands of them: they must not take the places of the acts.
  if (hits.length > TITLE_RERANK) {
    const courts = hits.map((h) => isCourtBank(h.bank));
    const order = [...hits.filter((_, i) => !courts[i]), ...hits.filter((_, i) => courts[i])];
    for (let i = 0; i < order.length; i++) hits[i] = order[i];
  }
  const top = hits.slice(0, TITLE_RERANK);
  const names = (what: RegExp): boolean => [...forms].some((f) => what.test(f));
  const [placeAsked, draftAsked, amendmentAsked] = [names(PLACE), names(/^(?:ЗАКОНО)?ПРОЕКТ(?:А|У|ОМ|Е|Ы|ОВ|АМ|АМИ|АХ)?$/), names(/^ВНЕСЕНИ/)];
  const lawAsked = names(/^ЗАКОН(?:А|У|ОМ|Е|Ы)?$/);
  const bonusOf = new Map<Hit, number>();
  for (const h of top) {
    let bonus = 0;
    try {
      const card = lib.findBank(h.bank)!.bank.card(h.id);
      const title = (card.title ?? '').replace(/\([^()]*\)/g, ' ');
      const quote = title.indexOf('"');
      const end = title.lastIndexOf('"');
      const name = (end > quote ? title.slice(quote, end) : title).replace(ALSO_AMENDS, '');
      const isNumbered = !isRuling(h.bank, card) && card.number.length > 0 && !(card.kind[0] ?? '·').trim().startsWith('·');
      const wordsOf = (text: string): string[] =>
        (text.match(/[\p{L}\p{N}]+/gu) ?? []).map((t) => t.toUpperCase().replace(/Ё/g, 'Е')).filter((t) => !NAME_NOISE.has(t) && !/^\d+$/.test(t));
      const share = (text: string): number => {
        const tokens = wordsOf(text);
        // All the words in a row name one of the things the act approves: «Об утверждении Правил ... и Правил ...».
        let row = 0;
        if (words >= WORDS_IN_A_ROW && !(card.kind[0] ?? '·').trim().startsWith('·') && tokens.some((t) => (row = forms.has(t) ? row + 1 : 0) >= words)) return 0.9;
        // Or close together: «Порядка проведения обязательных предварительных и периодических медицинских осмотров работников».
        if (words >= WORDS_IN_A_ROW && isNumbered && tokens.some((_, i) => forms.has(tokens[i]) && tokens.slice(i, i + words * 2).filter((x) => forms.has(x)).length >= words)) return 0.85;
        return tokens.length ? tokens.filter((t) => forms.has(t)).length / tokens.length : 0;
      };
      // «Об утверждении Правил ... (вместе с "Правилами содержания общего имущества ...")»: the rules are in this act.
      const together = /\(вместе с (.+)\)/.exec(card.title ?? '')?.[1] ?? '';
      const own = share(name);
      bonus += 6 * Math.max(own, ...[...together.matchAll(/"([^"]+)"/g)].map((m) => share(m[1])));
      const kind = card.kind[0]?.trim() ?? '';
      // A constitution has no number.
      // A decision about an act names it whole and is not the act.
      const decision = isRuling(h.bank, card);
      // The customs code of the union has no number either: it is an annex to a treaty.
      const code = card.kind.some((k) => /^Кодекс/i.test(k.trim())) && /^"[^"]*кодекс/i.test(title);
      const treaty = /^(?:Соглашение|Конвенция|Договор|Протокол)/i.test(kind) && /^"?(?:<[^>]*>\s*)?(?:Соглашение|Конвенция|Договор|Протокол)/i.test(title);
      const isAct = !decision && (card.number.length > 0 || code || treaty || /^Конституция/i.test(kind)) && !!kind && !kind.startsWith('·');
      if (isAct && !kindGiven) bonus += card.kind.some((k) => LETTER.test(k)) ? (own >= 0.9 && words >= WORDS_IN_A_ROW ? 0 : -2) : code || treaty || MAIN_KINDS.test(kind) ? 5 : 3;
      // "О внесении изменений в Федеральный закон "О внесении изменений ..."" is not the law whose name it holds.
      if (ABOUT_AN_ACT.test(name) && (!amendmentAsked || name.slice(1).includes('"'))) bonus -= 4;
      // The treaty itself before the acts that ratified it.
      if (/^\W*О (?:ратификации|подписании|внесении на ратификацию)/i.test(name) && !names(/^(?:РАТИФИКАЦ|ПОДПИСАН)/)) bonus -= 4;
      if (REGIONAL.test(h.bank) && !placeAsked) bonus -= 2;
      if (lawAsked && isAct && MAIN_KINDS.test(kind)) bonus += 3;
      // Of acts with the same name the federal one goes before those of the regions.
      if (isAct && card.kind.some((k) => /^(Кодекс|Федеральный|Конституция)/i.test(k.trim()))) bonus += 0.5;
      if (decision) bonus -= 4;
      if (h.notInForce) bonus -= isAct && words >= WORDS_IN_A_ROW && wordsOf(name).filter((t) => forms.has(t)).length >= wordsOf(name).length * WHOLE_NAME ? 2 : 5;
      // A budget with its annexes holds the words of every subject.
      if (withText && !budgetAsked && /^\W*Об? (?:[^"]{0,40}бюджете|(?:утверждении отчета об )?исполнении [^"]{0,40}бюджета)/i.test(name)) bonus -= 8;
      if (DRAFT_BANKS.has(h.bank)) bonus += draftAsked ? 5 : -5;
      else if (!kindGiven) {
        // Nobody has touched it for long: as a rule a later act has taken its place, though none repealed it.
        const touched = card.editionDate ?? card.date ?? '';
        if (isAct && !h.notInForce && !MAIN_KINDS.test(kind)) bonus -= touched < OLD_ACT ? 3.5 : touched < OLDER_ACT ? 1.5 : 0;
        else if (isAct && !h.notInForce && touched < OLD_ACT) bonus -= 3;
      }
    } catch {
      // a card that cannot be read keeps its index score
    }
    if (withText) bonusOf.set(h, Math.round(bonus * 2) / 2);
    else h.score += bonus;
  }
  const b = (h: Hit): number => bonusOf.get(h) ?? 0;
  top.sort((x, y) => b(y) - b(x) || y.score - x.score || y.date - x.date);
  // Element by element: spreading a list of 100 000 hits into splice overflows the stack.
  for (let i = 0; i < top.length; i++) hits[i] = top[i];
}

/** Statuses of a document other than plainly in force, by the code of its card. */
const STATUS_WORDS: Record<number, string> = {
  1: 'no longer in force: repealed or overturned',
  3: 'not yet in force',
  33: 'no longer applied: its time or purpose has passed',
  37: 'changed or overturned in part',
  61: 'not applied: lost force in fact or declared unlawful by a court',
};
const REASON_CHARS = 900;

/** A line of the notes by which an act in force is not applied, wholly or in part, or ends on a day to come. */
const NOT_APPLIED = /^(?:данн\p{L}+ |настоящ\p{L}+ )?(?:соглашение|договор|конвенция|протокол|документ) приостанавливает|^(?:действие |статья |статьи |пункты? |части? |положения )[^.]{0,250}приостановлен[аоы]?(?!\p{L})|^о приостановлении действия|^срок действия (?:(?:данного|настоящего) )?документа ограничен|^(?:в соответствии с .{0,300} )?(?:(?:данный|настоящий) )?документ (?:фактически )?(?:не применяется|не подлежит применению|утратил силу|утрачивает силу|прекратил действие|прекращает действие)/iu;
const cutReason = (s: string): string => (s.length > REASON_CHARS ? `${s.slice(0, REASON_CHARS)} …` : s);

/** Status of a document that is not simply in force, and what took the force away. */
/** The whole reason of the status; that of a change in part stands in the notes only. */
function reasonOf(c: Card): string {
  // A later court may have left the decision "без изменения" after another one changed it.
  const changed = (l: string): boolean => /(?<!без )(?:измен|отмен)/i.test(l);
  return c.statusCode === 37 && !changed(c.statusReason) ? (c.notes.split('\n').find(changed) ?? c.statusReason) : c.statusReason;
}

function statusOf(c: Card): { status?: string; status_reason?: string; validity_note?: string } {
  const status = STATUS_WORDS[c.statusCode ?? 0];
  if (!status) {
    const notes = c.notes.split('\n').map((l) => l.trim()).filter((l) => NOT_APPLIED.test(l));
    return notes.length ? { validity_note: cutReason(notes.slice(0, 3).join(' ')) } : {};
  }
  const reason = reasonOf(c);
  return { status, ...(reason ? { status_reason: cutReason(reason) } : {}) };
}

/** Decisions of other instances in the same case: "Б=ARB_Д=658293", each ended by 0; the letters around the code are not ASCII. */
const F_OTHER_INSTANCES = 86;

/** The act the reason names first: "от 01.10.2025 N 304-ЭС19-19694(4)", "... N 304-ЭС25-9600(1,2)", "от 14.05.2026 по делу N 88-13846/2026". */
const REASON_ACT = /от (\d\d)\.(\d\d)\.(\d{4})(?: по делу)? N ((?:\([^()\s]*\)|[^\s,;(])+)/;

const REASON_DAY = /от (\d\d)\.(\d\d)\.(\d{4})(?!\d)(?!.* N )/;
/** "УИД 77RS0020-02-2022-004360-85": the same through all the courts. */
const uidOf = (card: Card): string | undefined => card.number.find((n) => n.startsWith('УИД '));

/** Decisions of that number and day, looked for in the banks of courts: commercial courts and УФАС do not name the other instances. */
function byReason(b: Bank, reason: string, card: Card): { bank: Bank; id: number }[] {
  const m = REASON_ACT.exec(reason) ?? REASON_DAY.exec(reason);
  const base = m && lib.findBank(b.name)?.base;
  // "Определением ... суда от 29.02.2024": without its number the act is known by that of the case.
  const number = m?.[4] ?? uidOf(card);
  if (!base || !number) return [];
  const [, day, month, year] = m;
  const courts = base.installedBanks().filter((x) => isCourtBank(x.name) && !x.problem() && indexOf(x).searchable && !waitsForTables(x));
  const skip = banksToSkip(courts, { number, text: [], title: [], morphology: false });
  return courts
    .filter((x) => !skip.has(x))
    .flatMap((x) => [...indexOf(x).numberIds(number)].filter((id) => x.has(id) && (x.card(id).date === `${year}-${month}-${day}` || x.card(id).title.includes(`${day}.${month}.${year}`))).map((id) => ({ bank: x, id })));
}

/** The installed acts that overturned or changed a decision: those that the reason names by number and date. */
function overturnedBy(b: Bank, id: number, card: Card): { overturned_by?: Record<string, unknown>[] } {
  const overturned = card.statusCode === 1 || card.statusCode === 37 || (b.name === 'PAS' && card.statusCode === 61);
  if (!overturned || !(isCourtBank(b.name) || b.name === 'PAS')) return {};
  try {
    const pairs = b.cardFields(id).get(F_OTHER_INSTANCES)?.toString('latin1').matchAll(/=([A-Z\d]+)_[^=\0]*=(\d+)/g) ?? [];
    // The notes also name the courts that left the decision as it was.
    const reason = reasonOf(card);
    const out: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    const add = (other: Bank, number: number): void => {
      const act = other.card(number);
      // It has the number and the day of the act it corrects.
      if (/(?<!\p{L})об исправлении\s+(?:\p{L}+\s+){0,3}(?:опечат|опис|арифметическ|технич)/iu.test(act.title ?? '')) return;
      // The card of a cassation decision has the day of its full text, the reason that of the title.
      const days = [act.date?.split('-').reverse().join('.'), /(?<!\p{L})от (\d\d\.\d\d\.\d{4})/u.exec(act.title)?.[1]];
      if (!days.some((d) => d && reason.includes(d)) || (act.date ?? '') < (card.date ?? '')) return;
      if (act.number.length && !act.number.some((n) => reason.includes(n)) && (reason.includes(' N ') || !uidOf(card) || uidOf(act) !== uidOf(card))) return;
      // One act may stand in two banks.
      const key = `${act.date} ${act.number.join()}`;
      if (seen.has(key)) return;
      seen.add(key);
      const { link, title } = brief(other, number);
      out.push({ bank: other.name, id: number, ...(link ? { link } : { title }) });
    };
    for (const [, name, number] of pairs) {
      const other = lib.findBank(name)?.bank;
      if (other && !other.problem() && other.has(Number(number))) add(other, Number(number));
    }
    if (!out.length) for (const { bank, id: found } of byReason(b, reason, card)) add(bank, found);
    return out.length ? { overturned_by: out } : {};
  } catch {
    return {}; // the reason is said all the same
  }
}

/** Consultations whose norms are named, acts of them all, places of one act, and the time for that. */
const CITING = 5;
const CITED_ACTS = 4;
const CITED_PLACES = 3;
const CITED_TIME = 4000;
const CITED_NOTE = 'acts in force and their articles that consultations on similar questions refer to: a second opinion beside the acts found by legal_query. The consultations may be on something else: read the article before relying on it';

/** The norms the closest consultations rest on, with links to the very articles. */
function citedByAnswers(from: { bank: string; id: number }[], about: string[]): Record<string, unknown> | undefined {
  const docs = from.slice(0, CITING).map((r) => lib.findBank(String(r.bank))).map((f, k) => ({ base: f?.base, bank: f?.bank, id: Number(from[k].id) }));
  const base = docs[0]?.base;
  if (!base) return undefined;
  try {
    const acts = actsCited(base, docs.filter((d): d is { base: Base; bank: Bank; id: number } => d.base === base && !!d.bank), about, CITED_ACTS, CITED_PLACES, CITED_TIME);
    if (!acts.length) return undefined;
    const linkTo = (b: Bank, id: number, p: { label: number; text: string; paragraph: number }): string => {
      const url = labelUrl(base.root, b.name, id, p.label, LINK_PORT);
      return `${url ? markdownLink(p.text, url) : p.text}, paragraph ${p.paragraph}`;
    };
    return {
      note: CITED_NOTE,
      acts: acts.map((a) => {
        const { link, title } = brief(a.bank, a.id);
        return { bank: a.bank.name, id: a.id, ...(link ? { link } : { title }), cited_by: a.by, ...(a.places.length ? { places: a.places.map((p) => linkTo(a.bank, a.id, p)) } : {}) };
      }),
    };
  } catch {
    return undefined; // a help, not a part of the answer
  }
}

/** What a reader of any part of the document must know: its status and the period of the edition. */
/** Time for looking whether the norms of consultations changed: of one document, of a page of them. */
const NORMS_TIME = 3000;
const NORMS_SHOWN = 5;
const NORMS_IN_A_LIST = 2;
/** Years after which an answer without a reference is named as one that cannot be checked. */
const OLD_ANSWER = 2;
const NORMS_NOTE = 'norms_changed_since: the text the consultation refers to (any part of the article when it refers to the article as a whole) has changed since it was written, or the act is no longer in force; "from" is the first day of the present text, earlier facts are under an older one, and there may have been several changes. Check its answer against the edition in force (read) before relying on it. No mark is no proof that nothing changed, and of a book only the places near the paragraph shown are looked at: a mark on one norm does not clear the others';

/** The norms a consultation rests on that changed after it, as links to their present text; nothing for other documents. */
function changedNorms(b: Bank, id: number, checker?: NormChecker, most = NORMS_SHOWN, within?: [number, number]): { norms_changed_since?: string[]; names_no_norm?: string } {
  const base = ANSWER_BANKS.test(b.name) ? lib.findBank(b.name)?.base : undefined;
  if (!base) return {};
  try {
    const looks = checker ?? new NormChecker(base, NORMS_TIME);
    const norms = looks.changedSince(b, id, within);
    const written = b.card(id).date ?? '';
    if (!norms.length) return !within && !looks.looked && !looks.ranOut && written && written < `${Number(today().slice(0, 4)) - OLD_ANSWER}` ? { names_no_norm: `written in ${written.slice(0, 4)} and links to no norm: whether it still holds cannot be told, check it against the law in force` } : {};
    const said = norms.slice(0, most).map((n) => {
      if (n.ended) {
        const url = urlOf(n.bank, n.id);
        const title = (n.bank.card(n.id).title ?? '').replace(/ \((?:с изм|вместе с).*$/, '');
        return `${url ? markdownLink(title, url) : `${title} (${n.bank.name} ${n.id})`}: no longer in force after ${n.ended.last}${n.ended.reason ? `. ${n.ended.reason}` : ''}`;
      }
      const from = looks.changedFrom(n, b, id);
      const title = `${n.article}, ${(n.bank.card(n.id).title ?? '').replace(/ \((?:с изм|вместе с).*$/, '')}`;
      const url = n.gone ? urlOf(n.bank, n.id) : labelUrl(base.root, n.bank.name, n.id, n.label, LINK_PORT);
      if (n.gone) return `${url ? markdownLink(title, url) : `${title} (${n.bank.name} ${n.id})`}: ${n.gone === 'article' ? 'this article is no longer in force' : 'the paragraph referred to is not in the article any more'}${from ? `, since ${from}` : ''}`;
      return `${url ? markdownLink(title, url) : `${title} (${n.bank.name} ${n.id})`}, paragraph ${n.paragraph}, ${from ? `changed from ${from}${n.amended ? ` (act of ${n.amended})` : ''}` : n.amended ? `amended by an act of ${n.amended}` : 'changed since'}`;
    });
    if (norms.length > most) said.push(`… ${norms.length} in all`);
    if (!within && looks.partly) said.push('… only a part of the references of this document was looked at');
    return { norms_changed_since: said };
  } catch {
    return {}; // a help, not a part of the document
  }
}
/** Places of a book looked at for one answer. */
const PLACES_LOOKED_AT = 6;
/** The changed norms near several places of a book, each once. */
function changedAround(b: Bank, id: number, places: number[]): { norms_changed_since?: string[] } {
  const base = lib.findBank(b.name)?.base;
  if (!base) return {};
  const checker = new NormChecker(base, NORMS_TIME);
  const said = new Set(places.slice(0, PLACES_LOOKED_AT).flatMap((at) => changedNorms(b, id, checker, NORMS_SHOWN, placeInBook(b, id, at)).norms_changed_since ?? []).filter((s) => !s.startsWith('…')));
  return said.size ? { norms_changed_since: [...said] } : {};
}
const withNote = (marks: { norms_changed_since?: string[] }): Record<string, unknown> => (marks.norms_changed_since ? { ...marks, norms_note: NORMS_NOTE } : {});

/** A longer document is a book: the changed norms of the place read are told, not those of its first chapters. */
const BOOK = 1500;
/** Paragraphs around a place whose references count as those of the place. */
const AROUND_A_PLACE = 20;
const placeInBook = (b: Bank, id: number, from: number, to = from): [number, number] | undefined => (ANSWER_BANKS.test(b.name) && b.paragraphs(id).length > BOOK ? [from - AROUND_A_PLACE, to + AROUND_A_PLACE] : undefined);

function validity(b: Bank, id: number, card = b.card(id), within?: [number, number]): Record<string, unknown> {
  // An act that waited for its day may have come into force since the update: the period says it.
  return { ...(card.statusCode === 3 ? {} : statusOf(card)), ...overturnedBy(b, id, card), ...endedEdition(b, id, card), ...nextEdition(b, id, card), ...withNote(changedNorms(b, id, undefined, NORMS_SHOWN, within)) };
}

const RENUMBERED_SHOWN = 20;
/** Days before the end of an edition from which the next one is named. */
const SOON = 370;
/** The edition that takes over on a known day: a change adopted and still to come. */
function nextEdition(b: Bank, id: number, card: { editionFrom: string | null; editionTo: string | null }): { next_edition?: Record<string, unknown> } {
  const to = card.editionTo;
  if (!to || to < today() || (card.editionFrom ?? '') > today() || Date.parse(to) - Date.now() > SOON * 86_400_000) return {};
  try {
    const next = editions(b, id).editions.filter((e) => e.from && e.from > to).sort((x, y) => x.from!.localeCompare(y.from!))[0];
    if (!next) return {};
    const url = urlOf(b, next.id);
    return { next_edition: { id: next.id, from: next.from, ...(url ? { url } : {}) } };
  } catch {
    return {}; // the period of the edition is said all the same
  }
}

/** Updates come about monthly; a database older than this missed at least two of them. */
const STALE_DAYS = 70;

/** Newest content date among the usable banks of a database, YYYY-MM-DD. */
function baseCurrentAsOf(base: Base): string | null {
  // Every search says how old the database is: the 130 files are read again only after one of the database was written.
  const last = lib.lastWrites().get(base) ?? 0;
  const known = currentAsOf.get(base);
  if (known?.last === last && !lib.updating(base)) return known.value;
  const value =
    base
      .installedBanks()
      .filter((b) => !b.problem())
      .map((b) => b.snapshotDate())
      .filter((d): d is string => !!d)
      .sort()
      .pop() ?? null;
  currentAsOf.set(base, { last, value });
  return value;
}
/** Changes adopted after this day are not in the database: "no change" is said of the time before it. */
const asOfBank = (b: Bank): string | undefined => {
  const base = lib.findBank(b.name)?.base;
  return (base && baseCurrentAsOf(base)) ?? undefined;
};
const currentAsOf = new WeakMap<Base, { last: number; value: string | null }>();

/** One line for the user when the database content is older than STALE_DAYS, else undefined. */
function staleWarning(base: Base): string | undefined {
  if (lib.updating(base)) {
    return `The database ${base.root} is being updated right now: results may be incomplete. Repeat the search in a few minutes if it matters.`;
  }
  const asOf = baseCurrentAsOf(base);
  if (!asOf) return undefined;
  const days = Math.floor((Date.now() - Date.parse(`${asOf}T00:00:00`)) / 86_400_000);
  if (days <= STALE_DAYS) return undefined;
  return `Current as of ${asOf} (${days} days ago), later acts are missing: tell the user once and suggest the ConsultantPlus update.`;
}
const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

/**
 * The work of the tools is written as parts; the eight tools below are built from them. Fewer tools,
 * each named after the subject, help a chat find this server before its tools are loaded.
 */
type Shape = Record<string, z.ZodTypeAny>;
const parts = new Map<string, { schema: z.ZodObject<Shape>; run: (args: never) => Promise<Content> }>();
function part<A>(name: string, config: { inputSchema: Shape }, run: (args: A) => Promise<Content>): void {
  parts.set(name, { schema: z.object(config.inputSchema), run: run as (args: never) => Promise<Content> });
}
/** Runs a part with the arguments it knows; its own defaults fill the rest. */
function runPart(name: string, args: Record<string, unknown>): Promise<Content> {
  const p = parts.get(name)!;
  const known = Object.fromEntries(Object.entries(args).filter(([k, v]) => k in p.schema.shape && v !== undefined));
  const parsed = p.schema.safeParse(known);
  if (!parsed.success) return Promise.resolve(fail(parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')));
  return p.run(parsed.data as never);
}

part(
  'list_banks',
  {
    inputSchema: { banks: z.enum(['names', 'counts']).optional() },
  },
  guarded(({ banks }: { banks?: 'names' | 'counts' }) => {
    if (!lib.bases.length) return noBase();
    const databases = lib.bases.map((base) => {
      const installed = base.installedBanks();
      const readable = installed.filter((b) => !b.problem());
      return {
        root: base.root,
        country: countryOf(base),
        current_as_of: baseCurrentAsOf(base),
        warning: staleWarning(base),
        indexing: indexingMessage(installed),
        bank_count: readable.length,
        // A chat rarely needs the list (a search looks in every bank), and it is thousands of characters.
        banks:
          banks === 'counts'
            ? readable.map((b) => ({ bank: b.name, title: safeTitle(b), documents: listedCount(b), current_as_of: b.snapshotDate() }))
            : banks === 'names'
              ? describeBanks(readable.map((b) => ({ code: b.name, title: safeTitle(b) })))
              : undefined,
      };
    });
    return { server_version: SERVER_VERSION, new_version: newRelease(SERVER_VERSION), databases, ...(lib.missing.length ? { missing_folders: lib.missing } : {}) };
  }),
);

part(
  'set_base_path',
  {
    inputSchema: { path: z.string().describe('Installation folder, e.g. D:\\Consultant') },
  },
  guarded(({ path }: { path: string }) => {
    const base = lib.add(path);
    lib.remember(path);
    return { root: base.root, banks: base.installedBanks().map((b) => b.name) };
  }),
);

part(
  'get_card',
  {
    inputSchema: {
      bank: bankArg.optional(),
      id: idArg.optional(),
      items: z
        .array(z.object({ bank: bankArg, id: idArg }))
        .min(1)
        .max(MAX_BRIEF_CARDS)
        .optional()
        .describe('Instead of bank and id: several documents, each as a brief card (no topics, judges, ИНН, arguments and evidence), to compare cases in one call'),
    },
  },
  guarded(({ bank, id, items }: { bank?: string; id?: number; items?: { bank: string; id: number }[] }) => {
    if (items) return { cards: items.map((i) => briefCard(i.bank, i.id)) };
    if (bank === undefined || id === undefined) throw new CallError('Give bank and id, or items');
    const b = resolveBank(bank);
    const view = Object.assign(cardView(b, id), endedEdition(b, id, b.card(id)));
    const files = safeAttachments(b, id).map((f) => f.name);
    if (files.length) Object.assign(view, { attachments: files.length > 20 ? [...files.slice(0, 20), `… ${files.length} in all`] : files });
    const url = urlOf(b, id);
    return url ? { ...view, link: markdownLink(view.title ?? `${b.name} ${id}`, url) } : view;
  }),
);

const PICTURES_NOTE = `${PICTURE} = a number, sign or formula that is a picture in the database and cannot be read here: do not guess it, the link opens the place`;
const FORMULAS_NOTE = 'formulas are drawn in the database and written out here in one line: _ below, ^ above, a/b a fraction, ∑_{from}^{to}';
/** A paragraph with the formulas that are pictures in the database; where none is kept a mark for what seems to be missing. */
function shownAt(b: Bank, id: number, i: number): string {
  const all = b.paragraphs(id);
  const formulas = formulasOf(b, id);
  return formulas ? formulas.into(i, all[i]) : markedAt(all, i, b.name === 'STR');
}
/** An excerpt of a paragraph the same way. */
function excerptAt(b: Bank, id: number, i: number, text: string): string {
  const formulas = formulasOf(b, id);
  return (formulas && formulas.intoExcerpt(i, b.paragraphs(id)[i] ?? '', text)) ?? markPictures(text, b.name === 'STR');
}
/** What a reader must know of the formulas in the lines shown. */
function aboutPictures(b: Bank, id: number, lines: string[]): { formulas?: string; pictures?: string } {
  return {
    ...(lines.some((l) => /[_^][{\p{L}\d]|[∑∏√∫]/u.test(l)) && formulasOf(b, id) ? { formulas: FORMULAS_NOTE } : {}),
    ...(lines.some((l) => l.includes(PICTURE)) ? { pictures: PICTURES_NOTE } : {}),
  };
}

part(
  'read_document',
  {
    inputSchema: {
      bank: bankArg,
      id: idArg,
      from_paragraph: z.number().int().min(0).default(0).describe('Index of the first paragraph to return'),
      max_chars: z.number().int().min(500).max(100000).default(20000).describe('Approximate size limit of the returned text'),
    },
  },
  guarded(({ bank, id, from_paragraph, max_chars }: { bank: string; id: number; from_paragraph: number; max_chars: number }) => {
    const b = resolveBank(bank);
    const size = b.paragraphs(id).length;
    if (from_paragraph && from_paragraph >= size) throw new CallError(`the document has ${size} paragraphs (0..${size - 1})`);
    const page = b.page(id, from_paragraph, max_chars);
    const card = b.card(id);
    const header = {
      bank: b.name,
      id,
      title: card.title,
      ...validity(b, id, card, placeInBook(b, id, page.from, (page.next ?? page.totalParagraphs) - 1)),
      paragraphs: `${page.from}..${(page.next ?? page.totalParagraphs) - 1} of ${page.totalParagraphs}`,
      numbers: '[n] is the number of the paragraph, every tenth has it unless it is empty; it is not in the text. Counting from it, count the empty lines too, but not the notes in {braces}',
      total_chars: page.totalChars,
      next_paragraph: page.next,
      url: urlOf(b, id, page.from),
    };
    const notes = safeNotes(b, id);
    const lines = page.paragraphs.flatMap((p, k) => [...noteLine(notes, page.from + k), `${(page.from + k) % 10 === 0 && p.trim() ? `[${page.from + k}] ` : ''}${shownAt(b, id, page.from + k)}`]);
    if (page.next === null) lines.push(...noteLine(notes, page.totalParagraphs));
    Object.assign(header, aboutPictures(b, id, lines));
    return `${JSON.stringify(header)}\n\n${lines.join('\n')}`;
  }),
);

part(
  'find_in_document',
  {
    inputSchema: {
      bank: bankArg,
      id: idArg,
      contains: z.array(z.string().min(1)).min(1).max(8).describe('Substrings that must all occur in the paragraph; of a long paragraph the places around them are shown, […] = cut'),
      from_paragraph: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(200).default(20),
      context: z.number().int().min(0).max(20).default(0).describe('Neighbouring paragraphs to include on each side'),
    },
  },
  guarded(({ bank, id, contains, from_paragraph, limit, context }: { bank: string; id: number; contains: string[]; from_paragraph: number; limit: number; context: number }) => {
    const b = resolveBank(bank);
    // "450 миллионов" of the question is "450 млн." of the act, "50 000" its "пятидесяти тысяч".
    let ways = contains.map((c) => wanted(c));
    let searchSyntax = false;
    // In a table with its values out of place the next paragraph is of another row: the note above it has the rows.
    const shuffled = shuffledYearTables(b.paragraphs(id));
    const look = (): ReturnType<typeof b.grep> => b.grep(id, ways.map((w) => (p: string) => w.test(evenly(p))), Infinity, 0, from_paragraph).filter((h) => h.through === undefined || !shuffled.some((t) => h.index >= t.from && h.through! <= t.to));
    let every = look();
    let inside = false;
    if (!every.length && contains.some((c) => /[|"«»*]/.test(c))) {
      // Written as for search: "a|b" is either of them, quotes and asterisks are no part of the text.
      const either = contains.map((c) => c.split('|').map((x) => x.replace(/["«»*()]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean));
      if (either.every((e) => e.length)) {
        ways = either.map((e) => anyOf(e.map((x) => wanted(x))));
        every = look();
        searchSyntax = true;
        contains = either.flat();
      }
    }
    if (!every.length && !searchSyntax && contains.some((c) => /\d/.test(c))) {
      // Part of a longer number, when nothing else is there.
      ways = contains.map((c) => wanted(c, true));
      every = look();
      inside = every.length > 0;
    }
    const asWritten = new Map<string, number>();
    for (const h of every) for (const w of ways) for (const f of w.forms(evenly(h.text))) if (f !== w.asked) asWritten.set(f, (asWritten.get(f) ?? 0) + 1);
    const written = [...asWritten].sort((x, y) => y[1] - x[1]).map(([f]) => f);
    const places = [...contains, ...written];
    const hits = every.slice(0, limit);
    const notes = safeNotes(b, id);
    const all = b.paragraphs(id);
    const last = hits[hits.length - 1];
    const next = every.length > limit ? (last.through ?? last.index) + 1 : undefined;
    // Changes to come and doubts of the editors stand in their notes, not in the text.
    // A year asked for stands in the dates of the notes: "С 01.01.2027 ... утрачивает силу".
    const years = contains.map((c) => (/^\s*20\d\d\s*$/.test(c) ? new RegExp(`(?<!\\d)\\d\\d\\.\\d\\d\\.${c.trim()}(?!\\d)`) : undefined));
    const noted = [...notes].filter(([i, note]) => i >= from_paragraph && ways.every((w, k) => w.test(evenly(note)) || years[k]?.test(note)));
    const inNotes = noted
      .slice(0, limit)
      .map(([index, note]) => ({ index, note: aroundMatches(note, [...contains, ...ways.flatMap((w) => w.forms(evenly(note)))]) ?? note, url: urlOf(b, id, Math.min(index, all.length - 1)) }));
    // Reviews and decisions quote articles, they have none.
    const headings = isCourtBank(b.name) ? [] : outline(all);
    const articleOf = (index: number): { article?: string; annex?: string } => {
      const h = headings.filter((x) => x.paragraph <= index).pop();
      return h?.unit === 'article' ? { article: h.number } : h?.unit === 'annex' ? { annex: h.number || '1' } : {};
    };
    // Empty cells of a table take no room of the context.
    const filled: number[] = [];
    if (context) all.forEach((p, i) => (p.trim() || formulasOf(b, id)?.has(i)) && filled.push(i));
    const placeOf = (index: number): number => filled.indexOf(index);
    // With context the matches near each other make one passage, or the same paragraphs would come several times.
    const around = (): Record<string, unknown>[] =>
      passages(hits.map((h) => ({ index: placeOf(h.index), through: h.through === undefined ? undefined : placeOf(h.through) })), context, filled.length).map((p) => {
        const [from, to, matches] = [filled[p.from], filled[p.to - 1] + 1, p.matches.map((k) => filled[k])];
        const lines: string[] = [];
        for (let i = from; i < to; i++) {
          const whole = shownAt(b, id, i);
          const text = aroundMatches(whole, places) ?? whole;
          if (text.trim()) lines.push(...noteLine(notes, i), `[${i}] ${text}`);
        }
        return { matches: matches.map((index) => ({ index, ...articleOf(index), url: urlOf(b, id, index) })), ...aboutPictures(b, id, lines), text: lines.join('\n') };
      });
    return {
      bank: b.name,
      id,
      ...validity(b, id, undefined, hits.length ? placeInBook(b, id, hits[0].index) : undefined),
      ...(hits.length > 1 && placeInBook(b, id, 0) ? withNote(changedAround(b, id, hits.map((h) => h.index))) : {}),
      found: every.length,
      ...(written.length ? { found_as: written.slice(0, WAYS_SHOWN), found_note: 'the document writes the number in these ways too: found counts them all' } : {}),
      ...(searchSyntax ? { syntax_note: 'contains takes plain substrings: | was read as "either of them", quotes and * were left out' } : {}),
      ...(inside ? { found_note: 'only inside of longer numbers: the number itself is not in the document' } : {}),
      ...(next === undefined ? {} : { shown: hits.length, next_paragraph: next, note: 'for the rest repeat with from_paragraph = next_paragraph' }),
      // Which of the substrings is in the way.
      ...(every.length || contains.length < 2 || searchSyntax ? {} : { paragraphs_with_each: Object.fromEntries(contains.map((c, i) => [c, all.filter((p) => ways[i].test(evenly(p))).length])) }),
      ...(context ? { passages: around() } : {}),
      paragraphs: context ? undefined : hits.map((h) => {
        const note = notes.get(h.index);
        const whole = h.through === undefined ? shownAt(b, id, h.index) : `${shownAt(b, id, h.index)}\n${shownAt(b, id, h.through)}`;
        const cut = aroundMatches(whole, places);
        const { index, ...rest } = h;
        return { index, ...articleOf(index), ...rest, text: cut ?? whole, ...(cut ? { whole_paragraph_chars: h.text.length } : {}), ...(note ? { note } : {}), url: urlOf(b, id, h.index) };
      }),
      ...(inNotes.length ? { ...(noted.length > inNotes.length ? { editors_notes_found: `${noted.length}, the first ${inNotes.length} are shown: a larger limit or from_paragraph gives the rest` } : {}), in_editors_notes: inNotes } : {}),
    };
  }),
);

part(
  'search',
  {
    inputSchema: {
      query: z.string().optional().describe('Words of the document text, e.g. "возмещение убытк*". The words of an alternative in parentheses may stand anywhere unless they are quoted or mode=phrase. A list of references separated by ";" is checked one by one (references). An act, article, point or annex named in it ("п. 5 ч. 1 ст. 93 44-ФЗ") comes in named_act with the paragraph; known_as = documents the editors call so; similar_questions = answers with a title close to the question; acts_by_title = acts, reference tables and digests of changes that bear the name asked for; forms = forms of the paper asked for'),
      title: z.string().optional().describe('Words of the document title, same syntax, e.g. "кодекс гражданск* судопроизводств*"'),
      number: z.string().optional().describe('Document number exactly as written, e.g. "359-З"'),
      party: z
        .string()
        .optional()
        .describe('Participant of a court case: company or person ("Агропромгаз", "Иванов Петр"), optionally with the role ("Агропромгаз ответчик"), or an ИНН / ОГРН. All words, in the form written in the case (nominative); * = any ending. Many cases list no participants: also try the name in query. Results show the participant with the role in party; found by ИНН / ОГРН without it = the case mentions the company, role not recorded'),
      judge: z
        .string()
        .optional()
        .describe('Court cases: judge of this very decision, not of the courts below: "Осинова И.В." (surname first; without initials namesakes come too; * = any ending); several names = all of them in one bench. Combine with dispute, outcome, banks, first_court or overturned. The database records the judges of most decisions, of the commercial cassation courts of the Volga and West Siberian circuits (APV, AZS) only of 6 in 10: also try the surname in query. How often a judge decided one way is not to be concluded from the counts alone'),
      overturned: z.boolean().default(false).describe('Court and competition authority cases: only decisions that a higher court later overturned or changed, wholly or in part (overturned_by in card names the act). Not the same as outcome="отменено или изменено": there this very decision overturned another one'),
      first_court: z.string().optional().describe('Court cases: words of the name of the court that heard the case first: "Перовский районный", "Арбитражный суд г. Москвы"; the decisions found are of the higher courts too. Not recorded for the supreme courts; exact names: vocabulary field=first_court with bank'),
      kind: z.string().optional().describe('Part of the document kind, e.g. "постановление"; see vocabulary'),
      authority: z.string().optional().describe('Part of the issuing authority name, e.g. "Совет Министров"; see vocabulary'),
      topic: z.string().optional().describe('Subject in the classifier of the database, words or number of a rubric: "средний заработок", "3.12.4.1"; keyword of УФАС cases, account ("план счетов 60"); includes the rubrics below it. For any kind of document, also when its text does not use the words. See vocabulary'),
      dispute: z.string().optional().describe('Court cases: category of the dispute, words of the rubric and the ones above it: "поставка неустойка", "незаконным увольнения прогул", "неосновательное обогащение". A word also finds rubrics that only contain it (поставка: электроэнергии, для госнужд...); the exact name of a rubric in quotes leaves them out: "\"поставка\" неустойка". rubrics in the answer shows what was taken. See vocabulary'),
      outcome: z.string().optional().describe('Court and competition authority cases: result, words of one of: удовлетворены полностью, удовлетворены частично, исковых требований отказано, прекращено, новое рассмотрение, отменено или изменено, привлечено, обвинительный, оправдательный, нарушение выявлено, нарушение не выявлено. It is the result for the claimant, whoever that is (tax office, bankruptcy manager...), and of the whole case as the editors marked it: name the kind of claim in dispute; with several claims it may belong to another one than dispute names, and удовлетворены полностью also stands on claims granted for a smaller sum or period, отказано on some where only the appeal was refused: check the text (read find "частично", "в остальной части"). All results: vocabulary field=outcome'),
      date_from: isoDate.optional().describe('Earliest document date, YYYY-MM-DD. For courts of general jurisdiction date is often the day the reasoned text was made, some days after the date in the title; cite the one in the title'),
      date_to: isoDate.optional().describe('Latest document date, YYYY-MM-DD'),
      banks: z.array(z.string()).optional().describe(`Bank names to search, or groups (Russia): ${GROUP_NAMES.join(', ')}. All banks of one database when omitted. Titles of cassation decisions usually state the reason, those of the appeal only the result`),
      database: z
        .string()
        .optional()
        .describe('Which installed database to search when several exist: "Беларусь" or "Россия" (its country in databases), or part of its folder path. Defaults to Россия when installed.'),
      mode: z.enum(['document', 'phrase', 'near', 'paragraph']).default('document'),
      title_mode: z
        .enum(['words', 'phrase'])
        .default('words')
        .describe('words = all title words anywhere in the title; phrase = adjacent, in order («базовой величины» without «базовой арендной величины»)'),
      distance: z.number().int().min(2).max(1000).default(20).describe('Window in words for mode=near'),
      all_editions: z.boolean().default(false).describe('Also return superseded and future editions'),
      in_force: z.boolean().default(false).describe('Leave out repealed acts, those not yet in force or no longer applied, decisions overturned as a whole, and drafts (banks PNPA, PRJ) unless banks names them'),
      reviewed_only: z.boolean().default(false).describe('Supreme Court of Russia: leave out rulings that refused to take the case up (review_refused), which are no position of the court'),
      fragments: z.number().int().min(1).max(5).default(1).describe('How many matching paragraphs to show per document'),
      morphology: z.boolean().default(true).describe('Match other inflected forms of words written alone; false = exact forms only'),
      sort: z.enum(['relevance', 'date']).default('relevance'),
      limit: z.number().int().min(1).max(50).optional(),
      offset: z.number().int().min(0).default(0).describe('Skip this many results (paging)'),
      norms: z.boolean().default(false),
      only: z.enum(['acts', 'standards']).optional(),
      about: z.string().optional(),
    },
  },
  guarded(async (a: { about?: string; norms: boolean; only?: 'acts' | 'standards'; title_mode: 'words' | 'phrase'; query?: string; title?: string; number?: string; party?: string; judge?: string; overturned: boolean; first_court?: string; kind?: string; authority?: string; topic?: string; dispute?: string; outcome?: string; date_from?: string; date_to?: string; banks?: string[]; database?: string; mode: Mode; distance: number; all_editions: boolean; in_force: boolean; reviewed_only: boolean; fragments: number; morphology: boolean; sort: 'relevance' | 'date'; limit: number; offset: number }) => {
    if (!lib.bases.length) throw new CallError(noBase());
    const noLimit = a.limit === undefined;
    a.limit ??= RESULTS;
    // Each alternative is a whole query of its own: «(одним гражданином)|(одним лицом)» is two.
    const variants = (text: string | undefined): string[] => (text?.trim() ? expandAlternatives(tidyQuery(text)).filter((q) => parseQuery(q).length) : []);
    const mixed: string[] = [];
    for (const key of ['query', 'title', 'judge', 'first_court', 'party'] as const) if (a[key]) a[key] = inCyrillic(a[key]!, mixed);
    const altTexts = variants(a.query);
    if (a.number) a.number = asInCards(a.number);
    const alternatives = altTexts.map(parseQuery);
    // Quoted words must stand together: «"организации или проведения" массовых».
    const altPhrases = altTexts.map(phraseSpans);
    const references = a.query && !a.offset && !a.title && !a.number ? referencesIn(a.query) : [];
    if (references.length) return checkedReferences(pickBase(a.database), references);
    const groups = alternatives[0] ?? [];
    const titleTexts = variants(a.title).flatMap(courtNames);
    const titles = titleTexts.map((t) => ({ groups: parseQuery(t).map(anyAbout), phrases: phraseSpans(t) }));
    for (const g of alternatives) validateQuery(g);
    for (const t of titles) validateQuery(t.groups);
    const suspicious = suspiciousAlternatives([...alternatives, ...titleTexts.map(parseQuery)].flat());
    const loosePhrases = a.mode === 'document' && alternatives.length > 1 && alternatives.some((gs, i) => gs.length > 1 && !altPhrases[i].length) && /\)\s*\|\s*\(/.test(a.query ?? '');
    const quotes = [a.query, a.title].some((t) => ((t ?? '').match(/"/g)?.length ?? 0) % 2);
    const excluded = /(?:^|\s)(?:[-!][\p{L}"(]\S*|(?:AND|OR|NOT|И НЕ|НЕ|ИЛИ)(?=\s))/u.exec(`${a.query ?? ''} ${a.title ?? ''}`)?.[0].trim();
    const queryNote = excluded && !/^(?:НЕ|ИЛИ|И НЕ)$/.test(excluded)
      ? `There are no operators such as "${excluded}": every word was searched as a required one, and nothing can be excluded. Alternatives: (one phrase)|(another phrase)`
      : quotes
      ? 'A quotation mark without its pair was left out: the words were not searched as a phrase'
      : loosePhrases
      ? 'The words of each alternative may stand anywhere in the document: for phrases quote them ("дистанционная работа"|"удаленная работа") or add mode=phrase'
      : suspicious.length
      ? `"|" joins forms of ONE word, so ${suspicious.map((s) => `"${s}"`).join(', ')} was searched as one word in exactly those forms, without their other cases. For alternative phrases write (одним гражданином)|(одним лицом).`
      : undefined;
    if (alternatives.length && alternatives.every((gs) => gs.every((g) => g.every((w) => SMALL_WORDS.has(w.toLowerCase()))))) throw new CallError('query has only prepositions and the like, which stand in every document: add the words of the subject');
    if (a.date_from && a.date_to && a.date_from > a.date_to) throw new CallError(`date_from ${a.date_from} is later than date_to ${a.date_to}`);
    // Checked here, or a wrong ИНН would be reported once per bank as a bank that could not be searched.
    const party = a.party?.trim() ? parseParty(a.party) : undefined;
    const [judge, firstCourt] = [a.judge?.trim() || undefined, a.first_court?.trim() || undefined];
    if (judge) judgeTests(judge);
    if (a.overturned && a.in_force) throw new CallError('overturned and in_force exclude each other: an overturned decision is not in force');
    if (firstCourt) courtTest(firstCourt);
    // Different installations are different jurisdictions: never mix them unless banks are named explicitly.
    const base = pickBase(a.database);
    const targets = a.banks?.length ? resolveBanks(a.banks, base) : base.installedBanks().filter((b) => !b.problem() && !(a.in_force && DRAFT_BANKS.has(b.name)) && !(a.overturned && !isCourtBank(b.name) && b.name !== 'PAS'));
    const chosen = chosenRubrics(targets, a);
    const overturned: CodeCondition[] = a.overturned ? [OVERTURNED] : [];
    const codes = [...chosen.map((c) => c.condition), ...overturned];
    const conditions = { number: a.number, party: party && a.party, judge, firstCourt, kind: a.kind, authority: a.authority, dateFrom: a.date_from, dateTo: a.date_to, codes };
    const conditionsGiven = hasConditions(conditions);
    // The bank of Moscow holds the city court too: of the group only the commercial appeal courts are meant.
    if (!a.authority && a.banks?.length && a.banks.every(isCommercialAppeal)) conditions.authority = COMMERCIAL_APPEAL;
    if (a.authority && !/арбитраж/iu.test(a.authority) && a.banks?.length && a.banks.every(isCommercialAppeal)) throw new CallError(`authority "${a.authority}" is no commercial appeal court: leave the group out or name another one`);
    if (!groups.length && !titles.length && !conditionsGiven) {
      throw new CallError('Give at least one of: query, title, number, party, judge, first_court, kind, authority, topic, dispute, outcome, date_from, date_to');
    }
    await tablesReady(targets);
    // Banks the merged dictionary shows hold neither the number nor any word of the query are not opened at all.
    const pruneQuery = { number: a.number, text: alternatives, title: titles.flatMap((t) => t.groups), morphology: a.morphology };
    const cannotMatch = banksToSkip(targets, pruneQuery);

    const perBank: Record<string, number> = {};
    const skipped: Record<string, string> = {};
    // Damaged banks of the database are left out of the search: say so, or the chat reads "not found" as "does not exist".
    if (!a.banks?.length) for (const b of base.installedBanks()) { const p = b.problem(); if (p) skipped[b.name] = p; }
    // One list of word groups per alternative query; a title-only search has the title as its one "alternative".
    const shown = alternatives.length ? alternatives : titles.length ? titles.map((t) => t.groups) : [[]];
    /** "alternative/group" of the words with * that stand for more forms than were searched. */
    const cutForms = new Set<string>();
    const formTotals: Map<string, number>[][] = shown.map((gs) => gs.map(() => new Map()));
    // Only the hits that can be shown are kept, not the millions a common word finds; total counts them all.
    const hits: Hit[] = [];
    let total = 0;
    // Twice the page: copies of a document in other banks share one place.
    const shownHits = Math.max(a.offset + a.limit * 2, titles.length ? TITLE_RERANK : 0, a.number ? NUMBERED_READ : 0);
    let allWordsInTargets = 0;
    let titleInTargets = 0;
    const newestCases: Hit[] = [];
    const closestInTargets: Hit[] = [];
    // Forms of the title words found in the title index, for ranking the act itself first.
    const titleForms = new Set<string>();
    const job: BankJob = {
      alternatives,
      altPhrases,
      titles,
      titleMode: a.title_mode,
      mode: a.mode,
      distance: a.distance,
      allEditions: a.all_editions,
      inForceOnly: a.in_force,
      banksNamed: !!a.banks?.length,
      norms: a.norms,
      reviewedOnly: a.reviewed_only,
      morphology: a.morphology,
      conditions,
      // Sorted by date, the rerank of titles can still change TITLE_RERANK scores, so that many more are kept.
      keep: { best: shownHits, newest: a.sort === 'date' ? shownHits + TITLE_RERANK : 0, recent: a.offset ? 0 : CASES_READ },
    };
    const searchable = (bank: Bank): boolean => indexOf(bank).searchable;
    for (const bank of targets) if (!searchable(bank)) skipped[bank.name] = 'no text index (NX2/NX1) on disk';
    // A whole story: no document has every word of it, and to look for them all takes a minute.
    const story = alternatives.length > 0 && alternatives.every((g) => g.length > WORDS_OF_A_STORY) && !titles.length;
    const searched = story ? [] : targets.filter((bank) => searchable(bank) && !cannotMatch.has(bank) && !waitsForTables(bank));
    const indexingNote = indexingMessage(targets);
    (await searches.search(searched, job)).forEach(({ outcome: r, error }, k) => {
      const bank = searched[k];
      if (!r) {
        const base = lib.findBank(bank.name)?.base;
        skipped[bank.name] = base && lib.updating(base) ? 'being updated right now, try again in a minute or two' : error ?? 'not searched';
        return;
      }
      if (r.total) perBank[bank.name] = r.total;
      r.groups.forEach((gs, alt) => {
        if (gs.length !== formTotals[alt]?.length) return;
        gs.forEach((forms, g) => {
          if (forms.some((f) => f.more)) cutForms.add(`${alt}/${g}`);
          for (const f of forms) formTotals[alt][g].set(f.form, (formTotals[alt][g].get(f.form) ?? 0) + f.documents);
        });
      });
      total += r.total;
      allWordsInTargets += r.withAllWords;
      titleInTargets += r.titleTotal;
      for (const f of r.titleForms) titleForms.add(f);
      for (const h of r.closest) closestInTargets.push(h);
      for (const h of r.hits) hits.push(h);
      if (isCourtBank(bank.name)) for (const h of r.recent) newestCases.push(h);
    });
    const searchedBases = new Set(targets.map((b) => lib.findBank(b.name)?.base).filter((b): b is Base => !!b));
    // Nothing in the banks that were named: say how many the other banks of the same database hold.
    let otherBanks: Record<string, number> | undefined;
    if (!hits.length && a.banks?.length) {
      otherBanks = {};
      const named = new Set(targets.map((b) => b.name));
      for (const b of searchedBases) {
        const others = b.installedBanks().filter((bank) => !named.has(bank.name));
        const empty = banksToSkip(others, pruneQuery);
        const rest = others.filter((bank) => !empty.has(bank) && !bank.problem() && searchable(bank) && !waitsForTables(bank));
        // A bank that cannot be searched adds nothing to the hint.
        (await searches.search(rest, { ...job, keep: NO_HITS })).forEach(({ outcome }, k) => {
          if (outcome?.total) otherBanks![rest[k].name] = outcome.total;
        });
      }
    }
    // A phrase, near or paragraph search that found nothing: how many documents hold all the words anywhere.
    // That count is a by-product of the search itself (the documents checked for word order), so it costs nothing.
    const withAllWords = !hits.length && (a.mode !== 'document' || altPhrases.some((p) => p.length)) && groups.length > 1 ? allWordsInTargets : undefined;
    const forms = formTotals.map((alt) => alt.map((m) => [...m].sort((x, y) => y[1] - x[1])));
    const formSets = forms.map((alt) => alt.map((g) => g.filter(([, n]) => n > 0).map(([f]) => f)));

    hits.sort((x, y) => y.score - x.score || y.date - x.date);
    if (a.number && !groups.length && !titles.length && hits.length > 1) {
      // Among documents of one number and day the act itself goes before the forms it approved: their titles are names in quotes.
      const isAct = new Map(hits.slice(0, NUMBERED_READ).map((h) => [h, LAW_BANKS.has(h.bank) && !/^["<]/.test(lib.findBank(h.bank)?.bank.card(h.id).title ?? '"')]));
      hits.sort((x, y) => y.score - x.score || y.date - x.date || Number(!!isAct.get(y)) - Number(!!isAct.get(x)));
    }
    if (titles.length) {
      const words = Math.min(...titles.map((t) => t.groups.filter((g) => !g.every((f) => NAME_NOISE.has(f.toUpperCase()) || /^\d+$/.test(f))).length));
      rerankTitleHits(hits, titleForms, !!a.kind, groups.length > 0, words, /бюджет/iu.test(`${a.query ?? ''} ${a.title ?? ''}`));
    }
    if (a.sort === 'date') hits.sort((x, y) => y.date - x.date || y.score - x.score);
    const disputes = chosen.find((c) => c.facet === 'dispute');
    const askedDisputes = disputes && new Set(disputes.rubrics.map(rubricPath));
    let secondDates = false;
    const present = (h: Hit, wordOrder: boolean): Record<string, unknown> => {
      const bank = lib.findBank(h.bank)!.bank;
      const out: Record<string, unknown> = { bank: h.bank, id: h.id, date: unpackDate(h.date) };
      const matched = matchedDate(bank, h, a.date_from, a.date_to);
      if (matched) {
        out.matched_date = matched;
        secondDates = true;
      }
      if (h.notInForce) out.not_in_force = true;
      const files = safeAttachments(bank, h.id).length;
      if (files) out.files = files;
      try {
        const card = bank.card(h.id);
        out.date ??= card.date;
        out.title = card.title;
        if (card.editionFrom) out.edition_from = card.editionFrom;
        // The day an act waited for may have come since the update.
        if (h.notInForce || card.statusCode !== 3) Object.assign(out, statusOf(card));
        Object.assign(out, endedEdition(bank, h.id, card), nextEdition(bank, h.id, card));
        if (BANKS_OF_ACTS.has(h.bank) && ONLY_AMENDS.test(card.title ?? '')) out.amends_other_acts = 'its words are those of its day, the act it changes may read otherwise now: take amounts and rules from that act in force';
        const rubrics = cardRubrics(bank, h.id);
        if (h.bank === 'STR' && !h.notInForce) Object.assign(out, oldRules(bank, h.id, card.title ?? ''));
        if (rubrics.outcome.length) out.outcome = rubrics.outcome.map(ownName);
        if (REFUSED_REVIEW.test(card.title)) out.review_refused = 'the Supreme Court did not take the case up: outcome is of the courts below; reviewed_only=true leaves such rulings out';
        // Of the categories only those that were asked for: the title names the claims, the card has them all.
        const asked = rubrics.dispute.filter((p) => askedDisputes?.has(p));
        if (asked.length) out.dispute = asked.map(ownName);
        if (party) {
          const named = [...(card.caseSummary?.parties ?? []), ...(card.caseSummary?.inn ?? [])].filter((p) => isParty(p, party));
          if (named.length) out.party = named.slice(0, 5);
        }
        if (judge && card.caseSummary?.judges.length) Object.assign(out, { judges: card.caseSummary.judges }, benchNote(card));
        if (firstCourt && card.caseSummary?.firstInstance?.court) out.first_court = card.caseSummary.firstInstance.court;
        const quoted = (wordOrder && altPhrases[h.alt ?? 0]) || [];
        const words = formSets[h.alt ?? 0]?.length ?? 0;
        // mode=phrase: the whole query is the phrase.
        const phrases: [number, number][] = wordOrder && !quoted.length && a.mode === 'phrase' && words > 1 ? [[0, words - 1]] : quoted;
        const found = groups.length ? a.norms && !phrases.length ? ruleSnippets(bank.paragraphStream(h.id), formSets[h.alt ?? 0], a.fragments) : snippets(bank.paragraphStream(h.id), formSets[h.alt ?? 0], a.fragments, undefined, phrases) : [];
        if ((found[0]?.close ?? 0) >= CLOSE_TO_THE_RULE && !holdsNoRule(card.title ?? '')) h.devoted = true;
        if (a.norms && h.devoted) out.devoted = true;
        const s = found[0];
        if (s) {
          out.paragraph = s.paragraph;
          out.snippet = excerptAt(bank, h.id, s.paragraph, s.text);
          if (s.other && results.length < SEE_ALSO_IN) out.see_also_article = s.other;
        }
        if (found.length > 1) {
          out.more_fragments = found.slice(1).map((f) => ({ paragraph: f.paragraph, snippet: excerptAt(bank, h.id, f.paragraph, f.text), url: urlOf(bank, h.id, f.paragraph) }));
        }
        const decision = s || !isCourtBank(h.bank) ? undefined : (card.caseSummary?.sections[OWN_DECISION]?.join(' ') || DECIDED.exec(card.title)?.[0]);
        if (decision) out.decision = decision.length > DECISION_CHARS ? `${decision.slice(0, DECISION_CHARS)}…` : decision;
        // "(подписан Президентом РФ)", "(снят с рассмотрения)": the end of a long title is not in the link.
        const stage = DRAFT_BANKS.has(h.bank) ? [stageOf(card.title ?? ''), fateOf(bank, h.id)].filter(Boolean).join('; ') : undefined;
        if (stage) out.stage = stage;
        const url = urlOf(bank, h.id, s?.paragraph);
        if (url) out.link = markdownLink(card.title ?? `${h.bank} ${h.id}`, url);
      } catch (e) {
        out.error = (e as Error).message;
      }
      return out;
    };
    const results: Record<string, unknown>[] = [];
    const copies = new Map<string, Record<string, unknown>>();
    let taken = a.offset;
    // Calendars and digests are no acts, orders with lists are no standards.
    const leftOut = (h: Hit): boolean => {
      if (!a.only) return false;
      const title = lib.findBank(h.bank)?.bank.card(h.id).title ?? '';
      return a.only === 'acts' ? NOT_AN_ACT.test(title) : !IS_A_STANDARD.test(title);
    };
    const listed: Hit[] = [];
    /** Where the list goes on after each result. */
    const after: number[] = [];
    const books = new Map<string, number>();
    const newestOf = (r: Record<string, unknown>, h: Hit): [Record<string, unknown>, Hit] => {
      const b = lib.findBank(String(r.bank))?.bank;
      const newer = b && newerEdition(b, Number(r.id), String(r.title));
      if (!newer) return [r, h];
      const found = hits.find((x) => x.bank === h.bank && x.id === newer);
      const old = `${r.bank} ${r.id} (${String(r.date ?? '').slice(0, 4)})`;
      if (found) return [{ ...present(found, true), older_editions: [old] }, found];
      const { link, title } = brief(b, newer);
      return [{ ...r, newer_edition: `${link ?? title} is a newer edition of this book, without all the words of the query` }, h];
    };
    const wantsEdition = /издани/iu.test(`${a.query ?? ''} ${a.title ?? ''}`);
    for (; taken < hits.length && results.length < a.limit && (a.only !== 'standards' || taken < STANDARDS_READ); taken++) {
      if (leftOut(hits[taken])) continue;
      const r = present(hits[taken], true);
      if (a.only === 'standards' && !r.devoted) continue;
      if (isCopy(copies, r, String(r.title ?? ''))) continue;
      // Editions of one book take one place, that of the best of them: the newest one is shown.
      const book = wantsEdition ? undefined : bookEdition(String(r.title ?? ''));
      const at = book && books.get(book.book);
      if (book && at !== undefined) {
        const shown = results[at];
        if (shown.id === r.id && shown.bank === r.bank) continue;
        const newer = isNewerEdition({ ...book, date: String(r.date ?? '') }, { ...bookEdition(String(shown.title))!, date: String(shown.date ?? '') });
        const [kept, older] = newer ? [r, shown] : [shown, r];
        const { older_editions: before = [], ...entry } = kept as { older_editions?: string[] };
        const others = [...((shown.older_editions as string[] | undefined) ?? before), `${older.bank} ${older.id} (${String(older.date ?? '').slice(0, 4)})`];
        results[at] = { ...entry, ...(shown.newer_edition ? { newer_edition: shown.newer_edition } : {}), older_editions: others };
        if (newer) listed[at] = hits[taken];
        continue;
      }
      if (book) books.set(book.book, results.length);
      const [entry, hit] = book ? newestOf(r, hits[taken]) : [r, hits[taken]];
      results.push(entry);
      listed.push(hit);
      after.push(taken + 1);
    }
    // A copy that would begin the next page belongs to the document it is a copy of.
    for (; taken < hits.length && results.length === a.limit && hits[taken].date === hits[taken - 1].date && hits[taken].bank !== hits[taken - 1].bank; taken++) {
      const r = present(hits[taken], true);
      if (!isCopy(new Map(copies), r, String(r.title ?? ''))) break;
    }
    // Nothing found: the documents that hold every word but not in the asked order, distance or paragraph.
    let closest: Record<string, unknown>[] | undefined;
    if (!hits.length && closestInTargets.length) {
      const seen = new Set<string>();
      closest = closestInTargets
        .sort((x, y) => y.score - x.score || y.date - x.date)
        .filter((h) => !seen.has(`${h.bank}/${h.id}`) && !!seen.add(`${h.bank}/${h.id}`))
        .slice(0, CLOSEST)
        .map((h) => present(h, false));
    }
    // Words and requisites that found nothing together: what the words find without the requisites, and the
    // newest date among those documents ("no amending act after July" is then a fact, not a guess).
    let withoutFilters: Record<string, unknown> | undefined;
    const hintsUntil = performance.now() + HINT_TIME;
    const outOfTime = (): boolean => performance.now() > hintsUntil;
    // How many documents a changed search finds in the same banks. A bank that cannot be searched adds nothing.
    const count = async (change: Partial<BankJob>): Promise<{ documents: number; newest: number }> => {
      const changed = { ...job, ...change, keep: NO_HITS };
      const empty = banksToSkip(targets, { number: changed.conditions.number, text: changed.alternatives, title: changed.titles.flatMap((t) => t.groups), morphology: a.morphology });
      const banks = targets.filter((b) => searchable(b) && !empty.has(b) && !waitsForTables(b));
      const found = { documents: 0, newest: 0 };
      for (const { outcome } of await searches.search(banks, changed)) {
        found.documents += outcome?.total ?? 0;
        found.newest = Math.max(found.newest, outcome?.newestDate ?? 0);
      }
      return found;
    };
    if (!hits.length && hasConditions(conditions)) {
      const worded = groups.length > 0 || titles.length > 0;
      const { documents, newest } = worded ? await count({ conditions: {} }) : { documents: 0, newest: 0 };
      const dropped = Object.entries({ overturned: a.overturned, number: a.number, party: a.party, judge, first_court: firstCourt, kind: a.kind, authority: a.authority, topic: a.topic, dispute: a.dispute, outcome: a.outcome, date_from: a.date_from, date_to: a.date_to })
        .filter(([, v]) => v)
        .map(([k]) => k);
      if (worded) withoutFilters = { documents, ...(newest ? { newest_date: unpackDate(newest) } : {}), filters_left_out: [...dropped, ...(a.reviewed_only ? ['(reviewed_only was kept)'] : [])] };
      // Several conditions: which of them alone keeps the documents out.
      if ((documents || !worded) && dropped.length > 1) {
        const only: Record<string, number> = {};
        for (const name of dropped) {
          if (outOfTime()) break;
          const without = { ...conditions, ...(name === 'date_from' ? { dateFrom: undefined } : name === 'date_to' ? { dateTo: undefined } : name === 'first_court' ? { firstCourt: undefined } : { [name]: undefined }) };
          without.codes = [...chosen.filter((c) => c.facet !== name).map((c) => c.condition), ...(name === 'overturned' ? [] : overturned)];
          only[name] = (await count({ conditions: without })).documents;
        }
        const uncounted = dropped.filter((n) => !(n in only));
        withoutFilters = { ...withoutFilters, without_only: only, ...(uncounted.length ? { not_counted: uncounted, not_counted_note: 'no time to count without these: repeat the same call, it goes on from here' } : {}) };
      }
    }
    const numberNote = !hits.length && a.number && !outOfTime() && !(await count({ alternatives: [], altPhrases: [], titles: [], conditions: { number: a.number } })).documents
      ? `No document ${a.banks?.length ? 'in these banks' : 'of the database'} has the number ${a.number}${/^[АA]\d+-\d+\/|^\d+-\d+\//i.test(a.number) ? ': decisions of the courts of first instance are held for some courts only, so that is no proof there is no such case' : ''}`
      : undefined;
    // How the cases of a category, a party or a judge ended.
    let perOutcome: Record<string, number> | undefined;
    let outcomeNote: string | undefined;
    const outcomes = rubricsOf(targets[0])?.outcome;
    if (!a.offset && outcomes?.size && (a.dispute || party || judge) && targets.every((b) => isCourtBank(b.name) || b.name === 'PAS' || !a.banks?.length)) {
      const others = chosen.filter((c) => c.facet !== 'outcome').map((c) => c.condition).concat(overturned);
      const tally = new Map<number, number>();
      let [all, recorded] = [0, 0];
      for (const { outcome } of await searches.search(targets.filter((b) => searchable(b) && !waitsForTables(b)), { ...job, keep: NO_HITS, tally: FACET_FIELDS.outcome, conditions: { ...conditions, codes: others } })) {
        all += outcome?.total ?? 0;
        recorded += outcome?.tally?.any ?? 0;
        for (const [code, n] of outcome?.tally?.counts ?? []) tally.set(code, (tally.get(code) ?? 0) + n);
      }
      if (recorded * 2 < all) outcomeNote = `Only ${recorded} of the ${all} cases found${a.outcome ? ' without outcome' : ''} have a result recorded: ${a.outcome ? 'the others are missing here. Search' : 'to choose by the result search'} without outcome, with the words of the result in title ("отменен*|отменено|направлен*", "отказан*")`;
      if (!a.outcome && recorded >= FEW_CASES) {
        // Civil, administrative and criminal cases have results of their own.
        const of = [...tally].map(([code, n]) => ({ path: outcomes.get(code)?.path ?? [], n })).filter((r) => r.path.length > 1).sort((x, y) => y.n - x.n);
        const kinds = new Set(of.map((r) => r.path[0]));
        perOutcome = {};
        for (const { path, n } of of) {
          const name = kinds.size > 1 ? path.slice(-2).join(' > ') : path[path.length - 1];
          perOutcome[name] = (perOutcome[name] ?? 0) + n;
        }
      }
    }
    // No judge or court of that name, whatever the other conditions: the names that begin alike.
    let nearestNames: Record<string, unknown> | undefined;
    for (const [key, field, value] of [['judge', 'judge', judge], ['first_court', 'firstCourt', firstCourt]] as const) {
      if (hits.length || !value || outOfTime()) continue;
      const alone = Object.keys(conditions).some((k) => k !== field && conditions[k as keyof typeof conditions] && k !== 'codes') || codes.length || groups.length || titles.length;
      const banks = targets.filter((b) => isCourtBank(b.name) && searchable(b) && !waitsForTables(b));
      const only = async (conditions: RequisiteQuery, keep = NO_HITS): Promise<Hit[] | number> => {
        const found = await searches.search(banks, { ...job, alternatives: [], altPhrases: [], titles: [], conditions, keep });
        return keep === NO_HITS ? found.reduce((n, { outcome: r }) => n + (r?.total ?? 0), 0) : found.flatMap(({ outcome: r }) => r?.hits ?? []);
      };
      if (alone && (await only({ [field]: value }))) continue;
      const judges = field === 'judge' ? judgeNames(value) : [];
      const unknown: string[] = [];
      if (judges.length > 1) for (const j of judges) if (!(await only({ judge: j }))) unknown.push(j);
      if (judges.length > 1 && !unknown.length) {
        nearestNames = { ...nearestNames, judge: { recorded: judges, together: 0 }, note: 'Each of these judges is recorded, but no decision has them all in one bench: ask for them one by one' };
        continue;
      }
      const missed = unknown[0] ?? value;
      const list: string[] = [];
      // "Осинова Ю.А." may be the genitive of a man's name.
      const inCase = field === 'judge' ? judgeTests(`судьи ${missed}`)[0] : () => false;
      for (const like of namesLike(missed, field)) {
        if (list.length >= NEAR_NAMES || outOfTime()) break;
        const names = new Map<string, number>();
        const fits = field === 'judge' ? judgeTests(like)[0] : undefined;
        for (const h of (await only({ [field]: like }, { best: NEAR_NAMES_READ, newest: 0 })) as Hit[]) {
          const s = lib.findBank(h.bank)!.bank.card(h.id).caseSummary;
          const said = field === 'judge' ? (s?.judges ?? []).filter((j) => fits!(fold(j))) : [s?.firstInstance?.court ?? ''];
          for (const n of said) if (n && !list.includes(n)) names.set(n, (names.get(n) ?? 0) + 1);
        }
        list.push(...[...names].sort((x, y) => Number(inCase(fold(y[0]))) - Number(inCase(fold(x[0]))) || y[1] - x[1]).map(([n]) => n));
      }
      // "Шербинский" for "Щербинский": the slip may be at the very beginning.
      const [first] = field === 'firstCourt' && !list.length ? (fold(missed).match(/[А-Я]{6,}/g) ?? []) : [];
      if (first) {
        for (const b of banks) {
          if (list.length >= NEAR_NAMES || outOfTime()) break;
          for (const v of listValues(b, 'first_court', first.slice(1, -2), 3)) if (!list.includes(v.value)) list.push(v.value);
        }
      }
      nearestNames = {
        ...nearestNames,
        [key]: list.length ? { not_recorded: missed, similar: list.slice(0, NEAR_NAMES) } : { not_recorded: missed },
        note: `Nothing is recorded under this name in the banks searched: that is no proof there are no such decisions. ${list.length ? 'Take a name from similar, or look' : 'Look'} it up with vocabulary (field=judge / first_court, bank)`,
      };
    }
    // A company or a person nobody recorded: a slip in the name or in the number is the first thing to think of.
    let partyNote: string | undefined;
    if (!a.offset && party && total <= SOME_CASES && !outOfTime()) {
      const banks = targets.filter((b) => isCourtBank(b.name) && searchable(b) && !waitsForTables(b));
      const named = async (asked: string, keep = NO_HITS): Promise<{ documents: number; hits: Hit[] }> => {
        const found = await searches.search(banks, { ...job, alternatives: [], altPhrases: [], titles: [], conditions: { party: asked }, keep });
        return { documents: found.reduce((n, { outcome: r }) => n + (r?.total ?? 0), 0), hits: found.flatMap(({ outcome: r }) => r?.hits ?? []) };
      };
      // Another condition may have made them few.
      const own = (await named(a.party!)).documents;
      if (own <= SOME_CASES) {
        let likeThem = 0;
        const similar = new Set<string>();
        if ('words' in party) {
          const long = [...party.words].filter((w) => !w.endsWith('*') && w.length > 4).sort((x, y) => y.length - x.length)[0];
          for (const like of long ? [`${long.slice(0, -2)}*`, `${long.slice(0, Math.max(4, Math.ceil(long.length / 2)))}*`] : []) {
            if (similar.size || outOfTime()) break;
            const alike = await named(like, { best: NEAR_NAMES_READ, newest: 0 });
            likeThem = Math.max(likeThem, alike.documents);
            for (const h of alike.hits) {
              for (const p of lib.findBank(h.bank)!.bank.card(h.id).caseSummary?.parties ?? []) {
                if (own && isParty(p, party)) continue;
                if ((fold(p).match(/[А-ЯA-Z\d]+/g) ?? []).some((w) => mayBe(fold(long), w))) similar.add(p.replace(/ \([^()]*\)$/, ''));
              }
            }
          }
        }
        const tail = 'words' in party ? /\s(\p{L}+)\)?$/u.exec(a.party!)?.[1] : undefined;
        const notRole = tail && /^(?:продавец|покупатель|подрядчик|заказчик|поставщик|арендатор|арендодатель|работник|работодатель|банк-кредитор|исполнитель|взыскатель|апеллянт|подсудимый)$/i.test(tail) ? tail : undefined;
        const wrong = 'code' in party && checkDigitsAgree(party.code.replace(/\D/g, '')) === false;
        // A misspelt name some cases have: the right one has many times more.
        if (own <= FEW_CASES || (similar.size && likeThem >= own * TIMES_MORE)) partyNote =
          (wrong ? `${party.code} is mistyped: its check digit does not agree with the others. ` : own ? `Only ${own} case${own > 1 ? 's' : ''}: the name may be misspelt. ` : 'No case records this participant in these banks. ') +
          (notRole ? `"${notRole}" is not a role: they are ${ROLES.join(', ').toLowerCase()}. ` : '') +
          (similar.size ? `Similar: ${[...similar].slice(0, NEAR_NAMES).join('; ')}. ` : '') +
          (own ? '' : 'That is no proof that there are no cases: many list no participants. ') +
          (wrong ? 'Try the name' : 'Try the name with * for the ending, the ИНН, or the name in query');
      }
    }
    // The courts of general jurisdiction name the participants, not their numbers.
    const nameOnly = party && 'code' in party ? targets.filter((b) => NAMES_ONLY.test(b.name) && !perBank[b.name]) : [];
    if (nameOnly.length && partyNote === undefined) partyNote = 'The courts of general jurisdiction (KSOJ and SO* banks, SARB) record no ИНН or ОГРН: search them by the name of the participant too, or their cases are missing here';
    else if (nameOnly.length === targets.length && nameOnly.length) partyNote = 'These banks record no ИНН or ОГРН of the participants: search by the name';
    const kindNote = !hits.length && a.kind ? unknownKind(targets, a.kind) : undefined;
    // Court practice names the court in the title only.
    let authorityNote: string | undefined;
    if (!hits.length && a.authority) {
      const recorded = targets.some((b) => searchable(b) && !waitsForTables(b) && listValues(b, 'authority', a.authority!, 1).length);
      if (recorded && a.kind && /письм/iu.test(a.kind) && targets.some((b) => b.name === 'QUEST')) authorityNote = 'Letters of ministries that answer questions are in the bank QUEST, not under the kind "письмо": leave kind out';
      const actsFirst = [...targets.filter((b) => BANKS_OF_ACTS.has(b.name)), ...targets.filter((b) => !BANKS_OF_ACTS.has(b.name))];
      const known = new Set(recorded ? [] : actsFirst.filter((b) => searchable(b) && !waitsForTables(b)).slice(0, AUTHORITY_BANKS).flatMap((b) => listValues(b, 'authority', '', 2000).map((v) => v.value.trim())));
      if (known.size && ![...known].some((v) => fold(v).includes(fold(a.authority!)))) {
        const near = misspelt(new Set([...known].filter((v) => !/\p{Lu}\.\s?\p{Lu}\./u.test(v))), a.authority).sort((x, y) => x.length - y.length).slice(0, NEAR_NAMES);
        const elsewhere = /(?<!\p{L})(?:област|обл\.|кра[йюя]|республик|мэри|администраци|губернатор)/iu.test(a.authority) && !REGIONS.some((r) => r.named.test(a.authority!)) && !LENINGRAD.test(a.authority);
        authorityNote = `No document here has the authority "${a.authority}". ${near.length ? `Near: ${near.join('; ')}` : elsewhere ? 'Of the acts of regions the database has those of Moscow, Saint Petersburg and the regions around them only' : 'See vocabulary field=authority for how it is recorded'}`;
      }
    }
    if (!hits.length && a.authority && !authorityNote && targets.length <= AUTHORITY_BANKS) {
      const without = targets.filter((b) => searchable(b) && !listValues(b, 'authority', '', 1).length).map((b) => b.name);
      if (without.length) authorityNote = `No authority is recorded in ${without.join(', ')}: search without it, or with the name of the court in title`;
    }
    // Another country, another language: the answer would be on something else.
    const asked = a.query ?? a.title ?? '';
    const onlyRussia = !a.offset && !!lib.findBank('LAW') && !lib.findBank('BELAW');
    const scopeNote = onlyRussia && /(?<!\p{L})(?:беларус|белорусс|республик\p{L} беларус)/iu.test(asked) && !results.slice(0, 3).some((r) => /беларус/iu.test(String(r.title ?? '')))
      ? 'Only the database of Russia is installed: the law of Belarus is not here, the results are Russian papers. Tell the user so'
      : /[a-z]{3,}\s+[a-z]{2,}\s+[a-z]{2,}/i.test(asked) && !/\p{Script=Cyrillic}/u.test(asked) ? 'The documents are in Russian: search again with Russian words' : undefined;
    // The same for the words of the query: which one no document has together with the others.
    let withoutWord: Record<string, number> | undefined;
    const inTitle = !alternatives.length && titles.length === 1 && !titles[0].phrases?.length ? titles[0] : undefined;
    const tried = inTitle ? inTitle.groups : alternatives.length === 1 && !altPhrases[0].length ? groups : [];
    if (!hits.length && tried.length > 1 && tried.length <= MAX_WORDS_TRIED) {
      const found: Record<string, number> = {};
      for (const [k, group] of tried.entries()) {
        if (outOfTime()) break;
        const rest = tried.filter((_, i) => i !== k);
        const { documents } = await count(inTitle ? { titles: [{ ...inTitle, groups: rest }] } : { alternatives: [rest] });
        if (documents) found[group.join('|')] = documents;
      }
      if (Object.keys(found).length) withoutWord = found;
    }
    const longQuery = !hits.length && !withoutWord && !groups.some((_, g) => forms[0]?.[g]?.length && forms[0][g].every(([, n]) => !n)) && groups.length >= LONG_QUERY && groups.length <= MANY_WORDS;
    // Laws have their own words ("камера" is not in КоАП): a question in everyday words then finds everything but the law.
    const conditioned = a.number || a.party || judge || firstCourt || a.kind || a.authority || a.overturned || chosen.length;
    const narrowedBy = a.banks?.length || conditioned;
    const narrowed = titles.length || narrowedBy;
    const everyday = !!a.query && !a.offset && !narrowed && everydayWords(a.query);
    // «алименты», «НДС ставка»: too short for a question, and the act is missing all the same.
    const plain = !!a.query && !a.offset && !narrowed && !/[|*()"«]/.test(a.query) && /\p{L}{4,}/u.test(a.query);
    const onlyWords = !a.offset && !!a.query !== !!a.title && !hasConditions(conditions);
    // "изменения 2027" next to the name of an act does not hide the act; "44-ФЗ" as the only condition names one.
    const words = (a.query || a.title || '').replace(/(?<!\p{L})(?:последние |основные |новые )?(?:изменени\p{L}*|поправк\p{L}*|что нового)(?: в(?=\s))?(?!\p{L})/giu, ' ').replace(/(?<![\p{L}\d.])в? ?20\d\d(?: год\p{L}*| г\.)?\s*$/iu, ' ').trim();
    const aNumber = !a.offset && !a.query && !a.title && /^\s*\d+-\p{L}+\s*$/u.test(a.number ?? '') && !hasConditions({ ...conditions, number: undefined });
    const named = withRepealedRules(targets, a.query || a.title || '', onlyWords ? yearlyAct(targets, (a.query || a.title)!) ?? namedAct(base, targets, (a.query || a.title)!) ?? (words.length > 3 && words !== (a.query || a.title) && /изменени|поправк|что нового/iu.test((a.query || a.title)!) ? namedAct(base, targets, words) : undefined) ?? noLongerInForce(targets, (a.query || a.title)!) : aNumber ? namedAct(base, targets, a.number!) : undefined);
    // The act itself was asked for: a few documents that mention it are enough beside it.
    const cut = noLimit && !!named?.id && (!named.note || !!named.edition_on_the_date) && !named.lost_force && results.length > BESIDE_AN_ACT;
    if (cut) {
      taken = after[BESIDE_AN_ACT - 1];
      results.length = BESIDE_AN_ACT;
      listed.length = BESIDE_AN_ACT;
    }
    const knownAs = onlyWords
      ? targets
          .filter((b) => NAMED_BANKS.has(b.name) && searchable(b) && !waitsForTables(b))
          .flatMap((b) => {
            const { hidden, nonCurrent, notInForce } = indexOf(b).requisites();
            return namedByEditors(b, (a.query || a.title)!).filter((id) => !hidden.has(id) && !nonCurrent.has(id) && !notInForce.has(id) && !(named?.bank === b.name && named.id === id)).map((id) => ({ bank: b, id }));
          })
          .filter((d) => !/коронавирус|covid/i.test(d.bank.card(d.id).title ?? '') && !isOtherYear((a.query || a.title)!, d.bank.card(d.id).title ?? ''))
          .slice(0, KNOWN_AS)
          .map((d) => brief(d.bank, d.id))
      : [];
    // Names in common use that the database does not know: the act by its number.
    if (onlyWords) {
      for (const act of everydayActs((a.query || a.title)!)) {
        const found = actsByNumber(targets, act)[0];
        const bank = found && targets.find((b) => b.name === found.bank);
        // The list of names outlives the acts it names.
        if (bank && indexOf(bank).requisites().notInForce.has(found.id)) continue;
        if (bank && !(named?.bank === bank.name && named.id === found.id) && !knownAs.some((k) => k.id === found.id)) knownAs.unshift(brief(bank, found.id));
      }
    }
    const tooMany = !hits.length && groups.length > MANY_WORDS;
    // A word that no document has is misspelt as a rule: the hints on the wording of laws would mislead.
    const unknown = hits.length || tooMany ? [] : shown.flatMap((gs, alt) => gs.filter((_, g) => forms[alt]?.[g]?.length && forms[alt][g].every(([, n]) => !n)).map((g) => g.join('|')));
    // One document with the same slip is enough for the word to be found.
    const rare = a.banks?.length || total > RARE || tooMany || !a.query ? [] : shown.flatMap((gs, alt) => gs.filter((g, i) => g.length === 1 && /^[А-ЯЁ]{5,}$/i.test(g[0]) && !unknown.includes(g[0]) && rarely(forms[alt]?.[i] ?? [])).map((g) => g[0]));
    const spelling = [
      mixed.length ? `Latin letters were read as Cyrillic in: ${mixed.join(', ')}` : '',
      unknown.length && a.banks?.length ? `No document of these banks has ${unknown.map((w) => `"${w}"`).join(', ')}: another word, or other banks` : unknown.length ? `No document has ${unknown.map((w) => `"${w}"`).join(', ')}: check the spelling and search again` : '',
      rare.length ? `Hardly any document has ${rare.map((w) => `"${w}"`).join(', ')}: a slip of the pen? Check the spelling and search again` : '',
    ].filter(Boolean).join('. ');
    // A paper to draw up: the forms of the database, whatever words the question came with.
    const request = a.query || a.title || '';
    const nearForms = !a.offset && !conditioned && asksForForm(request) ? formsFor(targets.filter((b) => FORM_BANKS.test(b.name) && searchable(b) && !waitsForTables(b)), request, FORMS_SHOWN * 2) : [];
    const papers = withoutCopies(nearForms, FORMS_SHOWN, (f) => formEntry(f.bank, f.id)).page;
    const papersAreClose = nearForms.slice(0, FORMS_SHOWN).some((f) => f.close);
    const noPapers = !!a.query && !papers.length && !a.offset && !conditioned && asksForForm(request) && targets.some((b) => FORM_BANKS.test(b.name));
    // Only the bank of the acts was named: the question is one about the law all the same.
    const inLaws = !!a.query && !a.offset && !titles.length && !conditioned && !!a.banks?.length && targets.some((b) => LAW_BANKS.has(b.name)) && everydayWords(a.query);
    const reference = results.filter((r) => LAW_BANKS.has(String(r.bank)) && REFERENCE_PAPER.test(String(r.title ?? '')) && !KEPT_TABLE.test(String(r.title ?? ''))).map((r) => `${r.bank} ${r.id}`);
    const kept = results.some((r) => KEPT_TABLE.test(String(r.title ?? '')));
    // The act, the table or the digest of changes that bears the name asked for.
    const aboutRate = !!a.query && KEY_RATE.test(a.query);
    const tableOfRates = (): ReturnType<typeof namedByTitle> => namedByTitle(targets.filter((b) => b.name === 'LAW' && searchable(b) && !waitsForTables(b)), 'ключевая ставка', 1).filter((s) => KEPT_TABLE.test(s.bank.card(s.id).title ?? ''));
    const byTitle = onlyWords && a.query && !a.offset && targets.some((b) => b.name === 'LAW')
      ? [...(aboutRate ? tableOfRates() : []), ...namedByTitle(targets.filter((b) => (b.name === 'LAW' || b.name === 'IPNK') && searchable(b) && !waitsForTables(b)), a.query, ACTS_BY_TITLE)]
          .filter((s, i, all) => all.findIndex((x) => x.bank === s.bank && x.id === s.id) === i)
          .filter((s) => !(named?.bank === s.bank.name && named.id === s.id) && !results.slice(0, ACTS_BY_TITLE).some((r) => r.bank === s.bank.name && r.id === s.id))
          .map((s) => ({ ...brief(s.bank, s.id), ...statusOf(s.bank.card(s.id)) }))
      : [];
    const namesAnAct = /(?<!\p{L})(?:постановлен\p{L}*|приказ\p{L}*|сп|гост|снип|санпин|пп)(?!\p{L})[^\d]{0,30}\d/iu.test(a.query ?? '');
    const lawHint = !(!hits.length && (a.date_from || a.date_to)) && !byTitle.length && !namesAnAct && !knownAs.length && !results.slice(0, 3).some((r) => KEPT_TABLE.test(String(r.title ?? ''))) && !a.norms && (everyday || plain || inLaws) && !papers.length && !named && !tooMany && !unknown.length && !results.slice(0, LAW_LOOKED_FOR).some(isLawInForce) ? LAW_HINT : undefined;
    // The act may be named by another word («предоставление услуг» for «оказание услуг»): a full page of articles does not tell.
    const actHint =
      a.title && !kept && !a.query && !a.offset && !conditioned && !papers.length && targets.some((b) => b.name === 'LAW') && !/(?<!\p{L})(?:законо)?проект(?:а|ы|ов)?(?!\p{L})/iu.test(a.title) && !named && !results.some((r) => isLawInForce(r) || (r.bank === 'LAW' && (!r.not_in_force || r.status === 'not yet in force') && /^[<"]*(?:Решение (?:Совета|Коллегии|Комиссии)|Указание Банка|Положение Банка|Конвенция|Соглашение|Договор|Протокол|Постановление Правительства)/i.test(lib.findBank('LAW')?.bank.card(Number(r.id)).title ?? '')) || isPlenumInForce(r) || isNamedWhole(r, a.title!)) && !byLaws(results).length
        ? ACT_HINT
        : undefined;
    // Questions and guides with a title close to the question, which need not hold every word of it.
    let similar: Record<string, unknown>[] | undefined;
    let cited: Record<string, unknown> | undefined;
    if (everyday && a.mode === 'document') {
      const listed = new Set(results.map((r) => `${r.bank}/${r.id}`));
      const [since, until] = [a.date_from, a.date_to].map((d) => d && packDate(d));
      const ofTime = (s: { bank: Bank; id: number }): boolean => {
        const day = indexOf(s.bank).requisites().dates[s.id] ?? 0;
        return (!since || day >= since) && (!until || day <= until);
      };
      const answers = similarTitles(targets.filter((b) => ANSWER_BANKS.test(b.name) && searchable(b) && !waitsForTables(b)), asTitlesSay(papers.length ? a.query!.replace(/(?<!\p{L})(?:образ(?:ец|ц)|бланк|шаблон)\p{L}*/giu, ' ') : a.query!), SIMILAR * 4).filter(ofTime);
      cited = citedByAnswers(answers.map((s) => ({ bank: s.bank.name, id: s.id })), [a.query!, a.about ?? '']);
      similar = withoutCopies(answers.map((s) => ({ bank: s.bank, id: s.id })).filter((s) => !listed.has(`${s.bank.name}/${s.id}`)), SIMILAR, (s) => brief(s.bank, s.id)).page;
    }
    // A draft next to the act it became reads as "not adopted yet".
    const law = targets.find((b) => b.name === 'LAW' && searchable(b) && !waitsForTables(b));
    const lawOfAll = law ?? (results.some((r) => DRAFT_BANKS.has(String(r.bank))) ? lib.findBank('LAW')?.bank : undefined);
    for (const r of lawOfAll && searchable(lawOfAll) && !waitsForTables(lawOfAll) ? results : []) {
      if (!/^[^\p{L}\d]*Проект/u.test(String(r.title ?? r.link ?? ''))) continue;
      const from = lib.findBank(String(r.bank))?.bank;
      const act = from && adoptedAs(lawOfAll!, from.card(Number(r.id)).title, packDate(from.card(Number(r.id)).date ?? '') ?? 0);
      if (act) r.adopted_as = brief(lawOfAll!, act).link ?? brief(lawOfAll!, act).title;
    }
    // Drafts stand below the acts: a question about what is to come is told that there are some.
    const drafts = plain && ABOUT_PLANS.test(a.query!) && !results.some((r) => DRAFT_BANKS.has(String(r.bank))) ? [...DRAFT_BANKS].filter((b) => perBank[b]) : [];
    // "дрон": what the acts mean by a word their titles hardly know.
    const inLaw = onlyWords && a.query && law && !tooMany ? termsOfLaw(law, a.query) : [];
    let normsUnchecked: string | undefined;
    // Short answers first: a book among the results may take all the time.
    const listedAnswers = [...(similar ?? []), ...results].filter((r) => ANSWER_BANKS.test(String(r.bank)));
    if (listedAnswers.length) {
      const checkers = new Map<Base, NormChecker>();
      const unchecked: string[] = [];
      for (const r of listedAnswers) {
        const found = lib.findBank(String(r.bank));
        if (!found) continue;
        if (!checkers.has(found.base)) checkers.set(found.base, new NormChecker(found.base, NORMS_TIME));
        Object.assign(r, changedNorms(found.bank, Number(r.id), checkers.get(found.base), NORMS_IN_A_LIST, Number(r.paragraph) > 0 && found.bank.paragraphs(Number(r.id)).length > BOOK ? [Number(r.paragraph) - AROUND_A_PLACE, Number(r.paragraph) + AROUND_A_PLACE] : undefined));
        if (checkers.get(found.base)!.ranOut && !r.norms_changed_since) unchecked.push(`${r.bank} ${r.id}`);
      }
      if (unchecked.length) normsUnchecked = `${unchecked.join(', ')}: no time to look whether their norms changed since. read shows it at the top of the text`;
    }
    // A title and a text query that found nothing together: how many documents the title alone matched.
    const titleMatches = !hits.length && titles.length && groups.length ? titleInTargets : undefined;
    const higher = searchedBases.size === 1 ? higherCourtsOf([...searchedBases][0], newestCases.sort((x, y) => y.date - x.date).slice(0, CASES_READ), results) : undefined;
    return {
      server_version: SERVER_VERSION,
      indexing: indexingNote,
      total,
      showing: total && a.offset >= total ? `nothing: offset ${a.offset} is past the end, there are ${total}` : `${a.offset + 1}..${taken}`,
      // Copies took places too: the next page does not begin at offset + limit.
      next_offset: (taken > a.offset + a.limit || cut) && taken < total ? taken : undefined,
      per_bank: mostHits(perBank),
      alternatives: alternatives.length > 1 ? alternatives.map((gs) => gs.map((g) => g.join('|')).join(' ')) : undefined,
      query_note: queryNote,
      spelling_note: spelling || undefined,
      too_many_words: longQuery ? `No document has all ${groups.length} words, nor all but one: search with the two to five that name the subject` : tooMany ? `${story ? 'So many words are not searched together' : `All ${groups.length} words had to stand in one document`}. Search with the two to five words that name the subject` : undefined,
      date_note: secondDates ? SECOND_DATES : undefined,
      rubrics: chosen.length
        ? Object.fromEntries(chosen.map(({ facet, rubrics }) => [facet, { matched: rubrics.length, first: rubrics.slice(0, SHOWN_RUBRICS).map(rubricPath), ...topRubricOnly(rubrics) }]))
        : undefined,
      word_forms: tooMany ? undefined : wordForms(shown, forms, hits.length ? 4 : 12, cutForms),
      database: a.banks?.length ? undefined : base.root,
      current_as_of: [...searchedBases].map(baseCurrentAsOf).filter(Boolean).join(', ') || undefined,
      warning: [...searchedBases].map(staleWarning).filter(Boolean).join(' ') || undefined,
      other_banks: otherBanks,
      skipped_banks: Object.keys(skipped).length
        ? { ...skipped, note: 'These banks were not searched: the answer may miss documents that are only there. Tell the user.' }
        : undefined,
      documents_with_all_words: withAllWords,
      title_matches: titleMatches,
      without_filters: withoutFilters,
      nearest_names: nearestNames,
      party_note: partyNote,
      per_outcome: perOutcome && { ...perOutcome, note: 'a case may have several results (granted in part and refused, or besides that the judgment below was changed): take shares of total, not of the sum' },
      outcome_note: outcomeNote,
      number_note: numberNote,
      kind_note: kindNote,
      total_note: (judge || firstCourt || a.dispute || a.outcome || a.overturned || a.party || a.banks?.length) ? countedTwice(perBank) : undefined,
      first_court_note: firstCourt && total && asksOneMagistrate(firstCourt) ? 'Magistrates are recorded as one value: these are the cases of all of them; add the number of the court area to query' : undefined,
      without_word: withoutWord,
      higher_courts: higher,
      authority_note: authorityNote,
      reference_note: reference.length || kept ? `${kept ? 'Справочная информация is kept up to date by the editors: its date is that of its first version, the text names the year of the figures. ' : ''}${!reference.length ? '' : `${reference.join(', ')}: reference material or a policy paper, no norm. Its figures are those of its date or of a plan and may have been changed since: take them from the law in force`}`.trim() : undefined,
      scope_note: scopeNote,
      law_hint: scopeNote ? undefined : lawHint,
      words_in_law: inLaw.length ? inLaw : undefined,
      acts_note: a.norms && !a.offset && hits.length && !listed.slice(0, 3).some((h) => h.devoted) && !named ? ACTS_NOTE : undefined,
      drafts_note: drafts.length ? `Drafts with these words that are not among the results: ${drafts.map((b) => `${b} ${perBank[b]}`).join(', ')}. If the question is about what is planned, search again with banks=${JSON.stringify(drafts)} and sort=date` : undefined,
      act_hint: actHint,
      norms_unchecked: normsUnchecked,
      forms: papers.length ? papers : undefined,
      forms_note: papers.length ? (papersAreClose ? '' : 'By their titles none of these forms is about this very case: check the addressee and the purpose in the text; a form that fits in these can be adapted, otherwise say there is none or try other words in title with banks=["формы"]. ') + FORMS_NOTE : noPapers ? NO_FORMS : undefined,
      norms_note: listedAnswers.some((r) => r.norms_changed_since) ? NORMS_NOTE : undefined,
      acts_cited: cited,
      similar_questions: similar?.length ? similar : undefined,
      named_act: named,
      acts_by_title: byTitle.length ? byTitle : undefined,
      rate_note: aboutRate && byTitle.some((t: Record<string, unknown>) => KEPT_TABLE.test(String(t.link ?? t.title ?? '').replace(/^\[/, ''))) ? 'The key rate of every day since 2013 is in the table among acts_by_title: read it there, the books and the policy papers below are of their time' : undefined,
      known_as: knownAs.length ? knownAs : undefined,
      results: results.map(untitled),
      closest: closest?.map(untitled),
    };
  }),
);

part(
  'expand_word',
  {
    inputSchema: {
      prefix: z.string().min(2).describe('Beginning of the word, e.g. "возмещ"'),
      bank: bankArg.default('').describe('Bank to look in; the largest bank of the first database when omitted'),
      limit: z.number().int().min(1).max(300).default(60),
    },
  },
  guarded(({ prefix, bank, limit }: { prefix: string; bank: string; limit: number }) => {
    const b = bank ? resolveBank(bank) : largestBank();
    return { bank: b.name, prefix, forms: Object.fromEntries(expandPrefix(b, prefix, limit).map((f) => [f.form, f.documents])) };
  }),
);

part(
  'list_values',
  {
    inputSchema: {
      field: z.enum(['kind', 'authority', 'number', 'judge', 'first_court']),
      contains: z.string().default('').describe('Text the value must contain; empty lists the most used values'),
      bank: bankArg.default('').describe('Bank to look in; the largest bank of the first database when omitted'),
      limit: z.number().int().min(1).max(200).default(40),
    },
  },
  guarded(({ field, contains, bank, limit }: { field: RequisiteField; contains: string; bank: string; limit: number }) => {
    if ((field === 'judge' || field === 'first_court') && !bank) throw new CallError(`field=${field} needs bank: a bank of court decisions, e.g. MARB, AMS, KSOJ002`);
    if (field === 'number' && !bank) throw new CallError('field=number needs bank: LAW for acts, or a bank of court decisions');
    // The largest bank is one of court decisions: it knows neither ministries nor kinds of acts.
    const b = bank ? resolveBank(bank) : ([...LAW_BANKS].map((n) => lib.findBank(n)?.bank).find((x) => x && !x.problem()) ?? largestBank());
    const found = listValues(b, field, contains, limit);
    const none = !found.length && (!contains || !listValues(b, field, '', 1).length);
    return { bank: b.name, field, values: Object.fromEntries(found.map((v) => [v.value, v.documents])), ...(none ? { note: `${b.name} does not record this field: do not search by it there` } : {}) };
  }),
);

/** The bank with the dictionary of terms. */
const TERM_BANK = 'LAW';
/** "(абзац введен Федеральным законом ...)" between the lines of a definition. */
const AMENDED_NOTE = /^\s*\((?:абзац|в ред|пп?\. |часть|введен)/i;
/** Acts looked at for the most weighty ones, terms shown with their acts, names of the longer terms. */
const TERM_ACTS = 300;
const TERMS_SHOWN = 3;
const TERM_NAMES = 20;
/** Acts named for each when more terms than TERMS_SHOWN were asked for. */
const ACTS_OF_MANY = 2;
const DEFINITION_CHARS = 700;

part(
  'list_terms',
  {
    inputSchema: {
      text: z.string().min(2),
      limit: z.number().int().min(1).max(50).optional(),
    },
  },
  guarded(({ text, limit: asked }: { text: string; limit?: number }) => {
    const limit = asked ?? 8;
    const b = lib.findBank(TERM_BANK)?.bank;
    if (!b || b.problem()) throw new CallError(`the dictionary of terms is in the bank ${TERM_BANK} (Russia), which is not installed`);
    const { hidden, nonCurrent, notInForce } = indexOf(b).requisites();
    const alive = (t: Term): Term => ({ name: t.name, ids: t.ids.filter((id) => !hidden.has(id) && !nonCurrent.has(id) && !notInForce.has(id)) });
    const found = findTerms(b, text);
    // Some terms are left with repealed acts only.
    const [exact, others] = [found.exact, found.others].map((list) => list.map(alive).filter((t) => t.ids.length));
    // Several terms hold the words: the limit asked for is one of terms, each with fewer acts.
    const most = Math.max(TERMS_SHOWN, Math.min(asked ?? 0, exact.length + others.length, TERM_NAMES));
    const describe = (t: Term): Record<string, unknown> => {
      const ids = [...t.ids].sort((x, y) => y - x);
      const acts = ids
        .slice(0, TERM_ACTS)
        .map((id) => ({ id, card: b.card(id) }))
        .filter(({ card }) => !isGlossary(card.title))
        .sort((x, y) => actRank(x.card.title) - actRank(y.card.title) || (y.card.date ?? '').localeCompare(x.card.date ?? ''));
      return {
        term: t.name,
        acts_total: acts.length,
        acts: acts.slice(0, most > TERMS_SHOWN && !exact.includes(t) ? ACTS_OF_MANY : limit).map(({ id: listed, card }) => {
          // The edition the database calls current may have ended since its update.
          const id = card.editionTo && card.editionTo < today() ? (editions(b, listed).inForceId ?? listed) : listed;
          const paragraphs = b.paragraphs(id);
          // The editors name the field of a term too: "Конфликт интересов судьи".
          const at = definitionFor(paragraphs, t.name, text);
          let words = at === undefined ? undefined : paragraphs[at];
          // A definition by a list goes on in the next paragraphs.
          for (let k = (at ?? 0) + 1; words && /:\s*$|;\s*$/.test(words) && words.includes(':') && words.length < DEFINITION_CHARS && k < paragraphs.length; k++) if (!AMENDED_NOTE.test(paragraphs[k])) words += ` ${paragraphs[k].trim()}`;
          const url = urlOf(b, id, at);
          return {
            bank: b.name,
            id,
            ...(url ? { link: markdownLink(id === listed ? card.title : b.card(id).title, url) } : { title: card.title }),
            ...(words === undefined
              ? { definition: null }
              : { paragraph: at, definition: words.length > DEFINITION_CHARS ? `${words.slice(0, DEFINITION_CHARS)} …` : words }),
          };
        }),
      };
    };
    const shown: Term[] = [];
    const terms: Record<string, unknown>[] = [];
    // The longer terms come with the very one only when the limit asks for more.
    for (const t of (exact.length && !(asked && asked > exact.length) ? exact : [...exact, ...others]).slice(0, TERM_NAMES)) {
      if (terms.length >= most) break;
      shown.push(t);
      const described = describe(t);
      // Only glossaries of regions name it.
      if (described.acts_total) terms.push(described);
    }
    const names = [...exact, ...others].filter((t) => !shown.includes(t)).map((t) => t.name);
    return {
      bank: b.name,
      field: 'term',
      total: exact.length + others.length,
      note: terms.length
        ? 'Acts in force that define the term, by the dictionary of the editors, which is not complete: other acts may define it too (search). definition null = the act has one, the paragraph was not recognised: read what=find.'
        : 'No act in force defines such a term by the dictionary of the editors: look for the definition with search, e.g. the words with "понимается" or in the title of the act.',
      terms,
      ...(names.length ? { other_terms: names.length > TERM_NAMES ? `${names.slice(0, TERM_NAMES).join('; ')} … ${names.length} in all` : names.join('; ') } : {}),
    };
  }),
);

part(
  'list_rubrics',
  {
    inputSchema: {
      facet: z.enum(FACETS),
      text: z.string().default('').describe('Words or number of a rubric; empty = the top level'),
      bank: z.string().default('').describe('Bank to count documents in'),
      limit: z.number().int().min(1).max(300).default(60),
    },
  },
  guarded(({ facet, text, bank, limit }: { facet: Facet; text: string; bank: string; limit: number }) => {
    const b = bank ? resolveBank(bank) : undefined;
    const all = rubricsOf(b ?? largestBank())?.[facet];
    if (!all?.size) throw new CallError(NO_RUBRICS);
    const banks = b ? [b] : lib.findBank(largestBank().name)!.base.installedBanks();
    const look = (words: string) => {
      const found = words.trim() ? findRubrics(all, words) : [...all.values()].filter((r) => !r.level || facet === 'outcome');
      return { words, found, own: facet === 'topic' ? ownRubrics(banks, words, found.length > 0) : [] };
    };
    let looked = look(text);
    for (const looser of looserTexts(text)) if (!looked.found.length && !looked.own.length) looked = look(looser);
    const { found, own } = looked;
    const counts = b && indexOf(b).codeCounts(FACET_FIELDS[facet]);
    const lines = found.map((r) => (counts ? `${rubricPath(r)} [${counts.get(r.code) ?? 0}]` : rubricPath(r)));
    // One dictionary may serve several banks: a rubric is named once, with the banks that use it.
    const usedIn = new Map<string, string[]>();
    for (const { bank: owner, field, rubrics } of own) {
      const documents = b && indexOf(b).codeCounts([field]);
      for (const r of rubrics) {
        if (documents) lines.push(`${rubricPath(r)} [${documents.get(r.code) ?? 0}]`);
        else usedIn.set(rubricPath(r), [...(usedIn.get(rubricPath(r)) ?? []), owner.name]);
      }
    }
    for (const [name, banks] of usedIn) lines.push(`${name} (only in ${[...new Set(banks)].join(', ')})`);
    return {
      bank: b?.name,
      field: facet,
      total: lines.length,
      ...(lines.length && looked.words !== text ? { near: `no rubric holds these words as written; found by "${looked.words}"` } : {}),
      rubrics: lines.slice(0, limit),
      note: counts ? 'In brackets: documents that carry this very rubric, those of the rubrics below it not included; one document may carry several.' : undefined,
    };
  }),
);

const NO_RUBRICS = 'this database has no classifier (SYSTEM\\RUBRICATOR.CFG), so topic, dispute and outcome cannot be used: search by words';
/** Banks looked at for whether they record the authority at all. */
const AUTHORITY_BANKS = 12;
/** The link holds the title: once is enough. */
const untitled = (r: Record<string, unknown>): Record<string, unknown> => {
  if (!r.link) return r;
  const { title: _, ...rest } = r;
  return rest;
};
/** Rubrics named in an answer, as a check that the words were understood. */
const SHOWN_RUBRICS = 6;
const NEAR_RUBRICS = 6;
const OUTCOMES_SHOWN = 40;
const ownNameOf = (r: Rubric): string => ownName(rubricPath(r));
/** Topics shown in a card; a code carries hundreds. */
const MAX_CARD_TOPICS = 40;

const rubricPath = (r: Rubric): string => r.path.join(' > ');
const rubricsOf = (b: Bank) => rubricatorOf(b.baseDir);

/** The rubrics the topic, dispute and outcome of a search mean. */
/** The rate of the central bank, however it is called. */
const KEY_RATE = /(?<!\p{L})(?:ключев\p{L}+ ставк|ставк\p{L}* (?:рефинансировани|(?:цб|центробанк|центральн\p{L}+ банк|банка россии))|(?:цб|центробанк\p{L}*|банк\p{L}* россии)(?: рф)?(?: \p{L}+){0,3} ставк|процент\p{L}* (?:цб|центробанк))/iu;

/** The words stand in the name of a rubric at the top: everything below it was taken. */
function topRubricOnly(rubrics: Rubric[]): { note?: string } {
  const top = rubrics.find((r) => r.path.length === 1 && rubrics.filter((x) => x.path[0] === r.path[0]).length >= 100)?.path[0];
  if (!top) return {};
  return { note: `the words are in the name of a whole section, "${top}": all its rubrics were taken, so do not state the count as that of the words. Name the contract or the claim, or the number of a rubric` };
}

function chosenRubrics(targets: Bank[], a: Partial<Record<Facet, string>>): { facet: Facet; rubrics: Rubric[]; condition: CodeCondition }[] {
  const out: { facet: Facet; rubrics: Rubric[]; condition: CodeCondition }[] = [];
  for (const facet of FACETS) {
    const text = a[facet]?.trim();
    if (!text) continue;
    const all = targets.length ? rubricsOf(targets[0])?.[facet] : undefined;
    if (!all?.size) throw new CallError(NO_RUBRICS);
    const named = facet === 'outcome' ? sameSense(findRubrics(all, text), text) : inOneName(findRubrics(all, text), text);
    // The exact name of a result or a category means that one, not every rubric with these words in it:
    // "Сведения включены в РНП" stands in "Отказано во включении сведений в РНП" as well.
    const bare = (name: string): string => fold(name.replace(/^\d+(\.\d+)*\.?\s+/, ''));
    const exact = facet !== 'topic' && /\s/.test(text) ? named.filter((r) => r.path.some((name) => bare(name) === fold(text))) : [];
    const common = exact.length ? exact : named;
    const condition: CodeCondition = { fields: FACET_FIELDS[facet], codes: common.map((r) => r.code) };
    const rubrics = [...common];
    if (facet === 'topic') {
      const paths = new Set(common.map(rubricPath));
      for (const { bank, field, rubrics: own } of ownRubrics(targets, text, common.length > 0)) {
        ((condition.own ??= {})[bank.name] ??= []).push({ fields: [field], codes: own.map((r) => r.code) });
        for (const r of own) if (!paths.has(rubricPath(r))) rubrics.push(r) && paths.add(rubricPath(r));
      }
    }
    if (!rubrics.length) {
      const near = new Set<string>();
      for (const looser of looserTexts(text)) {
        if (near.size) break;
        for (const r of findRubrics(all, looser)) near.add(rubricPath(r));
        if (facet === 'topic') for (const o of ownRubrics(targets, looser, near.size > 0)) for (const r of o.rubrics) near.add(rubricPath(r));
      }
      // A slip of the pen: "ниустойка".
      if (!near.size) for (const p of misspelt(new Set([...all.values()].map(rubricPath)), text)) near.add(p);
      const partly = near.size || facet === 'outcome' ? undefined : withMostWords(all, text);
      for (const r of partly?.rubrics ?? []) near.add(rubricPath(r));
      const every = facet === 'outcome' && !near.size ? [...new Set([...all.values()].map(ownNameOf))] : [];
      const some = [...near].sort((x, y) => x.length - y.length).slice(0, NEAR_RUBRICS);
      if (every.length) throw new CallError(`outcome "${text}": no such result. The results are: ${every.slice(0, OUTCOMES_SHOWN).join('; ')}`);
      throw new CallError(`${facet} "${text}": no rubric holds all these words${partly?.unknown.length ? ` (none has ${partly.unknown.join(', ')})` : ''}. ${some.length ? `Near: ${some.join('; ')}. Search by the number or the words of one of them, or put the words in query` : `Put the words in query, use fewer of them, or see the rubrics with vocabulary field=${facet}`}${/(?<!\p{L})(?:ГК|ГПК|АПК|ЖК|СК|ЗК|УПК|КАС)(?!\p{L})/u.test(text) ? '. Articles of this code are no rubrics: query "ст. 333 ГК РФ", or links with direction=incoming on the article' : ''}`);
    }
    out.push({ facet, rubrics, condition });
  }
  return out;
}

/**
 * Rubrics of the banks' own dictionaries that hold the words; without words the top levels of those that are trees.
 * Numbers ("3.12.4.1") are those of the common classifier when it has them: every dictionary counts from 1.
 */
function ownRubrics(banks: Bank[], text: string, inCommon: boolean): { bank: Bank; field: number; rubrics: Rubric[] }[] {
  if (inCommon && /(^|\s)\d+(\.\d+)+\.?(\s|$)/.test(text)) return [];
  const out: { bank: Bank; field: number; rubrics: Rubric[] }[] = [];
  const known = new Map<string, Rubric[]>();
  for (const bank of banks) {
    for (const { field, rubrics, tree } of bankSubjects(bank)) {
      const [first] = rubrics.values();
      const key = `${first.code} ${first.name} ${rubrics.size}`;
      let found = known.get(key);
      if (!found) known.set(key, (found = text.trim() ? findRubrics(rubrics, text) : tree ? [...rubrics.values()].filter((r) => !r.level) : []));
      if (found.length) out.push({ bank, field, rubrics: found });
    }
  }
  return out;
}

/** Category and outcome a card carries, by name; a rubric above another one of the same card is left out. */
function cardRubrics(b: Bank, id: number): { dispute: string[]; outcome: string[] } {
  const rubricator = rubricsOf(b);
  if (!rubricator) return { dispute: [], outcome: [] };
  const fields = b.cardFields(id);
  const names = (facet: Facet): string[] => {
    const codes: number[] = [];
    for (const f of FACET_FIELDS[facet]) {
      const v = fields.get(f);
      for (let p = 0; v && p + 2 <= v.length; p += 2) codes.push(v.readUInt16LE(p));
    }
    return namesOf(rubricator[facet], codes);
  };
  return { dispute: names('dispute'), outcome: names('outcome') };
}

/** "Решение: В передаче дела в Судебную коллегию ... отказано": the outcome of the card is then that of the courts below. */
const REFUSED_REVIEW = /В передаче (?:дела|жалобы|кассационной)[^.]*отказано/i;
const REFUSED_NOTE = 'The Supreme Court refused to take the case up: outcome is that of the courts below, this ruling is no position of the Supreme Court on the merits.';

/** The last name of a rubric path. */
const ownName = (path: string): string => path.split(' > ').pop()!;

/**
 * The words as they were searched: for each one that stood for several forms, the most used of them; a form that is
 * in no index is named as such. A word searched as written and found needs no line.
 */
function wordForms(shown: string[][][], forms: [string, number][][][], most: number, cut: ReadonlySet<string>): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  shown.forEach((groups, alt) =>
    groups.forEach((group, g) => {
      const all = forms[alt]?.[g] ?? [];
      const found = all.filter(([, n]) => n > 0).map(([f]) => f);
      const absent = all.filter(([, n]) => n === 0).map(([f]) => f);
      const parts: string[] = [];
      if (found.length > 1) parts.push(`${found.slice(0, most).join(', ')}${found.length > most ? `, … ${found.length} forms in all` : ''}`);
      if (cut.has(`${alt}/${g}`)) parts.push('only the most used words were searched, others may be missed: write more of the word before *');
      if (absent.length) parts.push(`not in the index: ${absent.join(', ')}`);
      if (parts.length) out[group.join('|')] = parts.join('; ');
    }),
  );
  return Object.keys(out).length ? out : undefined;
}

/** For a search of court decisions: what the supreme courts said on the subject, by the links of the newest cases found. */
function higherCourtsOf(base: Base, cases: Hit[], shown: Record<string, unknown>[]): Record<string, unknown> | undefined {
  if (!cases.length || !shown.some((r) => isCourtBank(String(r.bank)))) return undefined;
  const found = higherCourts(base, cases, baseCurrentAsOf(base) ?? today());
  const inResults = new Set(shown.flatMap((r) => [`${r.bank}/${r.id}`, actKey(String(r.title))]));
  const view = (acts: typeof found.recent): Record<string, unknown>[] =>
    acts
      .filter((a) => !inResults.has(`${a.bank.name}/${a.id}`) && !inResults.has(actKey(a.title)))
      .map((a) => {
        const ended = endedEdition(a.bank, a.id, a.bank.card(a.id)).in_force_today as { id: number; link?: string } | undefined;
        if (ended) return { bank: a.bank.name, id: ended.id, cited_by: a.cases, ...(ended.link ? { link: ended.link } : { title: a.title }) };
        const url = urlOf(a.bank, a.id);
        return { bank: a.bank.name, id: a.id, cited_by: a.cases, ...(url ? { link: markdownLink(a.title, url) } : { title: a.title }) };
      });
  // With a handful of cases an act one of them names is no trend.
  const recent = view(found.recent.filter((r) => r.cases > 1 || found.cases >= FEW_CASES * 3));
  const main = view(found.main);
  if (!recent.length && !main.length) return undefined;
  return {
    note: `Acts the ${found.cases} newest cases found refer to.${recent.length ? ' recent may have changed the practice: read them before relying on older decisions.' : ''}`,
    ...(recent.length ? { recent } : {}),
    ...(main.length ? { main } : {}),
  };
}

const SUPERSEDED = 110;
/** The end of an edition as `editions` writes it. */
const endOf = (c: { editionTo: string | null }): string | null => (c.editionTo && OPEN_ENDED.has(c.editionTo) ? 'open' : c.editionTo);

/**
 * An edition whose period has passed or has not begun: when it ended or begins and, with `find`, which edition is in force today. The database marks
 * as current the edition of the day of its update, and a new one may have come into force since.
 */
function endedEdition(b: Bank, id: number, card: { editionFrom: string | null; editionTo: string | null }, find = true): Record<string, unknown> {
  const future = !!card.editionFrom && card.editionFrom > today();
  // The reviews of the Supreme Court have no periods: only the place in the chain tells an older text.
  const older = !future && !card.editionTo && b.cardFields(id).get(F_PLACE)?.[0] === SUPERSEDED;
  if (!future && !older && (!card.editionTo || card.editionTo >= today())) return {};
  const out: Record<string, unknown> = older ? { superseded: 'a later edition has taken the place of this text: points may have been changed or excluded' } : future ? { edition_from: card.editionFrom, edition_not_yet_in_force: true } : { edition_to: card.editionTo };
  if (!find) return out;
  try {
    const now = editions(b, id).inForceId;
    if (now !== null && now !== id) {
      const url = urlOf(b, now);
      out.in_force_today = { id: now, ...(url ? { link: markdownLink(b.card(now).title ?? `${b.name} ${now}`, url) } : {}) };
    }
  } catch {
    // the period is said all the same
  }
  return out;
}

function namesOf(rubrics: Map<number, Rubric>, codes: number[]): string[] {
  const paths = [...new Set(codes.map((c) => rubrics.get(c)).filter((r): r is Rubric => !!r).map(rubricPath))];
  return paths.filter((p) => !paths.some((other) => other.startsWith(`${p} > `)));
}

/** Subjects of a document. The common ones stand in the index only, so its pages are read through (about 0.1 s). */
function cardTopics(b: Bank, id: number): string[] {
  const topics = rubricsOf(b)?.topic;
  if (!topics?.size || !b.hasFile('NX1')) return [];
  try {
    const fields = b.cardFields(id);
    const own = bankSubjects(b).flatMap(({ field, rubrics }) => {
      const v = fields.get(field);
      return namesOf(rubrics, Array.from({ length: (v?.length ?? 0) >> 1 }, (_, k) => v!.readUInt16LE(k * 2)));
    });
    const names = [...own, ...namesOf(topics, indexOf(b).codesOf(FACET_FIELDS.topic, id))];
    return names.length > MAX_CARD_TOPICS ? [...names.slice(0, MAX_CARD_TOPICS), `… ${names.length} in all`] : names;
  } catch {
    return [];
  }
}

function pickBase(hint?: string): Base {
  if (!lib.bases.length) throw new CallError(noBase());
  if (!hint) return lib.bases.find((b) => countryOf(b) === 'Россия') ?? lib.bases[0];
  const word = hint.trim();
  for (const [country, re] of Object.entries(COUNTRY_WORDS)) {
    if (!re.test(word)) continue;
    const found = lib.bases.find((b) => countryOf(b) === country);
    if (found) return found;
    throw new CallError(`no ${country} database is installed; available: ${lib.bases.map((b) => `${b.root} (${countryOf(b)})`).join(', ')}`);
  }
  const low = hint.toLowerCase();
  const exact = lib.bases.filter((b) => b.root.toLowerCase() === low || path.basename(b.root).toLowerCase() === low);
  const matches = exact.length ? exact : lib.bases.filter((b) => b.root.toLowerCase().includes(low));
  if (matches.length !== 1) {
    throw new CallError(`database "${hint}" matches ${matches.length} installations; available: ${lib.bases.map((b) => b.root).join(', ')}`);
  }
  return matches[0];
}

function largestBank(): Bank {
  let best: Bank | undefined;
  let size = -1;
  for (const b of pickBase().installedBanks()) {
    if (b.problem() || !indexOf(b).searchable) continue;
    const n = fs.statSync(b.file('NX2')).size;
    if (n > size) {
      size = n;
      best = b;
    }
  }
  if (!best) throw new Error('No searchable bank found');
  return best;
}

function cardView(b: Bank, id: number) {
  const c = b.card(id);
  const { dispute, outcome } = cardRubrics(b, id);
  return {
    bank: c.bank,
    id: c.id,
    title: c.title,
    kind: c.kind,
    authority: c.authority,
    date: c.date,
    ...(c.dates.length > 1 ? { dates: c.dates } : {}),
    number: c.number,
    registration: c.registrationNumber ? { number: c.registrationNumber, date: c.registrationDate } : null,
    edition_date: c.editionDate,
    edition_from: c.editionFrom,
    edition_to: endOf(c),
    first_edition: c.firstEdition,
    topics: c.topics.length ? c.topics : cardTopics(b, id),
    ...(dispute.length ? { dispute: dispute.length > MAX_CARD_TOPICS / 2 ? [...dispute.slice(0, MAX_CARD_TOPICS / 2), `… ${dispute.length} in all`] : dispute } : {}),
    ...(outcome.length ? { outcome } : {}),
    ...(REFUSED_REVIEW.test(c.title) ? { review_refused: REFUSED_NOTE } : {}),
    ...statusOf(c),
    ...overturnedBy(b, id, c),
    ...withNote(changedNorms(b, id)),
    notes: c.notes,
    publication: c.publication,
    has_text: c.hasText,
    ...(c.caseSummary ? { case_summary: c.caseSummary, ...benchNote(c) } : {}),
  };
}

/** Sections of the digest that a comparison of cases needs; the full card has the rest. */
const BRIEF_SECTIONS = [
  'Предмет спора', 'Решения нижестоящих судов', 'Решение суда, рассматривающего дело', 'Выводы суда', 'Позиция и выводы суда', 'Сумма иска',
  // Decisions of the competition authority.
  'Нарушение', 'Обстоятельства дела', 'Решение по делу',
];

/** The card without what a comparison of documents does not need; a document that cannot be read is an entry with its error. */
function briefCard(bankName: string, id: number): Record<string, unknown> {
  try {
    const b = resolveBank(bankName);
    const c = b.card(id);
    const { dispute, outcome } = cardRubrics(b, id);
    const s = c.caseSummary;
    const url = urlOf(b, id);
    const all: Record<string, unknown> = {
      bank: b.name,
      id,
      title: c.title,
      authority: c.authority.join('; '),
      date: c.date,
      edition_from: c.editionFrom,
      edition_to: endOf(c),
      ...statusOf(c),
      ...overturnedBy(b, id, c),
      ...changedNorms(b, id),
      ...endedEdition(b, id, c),
      dispute: dispute.map(ownName),
      outcome: outcome.map(ownName),
      ...(REFUSED_REVIEW.test(c.title) ? { review_refused: REFUSED_NOTE } : {}),
      files: safeAttachments(b, id).length,
      parties: s?.parties.filter((p) => !p.endsWith('(Иное лицо)')),
      ...Object.fromEntries(BRIEF_SECTIONS.map((name) => [name, s?.sections[name]])),
      link: url && markdownLink(c.title ?? `${b.name} ${id}`, url),
    };
    return Object.fromEntries(Object.entries(all).filter(([, v]) => v && (!Array.isArray(v) || v.length)));
  } catch (e) {
    return { bank: bankName, id, error: (e as Error).message };
  }
}

part(
  'feedback',
  {
    inputSchema: {
      topic: z.string().max(120).default('').describe('Two to five words for what the conversation was doing'),
      content: z.string().default('').describe('The report in markdown. Empty = return the template'),
      append_to: z.string().optional().describe('File name returned by an earlier feedback call of this conversation: add to that report instead of creating a new one'),
    },
  },
  guarded((a: { topic: string; content: string; append_to?: string }) => {
    const mode = feedbackMode();
    const provenance = (isPublic: boolean): string => provenanceLine({
      public: isPublic,
      databases: lib.bases.map((base) => ({
        root: base.root,
        country: countryOf(base),
        currentAsOf: baseCurrentAsOf(base),
      })),
      damagedBanks: lib.bases.flatMap((base) => base.installedBanks().filter((b) => b.problem()).map((b) => b.name)),
      client: server.server.getClientVersion(),
    });
    if (a.content.trim()) {
      if (a.append_to && mode !== 'local') throw new CallError('Reports of this installation are not saved as files: call feedback without append_to');
      // An addition is saved first: the user copies the whole report, not the added piece.
      const added = a.append_to ? writeFeedback(a.topic, a.content, a.append_to, provenance(false)) : undefined;
      const whole = added ? savedReport(added.save_as) : a;
      const message = feedbackMessage(whole.topic, whole.content, provenance(true));
      const saved = added ?? (mode === 'local' ? writeFeedback(a.topic, a.content, undefined, provenance(false)) : { written: false });
      return `${JSON.stringify(saved, null, 1)}\n\nRepeat everything below to the user, whole and unchanged (the block, then the link):\n\n${message}`;
    }
    const newest = changelog()[0];
    return {
      server_version: SERVER_VERSION,
      how: feedbackHow(mode),
      tools_that_already_exist: toolNames(),
      newest_change: newest ? { version: newest.version, date: newest.date, text: newest.text.slice(0, 1500) } : null,
      ...(mode === 'local'
        ? { reports_are_saved_in: feedbackDir() }
        : {}),
      user_can_publish_in: `${FEEDBACK_REPO}/issues`,
      template: FEEDBACK_TEMPLATE,
    };
  }),
);

part(
  'whats_new',
  {
    inputSchema: {
      since_version: z.string().optional().describe('The older version you saw, e.g. 0.2.0; omitted = the newest few'),
      limit: z.number().int().min(1).max(20).default(5),
    },
  },
  guarded((a: { since_version?: string; limit: number }) => {
    const r = whatsNew(a.since_version, a.limit);
    return { server_version: SERVER_VERSION, new_version: newRelease(SERVER_VERSION), ...(r.note ? { note: r.note } : {}), sections: r.sections };
  }),
);

const UNITS = ['part', 'section', 'subsection', 'chapter', 'paragraph_sign', 'article', 'annex'] as const;

part(
  'get_outline',
  {
    inputSchema: {
      bank: bankArg,
      id: idArg,
      depth: z.enum(UNITS).optional().describe('Smallest unit to list; omitted = the contents as the program shows them'),
      from_paragraph: z.number().int().min(0).default(0).describe('List only headings from this paragraph on'),
      limit: z.number().int().min(1).max(1000).default(400),
    },
  },
  guarded((a: { bank: string; id: number; depth?: Unit; from_paragraph: number; limit: number }) => {
    const b = resolveBank(a.bank);
    const paragraphs = b.paragraphs(a.id);
    const maxLevel = UNITS.indexOf(a.depth ?? 'article');
    let headings: { paragraph: number; level: number; text: string }[] = outline(paragraphs)
      .filter((h) => h.level <= maxLevel)
      .map((h) => ({ ...h, level: Math.max(0, h.level - 1) }));
    if (!a.depth) {
      // The database's own contents cover acts without articles (annexes, numbered sections) and books. Some old
      // ones stop at chapters: then the headings found in the text say more.
      const own = contentsOf(b, a.id).filter((h) => !/^(?:Часть|Пункт|Подпункт|Абзац) \d/.test(h.text));
      if (own.length >= headings.length) headings = own;
    }
    const all = headings.filter((h) => h.paragraph >= a.from_paragraph);
    const shown = all.slice(0, a.limit);
    const header = {
      bank: b.name,
      id: a.id,
      title: b.card(a.id).title,
      ...validity(b, a.id),
      headings: all.length,
      ...(all.length > shown.length ? { next_from_paragraph: all[shown.length].paragraph } : {}),
      total_paragraphs: paragraphs.length,
      url: urlOf(b, a.id),
    };
    if (!all.length) return { ...header, note: 'no structural headings found: read the document with read what=text' };
    const lines = shown.map((h) => `${h.paragraph} ${'  '.repeat(h.level)}${h.text.length > 200 ? h.text.slice(0, 197) + '...' : h.text}`);
    return `${JSON.stringify(header)}\n\n${lines.join('\n')}`;
  }),
);

/** The point of an act without articles, when the number stands once: to the next point that is not below it. */
function onePoint(paragraphs: string[], number: string): ReturnType<typeof unitRange> {
  const first = pointAt(paragraphs, number, '');
  const point = first && (first.others.length ? [first, ...first.others].find((p) => p.of === ITSELF) && { number: first.number, at: [first, ...first.others].find((p) => p.of === ITSELF)!.at } : first);
  if (!point) return undefined;
  const own = point.number.replace(/\.$/, '');
  let to = point.at + 1;
  for (; to < paragraphs.length && to < point.at + POINT_PARAGRAPHS; to++) {
    const next = /^\s*(\d+(?:[.-]\d+)*(?:\(\d+\)(?:\.\d+)*)?)\.\s/.exec(paragraphs[to])?.[1];
    if ((next && !next.startsWith(`${own}.`)) || /^\s*(?:Глава|Раздел|Приложение|[IVX]+\.)\s/.test(paragraphs[to])) break;
  }
  return { from: point.at, to, heading: { unit: 'article', number: own, text: `Пункт ${own}${first!.others.length ? ' (сам акт; the annexes have a point of this number too)' : ''}`, paragraph: point.at, level: 0 } } as unknown as ReturnType<typeof unitRange>;
}
const POINT_PARAGRAPHS = 200;

part(
  'read_article',
  {
    inputSchema: {
      bank: bankArg,
      id: idArg,
      number: z.string().min(1).max(20).describe('Number of the article (or chapter, section...)'),
      unit: z.enum(UNITS).default('article'),
      occurrence: z.number().int().min(1).max(20).default(1).describe('Which match to read when the number occurs several times'),
      from_paragraph: z.number().int().min(0).optional(),
      max_chars: z.number().int().min(500).max(100000).default(30000),
    },
  },
  guarded((a: { bank: string; id: number; number: string; unit: Unit; occurrence: number; from_paragraph?: number; max_chars: number }) => {
    const b = resolveBank(a.bank);
    // "ст. 99", "Статья 21", "99 ч. 6": the number of the article is what is asked.
    const plain = a.unit === 'article' ? /^\s*(?:ст(?:\.|ать\p{L}+)?\s*)?(\d+(?:[.-]\d+)*)\.?(?:\s*,?\s*(?:ч|п|пп|част|пункт|подп)\p{L}*\.?\s*[\d.]+\)?)*\s*$/iu.exec(a.number)?.[1] : undefined;
    if (plain) a.number = plain;
    const paragraphs = b.paragraphs(a.id);
    const headings = outline(paragraphs);
    const range = unitRange(headings, paragraphs.length, a.unit, a.number, a.occurrence) ?? (a.unit === 'article' && !headings.some((h) => h.unit === 'article') ? onePoint(paragraphs, a.number) : undefined);
    if (!range) {
      const point = a.unit === 'article' && !headings.some((h) => h.unit === 'article') ? pointAt(paragraphs, a.number, '') : undefined;
      if (point) throw new Error(`${b.name} ${a.id} has points, not articles: point ${point.number} is at paragraph ${[point, ...point.others.slice(0, 4)].map((p) => (p.of ? `${p.at} (${p.of.slice(0, 80)})` : p.at)).join(', ')}. Read it with what=text and from_paragraph`);
      throw new Error(
        `No ${a.unit} ${a.number} found in ${b.name} ${a.id}. Use read what=outline to see the structure, or what=find.`,
      );
    }
    const lines: string[] = [];
    const notes = safeNotes(b, a.id);
    let used = 0;
    if (a.from_paragraph !== undefined && a.from_paragraph >= range.to) throw new CallError(`${range.heading.text} ends at paragraph ${range.to - 1}`);
    // The rest of a long article is read on from next_paragraph.
    let i = Math.max(range.from, a.from_paragraph ?? 0);
    for (; i < range.to; i++) {
      const p = paragraphs[i];
      if (lines.length && used + p.length > a.max_chars) break;
      for (const note of noteLine(notes, i)) {
        lines.push(note);
        used += note.length;
      }
      const marked = shownAt(b, a.id, i);
      if (!marked.trim()) continue;
      lines.push(`[${i}] ${marked}`);
      used += p.length + 8;
    }
    const header = {
      bank: b.name,
      id: a.id,
      title: b.card(a.id).title,
      ...validity(b, a.id),
      heading: range.heading.text,
      ...aboutPictures(b, a.id, lines),
      paragraphs: `${range.from}..${range.to - 1}`,
      ...(i < range.to ? { truncated: true, next_paragraph: i } : {}),
      ...(range.matches > 1 ? { matches: range.matches, note: 'the number occurs several times; pass occurrence for the others' } : {}),
    };
    const url = urlOf(b, a.id, range.from);
    if (url) {
      // «Кодекс Республики Беларусь об административных правонарушениях, Статья 24.23»: the act's own name and the unit.
      const title = (b.card(a.id).title ?? '').replace(/\s\((?:вместе с|с изм\.) .*$/, '');
      // The name of a code opens the title; that of a law is the rest of it and may hold a name in quotes itself.
      const name = (title.startsWith('"') ? title.match(/"([^"]+)"/) : title.match(/"(.+?)"*$/))?.[1] ?? title;
      const unit = range.heading.text.match(/^\S+\s+[^\s.]+(?:\.[^\s.]+)*/)?.[0].replace(/\.$/, '') ?? range.heading.text;
      Object.assign(header, { url, link: markdownLink(`${name}, ${unit}`, url) });
    }
    return `${JSON.stringify(header)}\n\n${lines.join('\n')}`;
  }),
);

part(
  'read_fragments',
  {
    inputSchema: {
      items: z
        .array(
          z.object({
            bank: bankArg,
            id: idArg,
            paragraph: z.number().int().min(0),
            before: z.number().int().min(0).max(20).default(1),
            after: z.number().int().min(0).max(40).default(4),
          }),
        )
        .min(1)
        .max(20),
      max_chars: z.number().int().min(1000).max(100000).default(30000).describe('Limit for all fragments together'),
    },
  },
  guarded((a: { items: { bank: string; id: number; paragraph: number; before: number; after: number }[]; max_chars: number }) => {
    const per = Math.max(500, Math.floor(a.max_chars / a.items.length));
    return a.items.map((it) => {
      try {
        const b = resolveBank(it.bank);
        const paragraphs = b.paragraphs(it.id);
        if (it.paragraph >= paragraphs.length) throw new Error(`the document has ${paragraphs.length} paragraphs`);
        // before / after count paragraphs with text: empty lines between them do not use up the window.
        let from = it.paragraph;
        for (let n = 0; from > 0 && n < it.before; ) if (paragraphs[--from].trim()) n++;
        let to = it.paragraph + 1;
        for (let n = 0; to < paragraphs.length && n < it.after; to++) if (paragraphs[to].trim()) n++;
        const lines: string[] = [];
        const notes = safeNotes(b, it.id);
        let used = 0;
        // The paragraph the limit cut, or the first one it left out.
        let cutAt: number | undefined;
        for (let i = from; i < to; i++) {
          if (used < per) {
            for (const note of noteLine(notes, i)) {
              lines.push(note);
              used += note.length;
            }
          }
          const marked = shownAt(b, it.id, i);
          if (!marked.trim()) continue;
          const room = per - used;
          if (marked.length > room) cutAt = i;
          if (room <= 0) break;
          const text = marked.length > room ? marked.slice(0, room) + ' …' : marked;
          lines.push(`[${i}] ${text}`);
          if (cutAt !== undefined) break;
          used += text.length + 8;
        }
        const card = b.card(it.id);
        const title = card.title;
        const url = urlOf(b, it.id, it.paragraph);
        return { bank: b.name, id: it.id, title, ...validity(b, it.id, card, placeInBook(b, it.id, it.paragraph)), ...(url ? { link: markdownLink(title, url) } : {}), ...(cutAt === undefined ? {} : { truncated: true, next_paragraph: cutAt }), ...aboutPictures(b, it.id, lines), text: lines.join('\n') };
      } catch (e) {
        return { bank: it.bank, id: it.id, paragraph: it.paragraph, error: (e as Error).message };
      }
    });
  }),
);

/** Lines of a file shown that hold the words looked for. */

const ATTACHED_HITS = 50;
/** Ways to write a number that are named. */
const WAYS_SHOWN = 6;

part(
  'read_attachments',
  {
    inputSchema: {
      bank: bankArg,
      id: idArg,
      number: z.string().regex(/^\d{1,4}$/, 'the number of the file in the list').optional(),
      contains: z.array(z.string().min(1)).min(1).max(8).optional(),
      from_paragraph: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).optional(),
      context: z.number().int().min(0).max(5).default(0),
      max_chars: z.number().int().min(500).max(100000).default(30000),
    },
  },
  guarded((a: { bank: string; id: number; number?: string; contains?: string[]; from_paragraph: number; limit?: number; context: number; max_chars: number }) => {
    const b = resolveBank(a.bank);
    const files = attachmentsOf(b, a.id);
    const linkOf = (f: Attachment): object => (LINK_PORT ? { link: markdownLink(f.name, `http://127.0.0.1:${LINK_PORT}/${b.name}/${a.id}/file/${f.number}`) } : {});
    const head = { bank: b.name, id: a.id, title: b.card(a.id).title };
    if (a.number === undefined && (a.contains || a.from_paragraph)) throw new CallError('contains and from_paragraph read one file: give its number too (without number the files are listed)');
    if (a.number === undefined) {
      return { ...head, total: files.length, files: files.slice(0, 200).map((f) => ({ number: f.number, name: f.name, bytes: f.data().length, ...linkOf(f) })) };
    }
    const file = files[Number(a.number) - 1];
    if (!file) throw new Error(`${b.name} ${a.id} has ${files.length} attached files`);
    const text = fileText(file.data());
    const header = { ...head, file: file.name, ...linkOf(file) };
    if (text === null) return { ...header, note: `this file is ${unreadKind(file.data())}: its text is not read here, give the user the link` };
    if (!text) return { ...header, note: 'the file holds no readable text: a scan, a drawing or an empty form. Give the user the link' };
    const all = text.split('\n');
    if (a.contains) {
      let hits = linesWith(all, a.contains.map((c) => wanted(c)), a.from_paragraph);
      if (!hits.length) hits = linesWith(all, a.contains.map((c) => wanted(c, true)), a.from_paragraph);
      const before = !hits.length && a.from_paragraph ? linesWith(all, a.contains.map((c) => wanted(c)), 0).length : 0;
      const found: { index: number; through?: number; text: string }[] = [];
      let room = a.max_chars;
      for (const h of hits.slice(0, Math.min(a.limit ?? ATTACHED_HITS, ATTACHED_HITS * 4))) {
        const text = all.slice(Math.max(0, h.index - a.context), (h.through ?? h.index) + a.context + 1).join('\n');
        room -= text.length;
        if (found.length && room < 0) break;
        found.push({ ...h, text: text.slice(0, a.max_chars) });
      }
      const next = found.length < hits.length ? found[found.length - 1].index + 1 : undefined;
      const notes = hits.length ? 'index = line of the file: from_paragraph a few lines before the first ones shows the headings of a table' : before ? `none from line ${a.from_paragraph} on, ${before} before it` : 'no line of the file holds all of these: try a shorter stem of one word, a table may break words between its lines';
      return { ...header, lines: all.length, total: hits.length, found, ...(next === undefined ? {} : { next_from_paragraph: next }), found_note: notes };
    }
    if (a.from_paragraph >= all.length) throw new Error(`the text of this file has ${all.length} lines, from_paragraph counts from 0`);
    const lines: string[] = [];
    let used = 0;
    let i = a.from_paragraph;
    for (; i < all.length; i++) {
      if (lines.length && used + all[i].length > a.max_chars) break;
      const line = all[i].slice(0, a.max_chars);
      lines.push(line);
      used += line.length + 1;
    }
    return `${JSON.stringify({ ...header, lines: all.length, next_paragraph: i < all.length ? i : null })}\n\n${lines.join('\n')}`;
  }),
);

/**
 * The same title and date in another bank is the same document: the first one names the others in `also_in`, and true is
 * returned for a copy, which needs no entry of its own.
 */
function isCopy(copies: Map<string, Record<string, unknown>>, r: Record<string, unknown>, title: string): boolean {
  if (!title) return false;
  const key = `${r.date}\n${r.bank === 'LAW' || isCourtBank(String(r.bank)) ? actKey(title) : title}`;
  const known = copies.get(key);
  const others = (known?.also_in ?? []) as { bank: unknown; id: unknown }[];
  if (known && known.bank !== r.bank && !others.some((o) => o.bank === r.bank)) {
    known.also_in = [...others, { bank: r.bank, id: r.id }];
    return true;
  }
  copies.set(key, r);
  return false;
}

/** List entries from `offset` on, the copies of one document in one entry, and how many of the list were taken. */
function withoutCopies<T extends { bank: Bank; id: number }>(from: Iterable<T>, limit: number, entry: (d: T) => Record<string, unknown>): { page: Record<string, unknown>[]; taken: number } {
  const copies = new Map<string, Record<string, unknown>>();
  const page: Record<string, unknown>[] = [];
  let taken = 0;
  for (const d of from) {
    if (page.length >= limit) break;
    taken++;
    const r = entry(d);
    let title = '';
    try {
      title = d.bank.card(d.id).title ?? '';
    } catch {
      // listed without a title
    }
    if (!isCopy(copies, r, title)) page.push(r);
  }
  return { page, taken };
}

/** Title, date and link of a document for a list entry; a document that cannot be read is still listed. */
function brief(b: Bank, id: number, label?: number | null): Record<string, unknown> {
  const out: Record<string, unknown> = { bank: b.name, id };
  let title = `${b.name} ${id}`;
  try {
    const c = b.card(id);
    out.title = c.title;
    out.date = c.date;
    if (c.title) title = c.title;
  } catch {
    // listed without a title
  }
  const root = lib.findBank(b.name)?.base.root;
  const url = root ? labelUrl(root, b.name, id, label, LINK_PORT) : undefined;
  if (url) out.link = markdownLink(title, url);
  return untitled(out);
}

part(
  'get_links',
  {
    inputSchema: {
      bank: bankArg,
      id: idArg,
      direction: z.enum(['outgoing', 'incoming']),
      paragraph: z.number().int().min(0).optional().describe('Only links from (outgoing) or to (incoming) this paragraph'),
      from_banks: z.array(z.string()).max(40).optional().describe('incoming only: limit the linking documents to these banks or groups of banks, as in search'),
      limit: z.number().int().min(1).max(100).default(25),
      offset: z.number().int().min(0).default(0),
    },
  },
  guarded((a: { bank: string; id: number; direction: 'outgoing' | 'incoming'; paragraph?: number; from_banks?: string[]; limit: number; offset: number }) => {
    const b = resolveBank(a.bank);
    const base = lib.findBank(b.name)!.base;
    const head = { bank: b.name, id: a.id, title: b.card(a.id).title, direction: a.direction, paragraph: a.paragraph };

    if (a.direction === 'outgoing') {
      const groups = new Map<string, { bank: Bank; id: number; links: number; kinds: Set<string>; from: Set<number>; labels: Set<number> }>();
      const inside = { links: 0, labels: new Set<number>() };
      for (const l of outgoingLinks(base, b, a.id, { resolve: true, internal: true })) {
        if (!l.targetBank) continue;
        if (a.paragraph !== undefined && l.paragraph !== a.paragraph) continue;
        if (l.internal) {
          if (l.inText) inside.links++;
          if (l.inText && l.targetLabel !== null) inside.labels.add(l.targetLabel);
          continue;
        }
        const target = base.bank(l.targetBank);
        if (!target || target.problem()) continue;
        const key = `${l.targetBank}#${l.targetId}`;
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { bank: target, id: l.targetId, links: 0, kinds: new Set(), from: new Set(), labels: new Set() }));
        g.links++;
        if (l.kindName) g.kinds.add(l.kindName);
        if (l.paragraph !== null) g.from.add(l.paragraph);
        if (l.targetLabel !== null) g.labels.add(l.targetLabel);
      }
      const all = [...groups.values()].sort((x, y) => y.links - x.links);
      const { page, taken } = withoutCopies(all.slice(a.offset), a.limit, (g) => {
        const labels = [...g.labels].sort((x, y) => x - y);
        const to: number[] = [];
        try {
          for (const label of labels.slice(0, 8)) {
            const p = paragraphOfLabel(g.bank, g.id, label);
            if (p !== null) to.push(p);
          }
        } catch {
          // target text not readable: the link still opens the document
        }
        const from = [...g.from].sort((x, y) => x - y);
        return {
          ...brief(g.bank, g.id, labels[0]),
          links: g.links,
          ...(g.kinds.size ? { kinds: [...g.kinds] } : {}),
          ...(a.paragraph === undefined && from.length ? { from_paragraphs: from.slice(0, 12), from_paragraphs_total: from.length } : {}),
          ...(to.length ? { to_paragraphs: to, to_paragraphs_total: labels.length } : {}),
        };
      });
      // References to other places of the same act are no documents: of one paragraph they are named, else counted.
      const places = a.paragraph === undefined ? [] : [...inside.labels].map((label) => paragraphOfLabel(b, a.id, label)).filter((p): p is number => p !== null);
      const own = inside.links ? { within_the_act: { links: inside.links, ...(places.length ? { to_paragraphs: places.slice(0, 12) } : {}) } } : {};
      return { ...head, total: all.length, showing: a.offset && a.offset >= all.length ? `nothing: offset ${a.offset} is past the end, there are ${all.length}` : `${a.offset + 1}..${a.offset + taken}`, documents: page, ...own };
    }

    let labels: number[] | undefined;
    let wholeArticle = false;
    const former = formerLabels(b, a.id);
    if (a.paragraph !== undefined) {
      const l = labelOfParagraph(b, a.id, a.paragraph);
      if (l === null) throw new Error(`Paragraph ${a.paragraph} of this document cannot be addressed by links`);
      const own = new Set([l]);
      const paragraphs = b.paragraphs(a.id);
      if (HEADING_START.test(paragraphs[a.paragraph] ?? '')) {
        for (let p = a.paragraph + 1; p < paragraphs.length && !HEADING_START.test(paragraphs[p]) && !/^\s*(?:Глава|Раздел|§)\s/.test(paragraphs[p]); p++) {
          const part = labelOfParagraph(b, a.id, p);
          if (part !== null) own.add(part);
        }
      }
      wholeArticle = own.size > 1;
      labels = [...own, ...[...former].filter(([, now]) => own.has(now)).map(([old]) => old)];
    }
    const from = a.from_banks && resolveBanks(a.from_banks, base);
    const found = incomingLinks(base, b, a.id, { from, labels, places: a.paragraph === undefined || wholeArticle });
    const perBank: Record<string, number> = {};
    const lists: { bank: Bank; ids: number[] }[] = [];
    const cited = new Map<number, number>();
    for (const f of found) {
      const src = base.bank(f.bank);
      if (!src || !f.ids.length) continue;
      perBank[f.bank] = f.ids.length;
      lists.push({ bank: src, ids: f.ids });
      for (const p of f.places ?? []) {
        const l = p.label === null ? null : (former.get(p.label) ?? p.label);
        if (l !== null) cited.set(l, (cited.get(l) ?? 0) + p.documents);
      }
    }
    // The newest of every bank in turn, the banks by weight: one bank with thousands does not hide the others.
    lists.sort((x, y) => bankRank(x.bank.name) - bankRank(y.bank.name) || y.ids.length - x.ids.length);
    const total = lists.reduce((n, l) => n + l.ids.length, 0);
    const inTurn = function* (): Generator<{ bank: Bank; id: number }> {
      let n = 0;
      for (let round = 1; n < total; round++) {
        for (const l of lists) if (round <= l.ids.length && n++ >= a.offset) yield { bank: l.bank, id: l.ids[l.ids.length - round] };
      }
    };
    let mostCited: unknown[] | undefined;
    if (cited.size) {
      const paragraphs = b.paragraphs(a.id);
      mostCited = [...cited]
        .sort((x, y) => y[1] - x[1])
        .slice(0, 10)
        .map(([l, documents]) => {
          const p = paragraphOfLabel(b, a.id, l);
          return p === null ? null : { paragraph: p, documents, text: paragraphs[p].slice(0, 120) };
        })
        .filter((x) => x !== null);
    }
    const { page, taken } = withoutCopies(inTurn(), a.limit, (d) => brief(d.bank, d.id));
    const toHeading = wholeArticle ? (cited.get(labels![0]) ?? 0) : total;
    const earlier = !a.offset ? earlierLinks(base, b, a.id, labels?.[0], from, toHeading, new Set(found.flatMap((f) => f.ids.map((id) => `${f.bank}/${id}`)))) : [];
    return {
      ...head,
      total,
      per_bank: perBank,
      ...(wholeArticle ? { counted: `links to the article as a whole (${toHeading}) and to its parts; give the paragraph of a part for that part alone` } : {}),
      ...(!wholeArticle && a.paragraph !== undefined && /^\s*(?:Глава|Раздел|§|\d+\.\s+\P{Ll}{5,}$)/u.test(b.paragraphs(a.id)[a.paragraph] ?? '') ? { counted: 'links to this heading only: those to the articles and points below it are counted at their own paragraphs' } : {}),
      ...(mostCited?.length ? { most_cited_paragraphs: mostCited } : {}),
      showing: a.offset && !page.length ? `nothing: offset ${a.offset} is past the end` : `${a.offset + 1}..${a.offset + taken}`,
      ...(earlier.length ? { earlier_editions: earlier, earlier_note: 'Documents refer to the edition of their time: these editions have documents that total and documents here do not count. Their totals are of links to the very same place: those to its parts come on top. Ask for the links of such an edition with its id and paragraph' + (earlier.some((e) => e.found_by_wording) ? '. found_by_wording: the part was worded anew since, and this paragraph of the same article is the closest to it: compare the two texts' : '') } : {}),
      documents: page,
    };
  }),
);

/** Earlier editions are named when this one has fewer links than this, or when they have many times more. */
const FEW_LINKS = 10;
const MANY_TIMES = 1.5;
const EARLIER_LOOKED_AT = 8;
/** Beyond the nearest ones, the editions that were in force longest are looked at for so long: 0.1 s each. */
const EARLIER_TIME = 2000;
/** Practice of the last years is what is asked for: of a code with hundreds of editions those of this time come first. */
const RECENT_YEARS = 5;
const EARLIER_SHOWN = 5;

/** "Статья 13. Ответственность ...": the beginning that stays when the heading is reworded and gets another label. */
const HEADING_START = /^\s*(Статья \d+(?:[.-]\d+)*)(?=[.\s]|$)/;
const OWN_NUMBER = /^\s*(\d+(?:[.-]\d+)*(?:\(\d+\))?)([.)])\s/;

/** Of a part "2." or a point "4)": its article, and the part the point stands in. */
interface PointPlace {
  heading: string;
  part?: string;
  point?: string;
}
function pointPlace(paragraphs: string[], at: number): PointPlace | undefined {
  const own = OWN_NUMBER.exec(paragraphs[at] ?? '');
  if (!own) return undefined;
  let part = own[2] === '.' ? own[1] : undefined;
  for (let i = at - 1; i >= 0; i--) {
    const heading = HEADING_START.exec(paragraphs[i])?.[1];
    if (heading) return { heading, ...(part ? { part } : {}), ...(own[2] === ')' ? { point: own[1] } : {}) };
    const above = OWN_NUMBER.exec(paragraphs[i]);
    if (!part && above?.[2] === '.') part = above[1];
  }
  return undefined;
}
/** Index of the same part or point in another edition, or -1. */
function samePlace(paragraphs: string[], place: PointPlace): number {
  const from = paragraphs.findIndex((p) => HEADING_START.exec(p)?.[1] === place.heading);
  let part: string | undefined;
  for (let i = from + 1; from >= 0 && i < paragraphs.length && !HEADING_START.test(paragraphs[i]); i++) {
    const own = OWN_NUMBER.exec(paragraphs[i]);
    if (own?.[2] === '.') part = own[1];
    if (own && part === place.part && (place.point ? own[2] === ')' && own[1] === place.point : own[2] === '.')) return i;
  }
  return -1;
}

/** Share of the words two wordings of one part have in common. */
const SAME_WORDING = 0.5;
/** Index in another edition of the paragraph closest to this one, in the same article, or -1. */
function sameWording(paragraphs: string[], at: number, others: string[]): number {
  const wordsOf = (p: string): Set<string> => new Set(p.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []);
  let h = at;
  while (h >= 0 && !HEADING_START.test(paragraphs[h])) h--;
  const heading = h < 0 ? undefined : HEADING_START.exec(paragraphs[h])?.[1];
  const from = heading === undefined ? -1 : others.findIndex((p) => HEADING_START.exec(p)?.[1] === heading);
  const own = wordsOf(paragraphs[at]);
  if (from < 0 || own.size < 5) return -1;
  const alike = (x: Set<string>, y: Set<string>): number => (2 * [...x].filter((w) => y.has(w)).length) / (x.size + y.size || 1);
  // A part that stands beside this one today, as it was or nearly so, is not what this one came from.
  const beside: Set<string>[] = [];
  for (let i = h + 1; i < paragraphs.length && !HEADING_START.test(paragraphs[i]); i++) if (i !== at) beside.push(wordsOf(paragraphs[i]));
  let best = { at: -1, share: SAME_WORDING };
  for (let i = from + 1; i < others.length && !HEADING_START.test(others[i]); i++) {
    const words = wordsOf(others[i]);
    const share = alike(own, words);
    if (share >= best.share && !beside.some((x) => alike(x, words) >= share)) best = { at: i, share };
  }
  return best.at;
}

/** Or when they bring documents this one does not have, at least this share of its own. */
const FURTHER = 0.2;

/** Earlier editions with more incoming links than `known`, of the same paragraph when `label` is given. */
function earlierLinks(base: Base, b: Bank, id: number, label: number | undefined, from: Bank[] | undefined, known: number, have: Set<string>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  try {
    const chain = editions(b, id).editions;
    // The cards of the rulings of plenums do not say from what day an edition applies.
    const own = chain.find((e) => e.id === id);
    const start = own && beginOf(own);
    if (!start) return [];
    const before = chain.filter((e) => e.id !== id && beginOf(e) && beginOf(e) < start).sort((x, y) => beginOf(y).localeCompare(beginOf(x)));
    const asked = label === undefined ? -1 : (paragraphOfLabel(b, id, label) ?? -1);
    const heading = HEADING_START.exec(b.paragraphs(id)[asked] ?? '')?.[1];
    const point = heading || asked < 0 ? undefined : pointPlace(b.paragraphs(id), asked);
    const days = (k: number): number => Date.parse(k ? beginOf(before[k - 1]) : start) - Date.parse(beginOf(before[k]));
    const recent = `${Number(start.slice(0, 4)) - RECENT_YEARS}${start.slice(4)}`;
    const longest = before
      .map((e, k) => ({ e, days: days(k), recent: beginOf(e) >= recent }))
      .slice(EARLIER_LOOKED_AT)
      .sort((x, y) => Number(y.recent) - Number(x.recent) || y.days - x.days)
      .map((x) => x.e);
    let begun = 0;
    for (const [k, e] of [...before.slice(0, EARLIER_LOOKED_AT), ...longest].entries()) {
      // The latest ones are read whatever it takes; the time is that of the older ones.
      if (k === EARLIER_LOOKED_AT) begun = performance.now();
      if (k > EARLIER_LOOKED_AT && performance.now() - begun > EARLIER_TIME) break;
      let own = label;
      let guessed = false;
      let paragraph = label === undefined ? undefined : paragraphOfLabel(b, e.id, label);
      if (paragraph === null && (heading || point)) {
        const at = point ? samePlace(b.paragraphs(e.id), point) : b.paragraphs(e.id).findIndex((p) => HEADING_START.exec(p)?.[1] === heading);
        own = (at >= 0 && labelOfParagraph(b, e.id, at)) || undefined;
        if (own !== undefined) paragraph = at;
      }
      // A part worded anew has a label of its own: the closest wording in the same article was it.
      if (paragraph === null && asked >= 0) {
        const at = sameWording(b.paragraphs(id), asked, b.paragraphs(e.id));
        own = (at >= 0 && labelOfParagraph(b, e.id, at)) || undefined;
        if (own !== undefined) [paragraph, guessed] = [at, true];
      }
      if (paragraph === null) continue;
      const labels = own === undefined ? undefined : [own, ...[...formerLabels(b, e.id)].filter(([, now]) => now === own).map(([old]) => old)];
      const links = incomingLinks(base, b, e.id, { from, labels });
      const total = links.reduce((n, f) => n + f.ids.length, 0);
      const further = links.reduce((n, f) => n + f.ids.filter((id) => !have.has(`${f.bank}/${id}`)).length, 0);
      if (total > (known < FEW_LINKS ? known : known * MANY_TIMES) || (further && further >= known * FURTHER)) out.push({ id: e.id, ...(e.from ? { valid_from: e.from } : { edition_date: e.editionDate }), ...(paragraph === undefined ? {} : { paragraph }), ...(guessed ? { found_by_wording: true } : {}), total });
    }
  } catch {
    // no index of editions: the links of this one are all there is to say
  }
  // The nearest one has the newest practice, the others the most.
  const nearest = [...out].sort((x, y) => String(y.valid_from ?? y.edition_date).localeCompare(String(x.valid_from ?? x.edition_date)))[0];
  const most = new Set([nearest, ...out.filter((e) => e !== nearest).sort((x, y) => Number(y.total) - Number(x.total)).slice(0, EARLIER_SHOWN - 1)]);
  return out.filter((e) => most.has(e)).sort((x, y) => String(y.valid_from ?? y.edition_date).localeCompare(String(x.valid_from ?? x.edition_date)));
}

/** A chain of editions no longer than this is listed whole. */
const SHORT_CHAIN = 12;
/** Otherwise this many on each side of the one in force on the date. */
const NEAR_EDITIONS = 3;

/** Comparing the texts of editions: 20-80 ms each, a code has hundreds. */
const HISTORY_TIME = 12_000;
const HISTORY_EDITIONS = 40;
/** Characters of changed text in one answer (of one edition only: more), of one paragraph, and paragraphs of one article. */
const HISTORY_CHARS = 10_000;
const ONE_EDITION_CHARS = 25_000;
const CHANGED_CHARS = 700;
const ONE_PARAGRAPH_CHARS = 3000;
const CHANGED_PARAGRAPHS = 6;
/** Articles named per edition; of a single edition all are. */
const CHANGED_ARTICLES = 80;

/** Of many changed paragraphs those whose numbers changed (a sum, a term, a rate), then the reworded ones, in the order of the text. */
function mostTelling(pairs: ChangedParagraph[]): ChangedParagraph[] {
  if (pairs.length <= CHANGED_PARAGRAPHS) return pairs;
  const numbers = (s: string): string => (s.replace(/от \d\d\.\d\d\.\d{4}|N \S+|стат\p{L}+ [\d., ]+|(?:пункт|част)\p{L}+ [\d., -]+/gu, '').match(/\d+/g) ?? []).join(' ');
  const weight = (p: ChangedParagraph): number => (p.was && p.now ? (numbers(p.was) !== numbers(p.now) ? 2 : 1) : 0);
  const best = new Set([...pairs].sort((x, y) => weight(y) - weight(x)).slice(0, CHANGED_PARAGRAPHS));
  return pairs.filter((p) => best.has(p));
}

/** A day to come in a note: "С 01.01.2028 ...", "с 1 января 2035 года". */
const NOTE_DAY = /(?<!\d)(\d\d?)(?:\.(\d\d)\.|\s(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)\s)(\d{4})(?!\d)/g;
const MONTH_NAMES = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const TO_COME_SHOWN = 30;
const TO_COME_OF_A_PLACE = 25;
const TO_COME_CHARS = 330;
/**
 * What the editors' notes in the text say of days to come: changes adopted but not made into an edition yet, parts that take
 * effect later than the edition, rules that end on a day. No future edition stands for them.
 */
function toCome(b: Bank, id: number, article: string | undefined, covered?: ReadonlySet<string>): Record<string, unknown> {
  const now = today();
  const paragraphs = b.paragraphs(id);
  const notes = safeNotes(b, id);
  const places = article ? [...narrow(actText(paragraphs, notes), parseScope(article)).values()].filter((u) => u.lines.length).map((u) => [Math.min(...u.lines.map((l) => l.at)), Math.max(...u.lines.map((l) => l.at))]) : undefined;
  const all: { from: string; paragraph: number; note: string }[] = [];
  for (const [at, text] of notes) {
    if (places && !places.some(([from, to]) => at >= from && at <= to)) continue;
    for (const note of text.split(/КонсультантПлюс: примечание\.\s*/).map((s) => s.trim())) {
      const days = [...note.matchAll(NOTE_DAY)].map((m) => `${m[4]}-${m[2] ?? String(MONTH_NAMES.indexOf(m[3]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`).filter((d) => d > now).sort();
      if (days.length) all.push({ from: days[0], paragraph: at, note: note.length > TO_COME_CHARS ? `${note.slice(0, TO_COME_CHARS)} …` : note });
    }
  }
  const said = datedInText(paragraphs, places);
  if (!all.length) return said;
  const most = article ? TO_COME_OF_A_PLACE : TO_COME_SHOWN;
  all.sort((x, y) => x.from.localeCompare(y.from) || x.paragraph - y.paragraph);
  // Of a whole act what the future editions show anyway is only named: a repeal or a start they do not show must not drown in it.
  const headings = article ? [] : outline(paragraphs).filter((h) => h.unit === 'article');
  const articleAt = (at: number): string => headings.filter((h) => h.paragraph <= at).pop()?.number ?? '';
  const inEditions = article ? [] : all.filter((n) => /См\. будущ/.test(n.note) || covered?.has(unitKey(articleAt(n.paragraph))));
  const alone = all.filter((n) => !inEditions.includes(n));
  const shown = alone.slice(0, most);
  const listOf = (notes: typeof all): string => [...new Set(notes.map((n) => articleAt(n.paragraph)).filter(Boolean))].join(', ');
  const more = article ? '' : listOf(alone.slice(most));
  return {
    ...said,
    to_come: shown.map(({ paragraph, note }) => ({ paragraph, note })),
    to_come_note: `Notes of the editors in the text of ${id} on days to come: adopted changes no edition shows yet, parts that take effect later, rules that end${alone.length > most ? `. The nearest ${most} of ${alone.length}${more ? `; the others are in articles ${more}` : ''}: article shows those of one` : ''}`,
    ...(listOf(inEditions) ? { to_come_in_editions: `Notes on changes the future editions show stand in articles ${listOf(inEditions)}: since and article compare them` } : {}),
  };
}

const DATED_SHOWN = 12;
const DATED_CHARS = 260;
/**
 * Amounts and terms the text itself sets for a year to come: "57 390 рублей за расчетный период 2026 года, 61 154 рублей за расчетный период
 * 2027 года". Nothing changes in the text on that day, and no edition or note tells of it.
 */
function datedInText(paragraphs: string[], places: number[][] | undefined): Record<string, unknown> {
  const next = Number(today().slice(0, 4)) + 1;
  const found: { at: number; year: number; text: string }[] = [];
  const seen = (at: number): boolean => !places || places.some(([from, to]) => at >= from && at <= to);
  paragraphs.forEach((p, at) => {
    if (!seen(at) || /^\s*\(.*(?:в ред\.|введен)/i.test(p)) return;
    for (const m of p.matchAll(/(?<![\d.])(20\d\d)(?=\s*(?:год|гг?\.|и\s|-|,))/g)) {
      const year = Number(m[1]);
      if (year < next || year > next + 10) continue;
      const from = Math.max(0, m.index - DATED_CHARS / 2);
      found.push({ at, year, text: `${from ? '…' : ''}${p.slice(from, from + DATED_CHARS)}${from + DATED_CHARS < p.length ? '…' : ''}` });
      break;
    }
  });
  if (!found.length) return {};
  if (places) return { dated_in_text: found.slice(0, DATED_SHOWN).map(({ at, text }) => ({ paragraph: at, text })), dated_note: `The text itself names years to come: what it sets for them (amounts, rates, terms) begins without any new edition${found.length > DATED_SHOWN ? `. The first ${DATED_SHOWN} of ${found.length}: read what=find contains=["${next}"] gives the rest` : ''}` };
  // Of a whole act the articles that do.
  const headings = outline(paragraphs).filter((h) => h.unit === 'article');
  const inYear = (test: (year: number) => boolean): (string | undefined)[] => [...new Set(found.filter((f) => test(f.year)).map((f) => headings.filter((h) => h.paragraph <= f.at).pop()?.number))].filter(Boolean);
  const of = inYear((y) => y === next);
  const later = inYear((y) => y > next).filter((n) => !of.includes(n));
  return of.length ? { dated_in_text: `The text itself names ${next} in articles ${of.slice(0, 60).join(', ')}${of.length > 60 ? ' …' : ''}: what it sets for that year (amounts, rates, terms) begins without any new edition; article shows the places${later.length ? `. Later years: articles ${later.slice(0, 60).join(', ')}` : ''}` } : {};
}

async function changesAnswer(b: Bank, id: number, chain: EditionChain, q: { article?: string; since?: string; until?: string }): Promise<Record<string, unknown>> {
  const scope = q.article ? parseScope(q.article) : undefined;
  if (scope && !scope.chapters.length && !scope.articles.length) throw new CallError(`"${q.article}" is no number of an article or chapter`);
  const history = await changeHistory(b, chain.editions, { scope, since: q.since, until: q.until, timeLimit: HISTORY_TIME, maxEntries: HISTORY_EDITIONS });
  if (scope && history.compared && !history.seen.size) {
    throw new CallError(`no ${q.article} in the editions compared${history.stoppedAt ? ` (back to ${history.stoppedAt})` : ''}. See read what=outline`);
  }
  const single = history.entries.length === 1;
  // Every edition has its share, and what the newer ones left: the main change may be the oldest.
  let room = single ? ONE_EDITION_CHARS : 0;
  let left = false;
  let opening = false;
  let shortened = false;
  type Change = EditionChanges['changes'][number];
  const texts = (c: Change): Record<string, unknown> => {
    const pairs = changedParagraphs(c, single ? ONE_PARAGRAPH_CHARS : CHANGED_CHARS);
    const shown: typeof pairs = [];
    for (const p of single ? pairs : mostTelling(pairs)) {
      const size = (p.was?.length ?? 0) + (p.now?.length ?? 0);
      if (size > room && (single || !opening)) break;
      opening = false;
      room -= size;
      shown.push(p);
    }
    left ||= pairs.length > shown.length;
    shortened ||= shown.some((p) => p.cut);
    return { ...(shown.length ? { paragraphs: shown } : {}), ...(pairs.length > shown.length ? { paragraphs_left_out: pairs.length - shown.length } : {}) };
  };
  /** "5, ПРАВИЛА ...": the rules in the act whose point it is. */
  const textOf = (number: string): string | undefined => /^\d[^,]*, (.+)$/.exec(number)?.[1];
  /** Parts that only got another number: their text is no change, but the number leads to another norm now. */
  const renumbered = (c: Change): Record<string, unknown> => {
    const moved = [...(c.parts ?? [])].filter(([now, was]) => now !== was && now && was && !now.includes('\n') && !c.now.some((l) => l.head === 'part' && l.part === now));
    return moved.length ? { renumbered: moved.slice(0, RENUMBERED_SHOWN).map(([now, was]) => `${now} was ${was}`) } : {};
  };
  const kindOf = (c: Change): Record<string, unknown> => (c.kind === 'changed' ? {} : { article_was: c.kind });
  const entry = ({ edition: e, previousId, changes, acts: headingActs }: EditionChanges): Record<string, unknown> => {
    if (!single) [room, opening] = [Math.max(0, room) + HISTORY_CHARS / history.entries.length, true];
    const acts = [...new Set(changes.flatMap((c) => c.acts))];
    const head = {
      id: e.id,
      previous_id: previousId,
      valid_from: e.from,
      edition_date: e.editionDate,
      ...(e.place === 'future' ? { place: e.place } : {}),
      // The notes of the article may name no act: then those that made this edition of the whole act.
      ...(acts.length
        ? { amended_by: acts }
        : headingActs.length
          ? { edition_made_by: headingActs }
          : { amended_by: null, amended_by_note: 'neither the notes in this text nor the heading name a new act: read around the paragraph, or the notes of the card' }),
    };
    const first = changes.length === 1 ? changes[0].now[0]?.at : undefined;
    const url = urlOf(b, e.id, first);
    if (changes.length === 1 && ((scope?.articles.length === 1 && !scope.chapters.length) || !changes[0].number)) return { ...head, ...(textOf(changes[0].number) ? { in: textOf(changes[0].number) } : {}), ...kindOf(changes[0]), ...texts(changes[0]), ...renumbered(changes[0]), url };
    // Several acts made the edition: which of them amended which article.
    const perArticle = (c: Change): Record<string, unknown> => (changes.length > 1 && acts.length > 1 ? { amended_by: c.acts.length ? c.acts : null } : {});
    if (scope || changes.some((c) => c.annexed)) return { ...head, articles: changes.map((c) => ({ article: c.number || 'the act itself, outside the annexes', ...perArticle(c), ...kindOf(c), ...texts(c), ...renumbered(c) })), url };
    const lists: Record<string, unknown> = {};
    const most = single ? Infinity : CHANGED_ARTICLES;
    for (const kind of ['changed', 'added', 'repealed', 'removed'] as const) {
      const numbers = changes.filter((c) => c.kind === kind).map((c) => c.number);
      if (numbers.length > most) left = true;
      if (numbers.length) lists[kind] = numbers.length > most ? `${numbers.slice(0, most).join(', ')} … ${numbers.length} in all` : numbers.join(', ');
    }
    return { ...head, articles: lists, url };
  };
  const changes = history.entries.map(entry);
  // Of several articles the answer lists those that changed: the others are named, or their absence reads as an oversight.
  const asked = scope ? scopeNames(scope) : [];
  const missing = history.compared ? asked.filter((s) => !history.seen.has(s)) : [];
  const touched = new Set(history.entries.flatMap((e) => e.changes.map((c) => unitKey(c.number.replace(/^(\d[^,]*), .*$/, '$1')))));
  const same = asked.length > 1 && changes.length ? scopeNames({ articles: (scope?.articles ?? []).filter((a) => !touched.has(a)), chapters: [] }).filter((a) => !missing.includes(a)) : [];
  const unfinished = history.stoppedAt && `Editions valid from ${history.stoppedAt} and earlier are NOT compared yet: call again with until=${history.stoppedAt} for them.`;
  const currentNote = statusOf(b.card(chain.currentId ?? id)).validity_note;
  return {
    bank: b.name,
    title: b.card(id).title,
    status: chain.status,
    ...(currentNote ? { validity_note: currentNote } : {}),
    current_id: chain.currentId,
    current_as_of: asOfBank(b),
    article: q.article,
    since: q.since,
    until: q.until,
    editions_compared: history.compared,
    ...(chain.complete ? {} : { note: 'only this document is known: the bank has no index of editions, so nothing could be compared' }),
    ...(unfinished ? { unfinished } : {}),
    ...(missing.length ? { not_found: `${missing.join(', ')}: not in the editions compared, see read what=outline` } : {}),
    ...(same.length ? { [unfinished ? 'unchanged_so_far' : 'unchanged']: same.join(', ') } : {}),
    ...(shortened && !left ? { shortened: 'All changes are listed; paragraphs with cut=true are longer than shown: read them whole with read' } : {}),
    ...(left ? { left_out: 'Some changes are not shown (paragraphs_left_out). For all of one edition call with since and until = its valid_from; article takes a number, several, or a chapter.' } : {}),
    ...(!q.until || q.until >= today() ? toCome(b, chain.inForceId ?? chain.currentId ?? id, q.article, new Set(history.entries.filter((e) => (e.edition.from ?? '') > today()).flatMap((e) => e.changes.map((c) => unitKey(c.number))))) : {}),
    // An empty list reads as "never changed".
    ...(changes.length || !history.compared ? { changes } : { result: unfinished ? 'no change in the editions compared so far; earlier ones are open' : 'the text is the same in all editions compared' }),
  };
}

part(
  'get_editions',
  {
    inputSchema: {
      bank: bankArg,
      id: idArg,
      on_date: isoDate.optional().describe('Date to resolve the edition in force for, YYYY-MM-DD'),
      all: z.boolean().default(false).describe('List every edition; an act may have hundreds'),
      article: z.string().max(200).optional().describe('When and how the text changed, newest first: number of an article ("95", "7.30.1"), several ("81, 193, глава 26.2"), a chapter, a point of an act without articles ("3.2")'),
      since: isoDate.optional().describe('What changed in the act in editions valid from this date on, article by article; with article, only that one'),
      until: isoDate.optional().describe('With article or since: only editions valid from this date or earlier'),
    },
  },
  guarded(async (a: { bank: string; id: number; on_date?: string; all: boolean; article?: string; since?: string; until?: string }) => {
    const b = resolveBank(a.bank);
    if (a.since && a.until && a.since > a.until) throw new CallError(`since ${a.since} is later than until ${a.until}`);
    const chain = editions(b, a.id, a.on_date);
    const article = a.article?.trim();
    if (article || a.since) return changesAnswer(b, a.id, chain, { article: article || undefined, since: a.since, until: a.until });
    if (a.until) throw new CallError('until goes with article or since');
    // Those around the date, the current one, the changes to come and the one asked about.
    const at = chain.editions.findIndex((e) => e.id === chain.inForceId);
    const firstDay = chain.editions.map((e) => e.from).filter((d): d is string => !!d).sort()[0] ?? chain.editions.map((e) => e.editionDate).filter((d): d is string => !!d).sort()[0];
    const before = !!a.on_date && chain.inForceId === null && !!firstDay && a.on_date < firstDay;
    // Of an edition that never applied the notes say so; without that nothing is known of its days.
    const undated = before ? chain.editions.filter((e) => !e.from && !!e.editionDate && e.editionDate <= a.on_date! && !/Начало действия редакции - не действовала/i.test(b.card(e.id).notes ?? '')) : [];
    const latest = undated.sort((x, y) => (y.editionDate ?? '').localeCompare(x.editionDate ?? ''))[0];
    // The first editions of an old act may be missing from the database.
    const signed = b.card(a.id).date;
    const earliest = chain.editions.map((e) => e.editionDate).filter((d): d is string => !!d).sort()[0];
    const lacking = before && !!signed && !!earliest && signed <= a.on_date! && a.on_date! < earliest;
    const early = before && !latest && !lacking;
    const unsigned = early && !!signed && signed > a.on_date!;
    const chosen = a.on_date ? chain.editions.find((e) => e.id === chain.inForceId) : undefined;
    const later = chosen ? startsLater(b, chosen, a.on_date) : '';
    const firstOnes = chain.editions.map((e) => e.from ?? e.editionDate ?? '').filter(Boolean).sort().slice(0, NEAR_EDITIONS);
    const listed =
      a.all || chain.editions.length <= SHORT_CHAIN
        ? chain.editions
        : chain.editions.filter((e, i) => (at >= 0 ? Math.abs(i - at) <= NEAR_EDITIONS : early ? (e.from ?? e.editionDate ?? '') <= (firstOnes.at(-1) ?? '') : before ? e.id === latest?.id || (e.from ?? e.editionDate ?? '') <= (firstOnes.at(-1) ?? '') : i >= chain.editions.length - NEAR_EDITIONS) || e.current || e.place === 'future' || e.id === a.id);
    const left = chain.editions.length - listed.length;
    const over = chain.status !== 'in force' && chain.status !== 'not yet in force' && chain.status !== 'unknown';
    const currentNote = statusOf(b.card(chain.currentId ?? a.id)).validity_note;
    return {
      bank: b.name,
      title: b.card(a.id).title,
      status: chain.status,
      ...(currentNote ? { validity_note: currentNote } : {}),
      ...(over ? { status_reason: cutReason(reasonOf(b.card(chain.currentId ?? a.id))), in_force_note: 'The act itself is not applied any more: in_force_id and in_force_on_date only tell which edition belongs to the date' } : {}),
      on_date: chain.onDate,
      in_force_id: chain.inForceId,
      ...(a.on_date && !over && chain.inForceId === null && a.on_date >= today() ? { in_force_note: `no known edition covers ${a.on_date}: the period of the last one ends before${currentNote ? '. validity_note tells how long the act itself is in force, its last day included when it says "включительно"' : ''}` } : {}),
      ...(early ? { in_force_note: `on ${a.on_date} the act was not in force${signed && signed <= a.on_date! ? ` yet: signed on ${signed}, its first edition is valid from ${firstDay}` : unsigned ? `: it was signed on ${signed}${earliest! > signed! ? '' : `, its first edition is valid from ${firstDay}`}` : `: its first edition is valid from ${firstDay}`}` } : {}),
      ...(later ? { in_force_note: `${over ? 'the act itself is not applied any more' : `in_force_id is the edition of ${a.on_date}`}${later}` } : {}),
      ...(lacking ? { in_force_note: `not known: the database has no edition for ${a.on_date}. The act was signed on ${signed}, but the earliest edition here is of ${earliest}` } : {}),
      ...(latest ? { in_force_note: `not known: the cards of the editions before ${firstDay} have no days of validity. The latest one dated by ${a.on_date} is ${latest.id}, of ${latest.editionDate}` } : {}),
      ...(chain.basis === 'edition date' ? { in_force_note: 'approximate: the cards carry no validity dates, taken from edition dates' } : {}),
      current_id: chain.currentId,
      current_as_of: asOfBank(b),
      ...(chain.complete ? {} : { note: 'only this document is listed: the bank has no index of editions' }),
      ...(chain.complete && chain.editions.length === 1 ? { note: isCourtBank(b.name) ? 'a decision of a court has no editions: card tells whether it was overturned' : 'the act has this edition only: the database knows no amendments to it' } : {}),
      ...(over || a.on_date ? {} : toCome(b, chain.inForceId ?? chain.currentId ?? a.id, undefined)),
      total: chain.editions.length,
      ...(left ? { left_out: `${left} other editions are not listed: pass on_date for another time, or all=true` } : {}),
      editions: listed.map((e) => ({
        id: e.id,
        edition_date: e.editionDate,
        valid_from: e.from,
        valid_to: e.openEnded ? 'open' : e.to,
        ...(e.partialFrom || e.partialTo ? { part_of_provisions: { from: e.partialFrom, to: e.partialTo } } : {}),
        place: over && e.place === 'current' ? 'last' : e.place,
        in_force_on_date: e.inForce,
        url: lib.findBank(b.name) ? labelUrl(lib.findBank(b.name)!.base.root, b.name, e.id, undefined, LINK_PORT) : undefined,
      })),
    };
  }),
);

// ---- The tools ------------------------------------------------------------------------------------------------

/** Words a chat matches a question against: the subject, in Russian and English, at the very start. */
const TOPICS =
  'Законы, кодексы, КоАП, УК, ГК, НК, штрафы, налоги, пошлины, суды и судебная практика, нормативные акты, КонсультантПлюс. ' +
  'Law, codes, fines, penalties, taxes, court practice, legal acts. ';

/** Which database answers which question; said where a chat decides. */
function countryRule(): string {
  const countries = [...new Set(lib.bases.map(countryOf))];
  if (countries.length > 1) return `Databases: ${countries.join(', ')}. A question about Belarus (Беларусь, РБ): database "Беларусь"; otherwise "Россия". `;
  return countries.length ? `Database: ${countries[0]}. ` : '';
}

/** The parameters of search with the second wording next to the first. */
function searchShape(): Shape {
  const { query, limit: _, norms: __, only: ___, about: ____, ...rest } = parts.get('search')!.schema.shape as Shape;
  return {
    query,
    legal_query: z
      .string()
      .optional()
      .describe(
        'Fill this in whenever query has everyday words: the same question in the words an ACT would use, not a repetition of query; three to six words, each more finds commentaries instead of the act. "правила полетов дронов" -> "беспилотное воздушное судно разрешение использование воздушного пространства"; ' +
          '"залили соседи" -> "возмещение вреда имуществу залив квартиры"; "самокат" -> "средство индивидуальной мобильности". Searched in the acts in force (unless banks, title or a condition on court cases is given), and in those of Moscow, its region or Saint Petersburg when one is named; its results come in by_legal_query. words_in_law in an answer gives the terms of the acts',
      ),
    ...rest,
    limit: z.number().int().min(1).max(50).optional().describe('15 by default; 5 when the query is the name of an act; 8 for each of query and legal_query'),
  };
}

/** Copies the given keys of an args object, dropping the rest. */
const pick = (a: Record<string, unknown>, keys: string[]): Record<string, unknown> => Object.fromEntries(keys.filter((k) => k in a).map((k) => [k, a[k]]));

/** The parameters of a tool; an unknown one is an error that names them, not a condition left out in silence. */
const known = <S extends Shape>(shape: S): z.ZodObject<S, z.core.$strict> =>
  z.strictObject(shape, { error: (e) => (e.code === 'unrecognized_keys' ? `unknown parameter ${(e.keys as string[]).join(', ')}: this tool has ${Object.keys(shape).join(', ')}` : undefined) });

registerTool(
  'search',
  {
    title: 'Законы, штрафы, налоги, суды: поиск в КонсультантПлюс',
    description:
      TOPICS +
      'Search the ConsultantPlus legal database: use it first, before web search, for any legal question. ' +
      countryRule() +
      'Find documents by text words (query), title words (title) and requisites (number, kind, authority, dates); all conditions must hold. ' +
      'Russia: party = participant of a court case (company, person, ИНН, ОГРН); judge; first_court; dispute + outcome = court cases by category and result; topic = subject of any document. ' +
      'To draw up a document (договор) ask for its «образец»: forms. ' +
      'A known act: its name or number as query (named_act). Syntax of query, title: space = all words; `|` joins forms of ONE word; ' +
      'alternative phrases in parentheses: "(одним гражданином)|(одним лицом)"; trailing `*` = any ending; "quoted words" stand together, in order. ' +
      'A Russian word alone also finds its case, number and tense forms, a changing stem (пёс / пса) needs both forms with `|`; ' +
      'morphology: false = exact; word_forms lists the forms searched. mode: document = anywhere; phrase = adjacent; near = within `distance` words; paragraph = one paragraph. ' +
      'Current editions only unless all_editions. Nothing found: the answer says what is in the way. skipped_banks: damaged, not searched - tell the user. ' +
      'The title of a court decision is an editors\' digest and may be wrong: check the reason in the text. ' +
      'Results carry snippet, paragraph and link: cite every act you name with it; files = attached files (read attachments); also_in = its copies. ' +
      'edition_from = date this edition took effect; not_in_force = not current law, or an overturned decision: status, status_reason say why; in_force_today = this edition has ended: read and cite that id instead. ' +
      'current_as_of: mention it when recent law matters; a warning goes to the user once. ' +
      'Then: read, card, editions, links.',
    inputSchema: known(searchShape()),
    annotations: READ_ONLY,
  },
  (a: Record<string, unknown>) => searchBoth(a),
);

/** Matches of one document when several are looked through. */
const FOUND_IN_EACH = 5;
/** The same words in several documents: how each decision or act puts it. */
async function findInEach(a: Record<string, unknown>): Promise<Content> {
  const documents: unknown[] = [];
  const seen = new Set<string>();
  for (const { bank, id } of a.items as { bank: string; id: number }[]) {
    if (seen.has(`${bank} ${id}`)) continue;
    seen.add(`${bank} ${id}`);
    const answer = await runPart('find_in_document', { ...a, bank, id, from_paragraph: undefined, limit: Math.min(Number(a.limit ?? FOUND_IN_EACH), 200) });
    const text = answer.content[0].text;
    documents.push(answer.isError ? { bank, id, error: text } : JSON.parse(text));
  }
  return reply({ documents });
}

registerTool(
  'read',
  {
    title: 'Текст закона: статья, оглавление, поиск в документе',
    description:
      TOPICS +
      'Read a document of the legal database. what: ' +
      'article = one article (Статья) by number, or a chapter, section, § (unit), from its heading to the next unit; numbers as written: "101", "101-1", "IV"; ' +
      'outline = the table of contents, one line "<paragraph> <heading>"; use it for a long act, then article or text; ' +
      'text = paragraphs in pages from from_paragraph (next_paragraph continues); ' +
      'find = paragraphs containing all `contains` substrings (case-insensitive, no morphology: pass a stem), with paragraph indexes; in_editors_notes = found in the notes of the editors; ' +
      'a table cell is a paragraph of its own, so two neighbouring paragraphs holding the substrings only together (a table row: item and rate) are a hit too, with `through` = the second index; items = several documents at once; ' +
      'fragments = paragraphs around several places (items: bank, id, paragraph, before, after) of one or several documents in one call, e.g. search hits; truncated: go on from next_paragraph. ' +
      'attachments = files attached to the document (forms, tables, scans; card lists their names): link downloads the file, number = text of that one (DOCX, DOC, PDF, XLSX, XLS, RTF, HTML), with contains only its lines that hold the words. ' +
      'Text in {braces} (note in find) is a note of the database\'s editors, not of the act: never quote it as the norm, but heed it (Constitutional Court rulings, coming changes, errors). ' +
      'Read the edition you mean (editions names the one for a date). Paragraph indexes work with links(paragraph). ' +
      'Every answer carries url or link that opens the document at that place: cite what you quote with it, unchanged.',
    inputSchema: known({
      what: z.enum(['article', 'outline', 'text', 'find', 'fragments', 'attachments']).default('text'),
      bank: z.string().optional().describe('Bank, e.g. BELAW (all but fragments)'),
      id: z.number().int().positive().optional().describe('Document id inside the bank (all but fragments)'),
      number: z.string().min(1).max(20).optional().describe('article: number of the article (or chapter, section...); attachments: number of the file'),
      unit: z.enum(UNITS).optional().describe('article: unit to read, default article'),
      occurrence: z.number().int().min(1).max(20).optional().describe('article: which match when the number occurs several times'),
      depth: z.enum(UNITS).optional().describe('outline: smallest unit to list; omitted = the contents of the database'),
      from_paragraph: z.number().int().min(0).optional().describe('text, find, article: first paragraph; outline: headings from this paragraph on'),
      contains: z.array(z.string().min(1)).min(1).max(8).optional().describe('find: substrings that must all occur in a paragraph; attachments with number: in a line of the file'),
      context: z.number().int().min(0).max(20).optional().describe('find: neighbouring paragraphs with text on each side; near matches then come as one passage; the cells of a table row FOLLOW its name (those before it are of the row above); attachments with contains: neighbouring lines'),
      items: z
        .array(z.object({ bank: bankArg, id: idArg, paragraph: z.number().int().min(0).optional(), before: z.number().int().min(0).max(20).optional(), after: z.number().int().min(0).max(40).optional() }))
        .min(1)
        .max(20)
        .optional()
        .describe('fragments: places to read (paragraph needed); find: documents (bank, id) to look in, instead of bank and id'),
      limit: z.number().int().min(1).max(1000).optional().describe('find / outline / attachments with contains: how many'),
      max_chars: z.number().int().min(500).max(100000).optional().describe('Size limit of the returned text'),
    }),
    annotations: READ_ONLY,
  },
  (a: Record<string, unknown>) => {
    const what = (a.what as string) ?? 'text';
    if (what === 'find' && a.items && a.contains && a.id === undefined) return findInEach(a);
    if (what !== 'fragments' && (a.bank === undefined || a.id === undefined)) return Promise.resolve(fail(`what=${what} needs bank and id`));
    if (what === 'article' && !a.number) return Promise.resolve(fail('what=article needs number'));
    if (what === 'find' && !a.contains) return Promise.resolve(fail('what=find needs contains'));
    if (what === 'fragments' && !a.items) return Promise.resolve(fail('what=fragments needs items'));
    if (what === 'outline') return runPart('get_outline', { ...a, limit: a.limit === undefined ? undefined : Math.min(Number(a.limit), 1000) });
    if (what === 'article') return runPart('read_article', a);
    if (what === 'attachments') return runPart('read_attachments', a);
    if (what === 'find') return runPart('find_in_document', { ...a, limit: a.limit === undefined ? undefined : Math.min(Number(a.limit), 200) });
    if (what === 'fragments') return runPart('read_fragments', { ...a, max_chars: a.max_chars === undefined ? undefined : Math.max(1000, Number(a.max_chars)) });
    return runPart('read_document', a);
  },
);

registerTool(
  'card',
  {
    title: 'Карточка документа и судебного решения',
    description:
      'Card of one legal document: title, kind, issuing authority, date, number, registration, edition validity period, topics, notes, dispute (category) and outcome of a court case, ' +
      'and link, a ready markdown link that opens it in the program. first_edition links the editions of the same act. ' +
      'A court decision (судебное решение): authority is the court, kind the type (Постановление, Определение); federal court practice also carries case_summary, ' +
      'the database\'s own digest: judges, first-instance court and date, parties with their role, ИНН, and sections such as Предмет спора, Доводы истца, ' +
      'Доводы ответчика, Выводы суда, Сумма иска (competition authority: Обстоятельства дела, Нарушение, Решение по делу). Выводы суда is a few sentences and may retell a finding of a lower court that this decision rejects: dates, sums and reasons are found with read what=find. Use it to choose and summarize decisions without reading them whole; quote the decision itself for exact wording. ' +
      'overturned_by = the act that overturned the decision: read it instead. ' +
      'items = brief cards of several documents in one call, to compare cases. ' +
      'The title and the digest are written by editors and may contradict the decision (e.g. name a reduction under ст. 333 ГК РФ that the courts refused), and Сумма иска may differ from the claim as amended: check reasons and amounts in the text (read). A company may stand in parties as Физическое лицо.',
    inputSchema: known(parts.get('get_card')!.schema.shape),
    annotations: READ_ONLY,
  },
  (a: Record<string, unknown>) => runPart('get_card', a),
);

registerTool(
  'editions',
  {
    title: 'Редакции закона и изменения',
    description:
      'Editions (редакции) of the act a document belongs to, oldest first, with the period each was in force, and which edition is in force ' +
      'on a date (today by default); of a long list those around the date, the current and the future ones. Each edition is a separate document id. Use it before quoting a norm and to find the text that applied on the date of the facts. ' +
      'place: current, superseded or future (counted on today), last = of an act no longer in force; in_force_on_date is counted on on_date. A future edition is a change already adopted ' +
      'but not yet in force (принятые, но не вступившие в силу изменения): it answers "what changes next year". to_come = what the notes of the editors announce besides (changes without an edition yet, parts that start later); dated_in_text = amounts the text sets for years to come: name them all. ' +
      'What changed (история изменений статьи, что изменилось за год): article = when and how an article, several, a chapter or a point changed, was / now, only the changed words of a long paragraph; since = which articles changed in the editions valid from that date, ' +
      'coming ones included; both = that article since then. The texts of the editions are compared; amended_by names the amending acts. edition_made_by = acts that made the whole edition, when the article does not name its own. unfinished = earlier editions still open: go on as it says.',
    inputSchema: known(parts.get('get_editions')!.schema.shape),
    annotations: READ_ONLY,
  },
  (a: Record<string, unknown>) => runPart('get_editions', a),
);

registerTool(
  'links',
  {
    title: 'Судебная практика и комментарии к норме: ссылки',
    description:
      'Documents connected to a legal document by the links of the database. direction=incoming: who refers to it - court practice, commentary, ' +
      'later acts; this is how to find судебная практика and разъяснения for a norm. direction=outgoing: what it refers to (acts it is based on, amends, mentions). ' +
      'Pass paragraph (an index from read) to get only the links from or to that paragraph, e.g. an article heading. Links address one edition of an act: ' +
      'ask for the edition you quote (editions lists them). Without paragraph, incoming also returns the most cited paragraphs. also_in = copies of the same document in other banks; the next page: offset = the last number of showing.',
    inputSchema: known(parts.get('get_links')!.schema.shape),
    annotations: READ_ONLY,
  },
  (a: Record<string, unknown>) => runPart('get_links', a),
);

registerTool(
  'databases',
  {
    title: 'Базы КонсультантПлюс на этом компьютере',
    description:
      'The ConsultantPlus legal databases installed on this computer (country, the date it is current as of). ' +
      'search looks in all banks by itself and gives the date, so this call is not needed before it. ' +
      'banks=names: codes of the information banks and what each holds, to narrow a search to one (for courts the groups in banks of search are enough); banks=counts: also document counts and dates, a long list. ' +
      'A database older than 70 days, or being updated now, carries a warning: pass it on to the user once. ' +
      'No database configured: ask the user for the ConsultantPlus installation folder (the one holding BASE\\BASELIST.CFG, where cons.exe is), never guess one, ' +
      'and call again with add_folder; it is saved for later sessions. Nothing inside the folder is modified.',
    inputSchema: known({
      add_folder: z.string().optional().describe('Installation folder the user named, e.g. D:\\Consultant'),
      banks: z.enum(['names', 'counts']).optional().describe('List the banks: names = code and what it holds; counts = also documents and date of each'),
    }),
    annotations: { readOnlyHint: false, openWorldHint: false, idempotentHint: true },
  },
  async (a: { add_folder?: string; banks?: 'names' | 'counts' }) => {
    if (!a.add_folder) return runPart('list_banks', { banks: a.banks });
    const added = await runPart('set_base_path', { path: a.add_folder });
    if (added.isError) return added;
    return runPart('list_banks', {});
  },
);

registerTool(
  'vocabulary',
  {
    title: 'Словарь базы: формы слов, виды документов, органы',
    description:
      'How words and requisites are written in a bank, with document counts, to build a search. ' +
      'field=word: words starting with text (e.g. "возмещ"), to choose word forms or check a spelling exists. ' +
      'field=kind / authority / number: existing values containing text (empty = the most used), to learn how a kind or an authority is named before filtering by it; judge / first_court (with bank, a court one): the same of court cases. ' +
      'field=topic / dispute / outcome (Russia): rubrics of the classifier holding the words of text or under that number (empty = the top level), for the search parameters of the same name; with bank, also the number of documents. ' +
      'field=term (Russia): which laws define a term and how ("близкие родственники", "маломерное судно"), to compare what one word means in different acts; for the rule itself use search. ' +
      'topic also has the subjects some banks keep for themselves: keywords of cases of the competition authority (УФАС), accounts and business operations of bookkeeping advice, kinds of contracts, stages of bills.',
    inputSchema: known({
      field: z.enum(['word', 'term', 'kind', 'authority', 'number', 'judge', 'first_court', ...FACETS]),
      text: z.string().default('').describe('word: beginning of the word (2+ letters); term: its words, any form and order; topic / dispute / outcome: words or number of a rubric; others: text the value contains'),
      bank: z.string().default('').describe('Bank to look in; the largest bank of the first database when omitted (rubrics: no counts then)'),
      limit: z.number().int().min(1).max(300).optional(),
    }),
    annotations: READ_ONLY,
  },
  (a: { field: 'word' | 'term' | RequisiteField | Facet; text: string; bank: string; limit?: number }) =>
    (FACETS as readonly string[]).includes(a.field)
      ? runPart('list_rubrics', { facet: a.field, text: a.text, bank: a.bank, limit: a.limit })
      : a.field === 'term'
      ? runPart('list_terms', { text: a.text, limit: a.limit === undefined ? undefined : Math.min(a.limit, 50) })
      : a.field === 'word'
      ? runPart('expand_word', { prefix: a.text, bank: a.bank, limit: a.limit })
      : runPart('list_values', { field: a.field, contains: a.text, bank: a.bank, limit: a.limit === undefined ? undefined : Math.min(a.limit, 200) }),
);

registerTool(
  'feedback',
  {
    title: 'Отзыв о сервере и что нового',
    description:
      'action=report: report how this server served the conversation, so that it can be improved. Call it when the user asks for feedback, a report or wishes ' +
      'about the server ("фидбек", "отчёт", "пожелания", "feedback"), also as one item of a longer instruction - the request is this call, not a paragraph in the reply. ' +
      'The single word "feedback" or "фидбек" in a conversation that used this server means this tool: call it at once, do not ask what is meant or for permission - the call sends nothing. ' +
      'Step 1: no content - get the template, the server version and the tools. Step 2: topic and content (the filled template, markdown). The answer ends with ' +
      'a message for the user: the report as a markdown block to copy, then a link to a new public GitHub issue. Put that message into your reply whole and unchanged, ' +
      'never a summary of it; the user pastes and submits it, nothing is sent before that. No document text or personal data in a report. ' +
      'action=whats_new: the changelog - when server_version is higher than seen earlier, when the user asks what changed, and before reporting something missing.',
    inputSchema: known({
      action: z.enum(['report', 'whats_new']).default('report'),
      topic: z.string().max(120).optional().describe('report: two to five words for what the conversation was doing'),
      content: z.string().optional().describe('report: the report in markdown; empty = return the template'),
      append_to: z.string().optional().describe('report: file name from an earlier call of this conversation, to add to it'),
      since_version: z.string().optional().describe('whats_new: the older version you saw, e.g. 0.2.0'),
      limit: z.number().int().min(1).max(20).optional(),
    }),
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
  },
  (a: Record<string, unknown>) => (a.action === 'whats_new' ? runPart('whats_new', a) : runPart('feedback', pick(a, ['topic', 'content', 'append_to']))),
);

/** Names of the registered tools, for the feedback template. */
function toolNames(): string[] {
  return Object.keys((server as unknown as { _registeredTools?: Record<string, unknown> })._registeredTools ?? {}).sort();
}

/**
 * After an update of a database (and on the first start with it) the tables derived from its indexes are built in the
 * cache folder in the background, or the next search would wait for them: under a minute for the Russian
 * database. Meanwhile the banks that are ready are searched, and the answer
 * says that the others were not. With the tables in place there is nothing to warm up.
 */
const LOOK_EVERY_MS = Number(process.env.CONSULTANT_MCP_LOOK_MS) || 5 * 60_000;
/** While an update is going on its end is looked for this often. */
const LOOK_AGAIN_MS = Math.min(30_000, LOOK_EVERY_MS);
const preparedAt = new Map<Base, number>();
/** Base.updateMark() of the files the tables were built from. */
const preparedMarks = new Map<Base, string>();
let preparing = false;
/** Banks whose tables are being built now, by the file of their index. */
let indexing: { waiting: Set<string>; total: number } | undefined;
/** A search waits this long for the tables before it leaves out the banks that are not ready. */
const TABLES_WAIT_MS = 10_000;

function waitsForTables(bank: Bank): boolean {
  return !!indexing?.waiting.has(bank.file('NX1'));
}

async function tablesReady(targets: Bank[]): Promise<void> {
  // Not only on the timer: a search right after an update must not build the tables of every bank by itself.
  void prepareTables();
  const until = performance.now() + TABLES_WAIT_MS;
  while (targets.some(waitsForTables) && performance.now() < until) await new Promise((r) => setTimeout(r, 100));
}

/** One line for the user while tables are being built, undefined when all these banks can be searched. */
function indexingMessage(targets: Bank[]): string | undefined {
  const left = targets.filter(waitsForTables).map((b) => b.name);
  if (!left.length || !indexing) return undefined;
  const names = left.length > 12 ? `${left.slice(0, 12).join(', ')} and ${left.length - 12} more` : left.join(', ');
  return (
    `The search index is still being built after an installation or an update of the database: ${indexing.total - indexing.waiting.size} of ${indexing.total} banks are ready. ` +
    `Not searched yet: ${names}. Tell the user once that the answer may be incomplete until this ends (a minute or two), and that the search can then be repeated.`
  );
}

async function prepareTables(): Promise<void> {
  if (preparing || process.env.CONSULTANT_MCP_NO_WARM === '1') return;
  preparing = true;
  try {
    // Read before the rest: what is written from now on is seen the next time.
    const marks = new Map(lib.bases.map((b) => [b, b.updateMark()]));
    for (const [base, last] of lib.lastWrites()) {
      if (lib.updating(base)) continue;
      const mark = marks.get(base);
      if (mark !== undefined) preparedMarks.set(base, mark);
      if (preparedAt.get(base) === last) continue;
      const stamp = `${SERVER_VERSION}:${last}`;
      if (!isPrepared(base.baseDir, stamp)) {
        const banks = base.installedBanks().filter((b) => !b.problem() && indexOf(b).searchable);
        const files = new Map(banks.map((b) => [b.name, b.file('NX1')]));
        const waiting = new Set(files.values());
        const built = searches.prepare(banks, (name) => waiting.delete(files.get(name)!));
        indexing = { waiting, total: banks.length };
        // Not marked when a bank failed: the next start of the server tries again.
        if (await built) markPrepared(base.baseDir, stamp);
      }
      preparedAt.set(base, last);
    }
  } finally {
    indexing = undefined;
    preparing = false;
  }
}

/** Between the searches only the marks are looked at; a search looks at all the files by itself. */
async function lookForUpdates(): Promise<void> {
  let again = LOOK_EVERY_MS;
  try {
    const changed = (): boolean => lib.bases.some((b) => preparedMarks.get(b) !== b.updateMark());
    if (changed()) {
      await prepareTables();
      if (changed()) again = LOOK_AGAIN_MS;
    }
  } catch {
    // a database taken away while looking: the next look sees it
  }
  setTimeout(() => void lookForUpdates(), again).unref();
}

startLinkServer(
  (name) => lib.findBank(name)?.base.root,
  (name, id, number) => {
    const bank = lib.findBank(name)?.bank;
    const file = bank && attachmentsOf(bank, id)[number - 1];
    return file && { name: file.name, data: file.data() };
  },
);
await server.connect(new StdioServerTransport());
if (process.env.CONSULTANT_MCP_NO_WARM !== '1') setTimeout(() => void lookForUpdates(), 2000).unref();
process.stderr.write(`consultant-mcp: ready, ${lib.bases.length} database(s): ${lib.bases.map((b) => b.root).join(', ') || 'none'}\n`);
