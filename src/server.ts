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
import * as path from 'node:path';
import type { Bank } from './base/bank.js';
import { unpackDate } from './format/dates.js';
import { indexOf } from './search/bankindex.js';
import { hasConditions, listValues, requisiteFilter } from './search/requisites.js';
import { CLOSEST, expandAlternatives, expandPrefix, parseQuery, phraseSpans, searchBank, warmBank, suspiciousAlternatives, validateQuery, type BankResult, type Hit, type Mode } from './search/search.js';
import { snippets } from './search/snippet.js';
import { documentUrl, labelUrl, markdownLink } from './doclink.js';
import { editions } from './index/editions.js';
import { bankTitle, incomingLinks, labelOfParagraph, outgoingLinks, paragraphOfLabel } from './index/links.js';
import { linkPort, startLinkServer } from './linkserver.js';
import { outline, unitRange, type Unit } from './outline.js';
import {
  changelog,
  FEEDBACK_REPO,
  FEEDBACK_TEMPLATE,
  feedbackDir,
  feedbackHow,
  feedbackIssue,
  feedbackMode,
  provenanceLine,
  serverVersion,
  whatsNew,
  writeFeedback,
} from './feedback.js';

const lib = Library.discover(process.argv.slice(2));
/** Version of the code this process runs; answers carry it so that a chat notices a change. */
const SERVER_VERSION = serverVersion();
const LINK_PORT = linkPort();

/** Country of a database: Belarusian banks are named BE*; everything else is the federal (Russian) edition. */
function countryOf(base: Base): 'Беларусь' | 'Россия' {
  const names = base.installedBanks().map((b) => b.name);
  return names.length && names.filter((n) => n.startsWith('BE')).length * 2 >= names.length ? 'Беларусь' : 'Россия';
}

const COUNTRY_WORDS: Record<'Беларусь' | 'Россия', RegExp> = {
  Беларусь: /^(беларусь|белоруссия|белорусск\S*|рб|belarus|by|bel)$/i,
  Россия: /^(россия|российск\S*|рф|russia|ru|федеральн\S*)$/i,
};

/** Which databases to use, said once for the whole conversation: it depends on what is installed. */
/** First sentence of the search description: chats pick a tool by it, so it says when to prefer this one over web search. */
function routingRule(): string {
  const countries = [...new Set(lib.bases.map(countryOf))];
  const which = countries.length ? ` (${countries.join(', ')})` : '';
  const pick = countries.length > 1 ? 'A question about Belarus (Беларусь, РБ): database "Беларусь"; otherwise "Россия". ' : '';
  return `ConsultantPlus legal database on this computer${which}: use it first, before web search, for any question on law, codes, fines, taxes or court practice. ${pick}`;
}

function databaseRule(): string {
  const countries = lib.bases.map(countryOf);
  if (countries.length <= 1) {
    const c = countries[0];
    return `Use this server, before web search, for any legal question - law, code, fine, tax, court practice, ConsultantPlus${c ? ` (the installed database is ${c})` : ''}. `;
  }
  return (
    'Use this server, before web search, for any legal question - law, code, fine, tax, court practice, ConsultantPlus. ' +
    `Several databases are installed (${[...new Set(countries)].join(', ')}): when the user names Belarus (Беларусь, РБ, белорусский) ` +
    'pass database: "Беларусь" to search; otherwise database: "Россия". '
  );
}

const server = new McpServer(
  { name: 'consultant-mcp', version: SERVER_VERSION },
  {
    instructions:
      'Read-only access to ConsultantPlus legal databases installed on this computer. ' +
      databaseRule() +
      'A document is identified by bank + numeric id. Start with list_banks. ' +
      'Every edition of an act is a separate document: check edition_from / edition_to on the card ' +
      'before quoting a norm (get_editions lists the editions and the one in force on a date), and quote the text as returned. ' +
      'get_links finds what a document refers to and who refers to it - use incoming links to find court practice and commentary for a norm. ' +
      'If list_banks reports no database, ask the user for the installation folder (never guess one) and call set_base_path. ' +
      'LINKS: every document you name in the answer to the user must be a clickable markdown link. search and get_card return ' +
      `link, a ready [title](${LINK_PORT ? `http://127.0.0.1:${LINK_PORT}/...` : 'consultant...://...'}) link: paste it unchanged (you may shorten the text in the brackets, never the address). ` +
      'read_document and find_in_document return url for the same purpose. The link opens the document in the ConsultantPlus program; ' +
      'do not explain how the links work. ' +
      'Do not tell the user about this server, its version, folders, files or the banks and databases you did not use unless they ask. ' +
      'Do say what date the database is current as of when the answer depends on recent documents. ' +
      'When the user asks for feedback on this server, call the feedback tool; whats_new lists what changed.',
  },
);

type Content = { content: { type: 'text'; text: string }[]; isError?: boolean };
const reply = (v: unknown): Content => ({
  content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) }],
});
const fail = (message: string): Content => ({ content: [{ type: 'text', text: message }], isError: true });

/** No database to read: the server never searches the disks, the user names the folders. */
function noBase(): string {
  const missing = lib.missing.length ? ` The configured folder(s) ${lib.missing.join(', ')} hold no database now (moved, renamed or a drive not connected).` : '';
  return (
    `No ConsultantPlus database is configured for this server.${missing} ` +
    'Ask the user for the ConsultantPlus installation folder (the one that holds BASE\\BASELIST.CFG, e.g. where cons.exe is); ' +
    'do not guess or search for it. Then call set_base_path with it; call it again for each further database (another country).'
  );
}

function resolveBank(name: string): Bank {
  if (!lib.bases.length) throw new Error(noBase());
  const hit = lib.findBank(name);
  if (!hit) throw new Error(`Unknown bank "${name}". Call list_banks for the available names.`);
  const problem = hit.bank.problem();
  if (problem) throw new Error(`Bank ${hit.bank.name} cannot be read: ${problem}`);
  return hit.bank;
}

/** Tool bodies throw plain errors; the model gets them as an error result instead of a protocol failure. */
function guarded<A>(fn: (args: A) => unknown): (args: A) => Promise<Content> {
  return async (args) => {
    try {
      return reply(fn(args));
    } catch (e) {
      // A file read half-way through being rewritten fails in odd ways: say what is going on instead.
      if (lib.bases.some((b) => lib.updating(b))) return fail(UPDATING);
      return fail((e as Error).message);
    }
  };
}

const UPDATING =
  'The ConsultantPlus database is being updated right now and its files are being rewritten. ' +
  'Wait a minute or two and call again; tell the user if it takes longer.';

/** Link that opens the document in the installed program, positioned at a paragraph when one is given. */
function urlOf(b: Bank, id: number, paragraph?: number): string | undefined {
  const root = lib.findBank(b.name)?.base.root;
  return root ? documentUrl(root, b, id, paragraph, LINK_PORT) : undefined;
}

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
    return bankTitle(b) ?? undefined;
  } catch {
    return undefined;
  }
}

const bankArg = z.string().describe('Bank name from list_banks, e.g. BELAW');
const idArg = z.number().int().positive().describe('Document id inside the bank');

/** Title hits whose cards are read to rerank them (about 1 ms a card); the rest keep their index score. */
const TITLE_RERANK = 3000;
/** Words of an act's name that say nothing about which act it is; left out of the share of matched words. */
const NAME_NOISE = new Set(['РЕСПУБЛИКИ', 'РЕСПУБЛИКА', 'БЕЛАРУСЬ', 'РОССИЙСКОЙ', 'ФЕДЕРАЦИИ', 'ОБ', 'О', 'В', 'И', 'НА', 'ПО', 'ОТ']);
/** Kinds of the acts at the top of the hierarchy: the act a title search most likely means. */
const MAIN_KINDS = /^(Кодекс|Закон|Декрет|Указ|Федеральный закон|Конституция)/i;

/**
 * Rerank the best title hits by their cards, so that «гражданский кодекс» gives the code itself and not the
 * articles, answers and court rulings that mention it:
 * - the share of the act's own name made of the searched words (the name is the quoted part of a requisite title);
 * - an act with a number and a plain kind (not «· Статья ·», «· Вопрос-ответ ·», «· Форма ·…») is raised,
 *   unless the caller already filters by kind;
 * - documents of courts (Пленум ВС, Конституционный Суд…) are lowered: they interpret an act, they are not it.
 * `hits` must be sorted by score; it is re-sorted in place.
 */
function rerankTitleHits(hits: Hit[], forms: Set<string>, kindGiven: boolean): void {
  const top = hits.slice(0, TITLE_RERANK);
  for (const h of top) {
    try {
      const card = lib.findBank(h.bank)!.bank.card(h.id);
      const title = card.title ?? '';
      const quote = title.indexOf('"');
      const name = (quote >= 0 ? title.slice(quote) : title).replace(/\([^()]*\)/g, ' ');
      const tokens = (name.match(/[\p{L}\p{N}]+/gu) ?? [])
        .map((t) => t.toUpperCase().replace(/Ё/g, 'Е'))
        .filter((t) => !NAME_NOISE.has(t) && !/^\d+$/.test(t));
      const matched = tokens.filter((t) => forms.has(t)).length;
      if (tokens.length) h.score += 6 * (matched / tokens.length);
      const kind = card.kind[0]?.trim() ?? '';
      const isAct = card.number.length > 0 && !!kind && !kind.startsWith('·');
      if (isAct && !kindGiven) h.score += MAIN_KINDS.test(kind) ? 5 : 3;
      if (card.authority.some((s) => /суд/i.test(s))) h.score -= 4;
      if (h.notInForce) h.score -= 2;
    } catch {
      // a card that cannot be read keeps its index score
    }
  }
  top.sort((x, y) => y.score - x.score || y.date - x.date);
  // Element by element: spreading a list of 100 000 hits into splice overflows the stack.
  for (let i = 0; i < top.length; i++) hits[i] = top[i];
}

/** Updates come about monthly; a database older than this missed at least two of them. */
const STALE_DAYS = 70;

/** Newest content date among the usable banks of a database, YYYY-MM-DD. */
function baseCurrentAsOf(base: Base): string | null {
  return (
    base
      .installedBanks()
      .filter((b) => !b.problem())
      .map((b) => b.snapshotDate())
      .filter((d): d is string => !!d)
      .sort()
      .pop() ?? null
  );
}

/** One line for the user when the database content is older than STALE_DAYS, else undefined. */
function staleWarning(base: Base): string | undefined {
  if (lib.updating(base)) {
    return `The database ${base.root} is being updated right now: results may be incomplete. Repeat the search in a few minutes if it matters.`;
  }
  const asOf = baseCurrentAsOf(base);
  if (!asOf) return undefined;
  const days = Math.floor((Date.now() - Date.parse(`${asOf}T00:00:00`)) / 86_400_000);
  if (days <= STALE_DAYS) return undefined;
  return `The database ${base.root} is current as of ${asOf} (${days} days ago): acts adopted or changed since then are missing. Tell the user and suggest installing the ConsultantPlus update.`;
}
const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

server.registerTool(
  'list_banks',
  {
    title: 'List databases and banks',
    description:
      routingRule() +
      'Installed ConsultantPlus databases and their usable information banks: document count and the date the content is current as of. ' +
      'A database whose content is older than 70 days, or that is being updated right now, carries a warning: pass it on to the user once.',
    inputSchema: {},
    annotations: READ_ONLY,
  },
  guarded(() => {
    if (!lib.bases.length) return noBase();
    const databases = lib.bases.map((base) => {
      const installed = base.installedBanks();
      return {
        root: base.root,
        country: countryOf(base),
        current_as_of: baseCurrentAsOf(base),
        warning: staleWarning(base),
        banks: installed
          .filter((b) => !b.problem())
          .map((b) => ({ bank: b.name, title: safeTitle(b), documents: listedCount(b), current_as_of: b.snapshotDate() })),
      };
    });
    return { server_version: SERVER_VERSION, databases, ...(lib.missing.length ? { missing_folders: lib.missing } : {}) };
  }),
);

server.registerTool(
  'set_base_path',
  {
    title: 'Add a database folder',
    description:
      'Register a ConsultantPlus installation folder (the one containing BASE\\BASELIST.CFG) that the user named; never a guessed path. ' +
      'The path is saved in this installation\'s settings for future sessions; call once per database. Nothing inside the folder is modified.',
    inputSchema: { path: z.string().describe('Installation folder, e.g. D:\\Consultant') },
    annotations: { readOnlyHint: false, openWorldHint: false, idempotentHint: true },
  },
  guarded(({ path }: { path: string }) => {
    const base = lib.add(path);
    lib.remember(path);
    return { root: base.root, banks: base.installedBanks().map((b) => b.name) };
  }),
);

server.registerTool(
  'get_card',
  {
    title: 'Document card',
    description:
      'Requisites of one document: title, kind, issuing authority, date, number, registration, edition validity period, topics, notes. ' +
      'first_edition links the editions of the same act. link is a ready markdown link that opens the document in the installed program. ' +
      'For a court decision, authority is the court and kind the type of decision (Постановление, Определение). ' +
      'Federal court practice also carries case_summary, the database\'s own digest of the case: judges, the first-instance court and date, parties with their role, ' +
      'ИНН, and sections such as Предмет спора, Доводы истца, Доводы ответчика, Выводы суда, Сумма иска. ' +
      'Use it to choose and summarize decisions without reading their whole text; quote the decision itself for exact wording.',
    inputSchema: { bank: bankArg, id: idArg },
    annotations: READ_ONLY,
  },
  guarded(({ bank, id }: { bank: string; id: number }) => {
    const b = resolveBank(bank);
    const view = cardView(b, id);
    const url = urlOf(b, id);
    return url ? { ...view, link: markdownLink(view.title ?? `${b.name} ${id}`, url) } : view;
  }),
);

server.registerTool(
  'read_document',
  {
    title: 'Read document text',
    description:
      'Text of a document as numbered paragraphs, in pages. Pass next_paragraph from the previous answer as from_paragraph to continue. ' +
      'For a long act, use get_outline or read_article instead of paging through it. ' +
      'url opens the document at this place in the program: cite the act to the user as a markdown link with it.',
    inputSchema: {
      bank: bankArg,
      id: idArg,
      from_paragraph: z.number().int().min(0).default(0).describe('Index of the first paragraph to return'),
      max_chars: z.number().int().min(500).max(100000).default(20000).describe('Approximate size limit of the returned text'),
    },
    annotations: READ_ONLY,
  },
  guarded(({ bank, id, from_paragraph, max_chars }: { bank: string; id: number; from_paragraph: number; max_chars: number }) => {
    const b = resolveBank(bank);
    const page = b.page(id, from_paragraph, max_chars);
    const header = {
      bank: b.name,
      id,
      title: b.card(id).title,
      paragraphs: `${page.from}..${(page.next ?? page.totalParagraphs) - 1} of ${page.totalParagraphs}`,
      total_chars: page.totalChars,
      next_paragraph: page.next,
      url: urlOf(b, id, page.from),
    };
    return `${JSON.stringify(header)}\n\n${page.paragraphs.join('\n')}`;
  }),
);

server.registerTool(
  'find_in_document',
  {
    title: 'Find paragraphs inside a document',
    description:
      'Paragraphs of one document that contain all the given substrings (case-insensitive, no morphology: pass a word stem to cover endings). ' +
      'Returns paragraph indexes usable as from_paragraph in read_document.',
    inputSchema: {
      bank: bankArg,
      id: idArg,
      contains: z.array(z.string().min(1)).min(1).max(8).describe('Substrings that must all occur in the paragraph'),
      limit: z.number().int().min(1).max(200).default(20),
      context: z.number().int().min(0).max(5).default(0).describe('Neighbouring paragraphs to include on each side'),
    },
    annotations: READ_ONLY,
  },
  guarded(({ bank, id, contains, limit, context }: { bank: string; id: number; contains: string[]; limit: number; context: number }) => {
    const b = resolveBank(bank);
    const hits = b.grep(id, contains, limit, context);
    return {
      bank: b.name,
      id,
      found: hits.length,
      limit_reached: hits.length >= limit,
      paragraphs: hits.map((h) => ({ ...h, url: urlOf(b, id, h.index) })),
    };
  }),
);

server.registerTool(
  'search',
  {
    title: 'Search documents',
    description:
      routingRule() +
      'Find documents by text words (query), title words (title) and requisites (number, kind, authority, dates); ' +
      'all conditions must hold. A known act: use title and/or number, not query. ' +
      'Word syntax for query and title: words separated by spaces must all occur; ' +
      '`|` joins alternative forms of ONE word; alternative phrases go in parentheses: "(одним гражданином)|(одним лицом)"; a trailing `*` matches any ending; ' +
      'words in double quotes must stand together, in order: \'"организации или проведения" массовых\'. ' +
      'A Russian word written alone also finds its other case, number and tense forms ' +
      '(возмещение → возмещения...); an ending model with fleeting о/е (убыток → убытков, продавец → продавца), not a dictionary: ' +
      'another changing stem (день / дня) needs both forms with `|`. ' +
      'morphology: false makes every word exact; word_forms lists the forms searched. Hyphenated words are indexed as separate words. ' +
      'mode: document = anywhere; phrase = adjacent, in order; near = within `distance` words; paragraph = in one paragraph. ' +
      'Only current editions unless all_editions. ' +
      'current_as_of: mention it when recent law matters; a warning goes to the user once. ' +
      'If named banks find nothing, other_banks counts hits elsewhere: search there. ' +
      'If phrase, near, paragraph or quotes find nothing, documents_with_all_words counts documents with the words anywhere and closest shows the best; ' +
      'if title and query together find nothing, title_matches counts the title hits. ' +
      'A title search puts the act itself first, above articles, rulings and amending acts (unless изменени* is asked). ' +
      'Results carry a snippet, paragraph and link (markdown, to that paragraph): cite every act you name with it. ' +
      'edition_from is the date this edition took effect; not_in_force marks an act repealed or not yet in force: do not cite it as current law.',
    inputSchema: {
      query: z.string().optional().describe('Words of the document text, e.g. "возмещение убытк*"'),
      title: z.string().optional().describe('Words of the document title, same syntax, e.g. "кодекс гражданск* судопроизводств*"'),
      number: z.string().optional().describe('Document number exactly as written, e.g. "359-З"'),
      kind: z.string().optional().describe('Part of the document kind, e.g. "постановление"; see list_values'),
      authority: z.string().optional().describe('Part of the issuing authority name, e.g. "Совет Министров"; see list_values'),
      date_from: z.string().optional().describe('Earliest document date, YYYY-MM-DD'),
      date_to: z.string().optional().describe('Latest document date, YYYY-MM-DD'),
      banks: z.array(z.string()).optional().describe('Bank names to search; all banks of one database when omitted'),
      database: z
        .string()
        .optional()
        .describe('Which installed database to search when several exist: "Беларусь" or "Россия" (its country in list_banks), or part of its folder path. Defaults to Россия when installed.'),
      mode: z.enum(['document', 'phrase', 'near', 'paragraph']).default('document'),
      title_mode: z
        .enum(['words', 'phrase'])
        .default('words')
        .describe('words = all title words anywhere in the title; phrase = adjacent, in order («базовой величины» without «базовой арендной величины»)'),
      distance: z.number().int().min(2).max(1000).default(20).describe('Window in words for mode=near'),
      all_editions: z.boolean().default(false).describe('Also return superseded and future editions'),
      in_force: z.boolean().default(false).describe('Leave out repealed acts and acts not yet in force (documents without a status, e.g. court practice, stay)'),
      fragments: z.number().int().min(1).max(5).default(1).describe('How many matching paragraphs to show per document'),
      morphology: z.boolean().default(true).describe('Match other inflected forms of words written alone; false = exact forms only'),
      sort: z.enum(['relevance', 'date']).default('relevance'),
      limit: z.number().int().min(1).max(50).default(15),
      offset: z.number().int().min(0).default(0).describe('Skip this many results (paging)'),
    },
    annotations: READ_ONLY,
  },
  guarded((a: { title_mode: 'words' | 'phrase'; query?: string; title?: string; number?: string; kind?: string; authority?: string; date_from?: string; date_to?: string; banks?: string[]; database?: string; mode: Mode; distance: number; all_editions: boolean; in_force: boolean; fragments: number; morphology: boolean; sort: 'relevance' | 'date'; limit: number; offset: number }) => {
    if (!lib.bases.length) throw new Error(noBase());
    // Each alternative is a whole query of its own: «(одним гражданином)|(одним лицом)» is two.
    const altTexts = a.query?.trim() ? expandAlternatives(a.query).filter((q) => parseQuery(q).length) : [];
    const alternatives = altTexts.map(parseQuery);
    // Quoted words must stand together: «"организации или проведения" массовых».
    const altPhrases = altTexts.map(phraseSpans);
    const groups = alternatives[0] ?? [];
    const titleGroups = parseQuery(a.title ?? '');
    const titlePhrases = phraseSpans(a.title ?? '');
    for (const g of alternatives) validateQuery(g);
    if (titleGroups.length) validateQuery(titleGroups);
    const suspicious = suspiciousAlternatives(alternatives.flat());
    const queryNote = suspicious.length
      ? `"|" joins forms of ONE word, so ${suspicious.map((s) => `"${s}"`).join(', ')} was searched as one word with those forms. For alternative phrases write (одним гражданином)|(одним лицом).`
      : undefined;
    const conditions = { number: a.number, kind: a.kind, authority: a.authority, dateFrom: a.date_from, dateTo: a.date_to };
    if (!groups.length && !titleGroups.length && !hasConditions(conditions)) {
      throw new Error('Give at least one of: query, title, number, kind, authority, date_from, date_to');
    }
    // Different installations are different jurisdictions: never mix them unless banks are named explicitly.
    const base = pickBase(a.database);
    const targets = a.banks?.length ? a.banks.map(resolveBank) : base.installedBanks().filter((b) => !b.problem());

    const perBank: Record<string, number> = {};
    const skipped: Record<string, string> = {};
    // One list of word groups per alternative query; a title-only search has the title as its one "alternative".
    const shown = alternatives.length ? alternatives : [titleGroups];
    const formTotals: Map<string, number>[][] = shown.map((gs) => gs.map(() => new Map()));
    const hits: Hit[] = [];
    let allWordsTotal = 0;
    let titleTotal = 0;
    const closestAll: Hit[] = [];
    const runBank = (bank: Bank): { total: number; hits: Hit[]; groups: BankResult['groups'][] } => {
      let filter = requisiteFilter(bank, conditions);
      let title: BankResult | undefined;
      if (titleGroups.length) {
        title = searchBank(bank, { groups: titleGroups, mode: a.title_mode === 'phrase' ? 'phrase' : 'document', distance: 0, allEditions: a.all_editions, inForceOnly: a.in_force, morphology: a.morphology, scope: 'title', phrases: titlePhrases, filter });
        filter = new Set(title.hits.map((h) => h.id));
        titleTotal += title.total;
      }
      if (!alternatives.length) {
        const r = title ?? searchBank(bank, { groups: [], mode: a.mode, distance: a.distance, allEditions: a.all_editions, inForceOnly: a.in_force, morphology: a.morphology, filter });
        return { total: r.total, hits: r.hits, groups: [r.groups] };
      }
      // A document found by several alternatives counts once, with its best score.
      const best = new Map<number, Hit>();
      const groupsPerAlt: BankResult['groups'][] = [];
      let allWords = 0;
      alternatives.forEach((gs, alt) => {
        const r = searchBank(bank, { groups: gs, mode: a.mode, distance: a.distance, allEditions: a.all_editions, inForceOnly: a.in_force, morphology: a.morphology, phrases: altPhrases[alt], filter });
        groupsPerAlt.push(r.groups);
        // Several alternatives may hold the same documents: the largest is a lower bound of their union.
        allWords = Math.max(allWords, r.withAllWords);
        for (const h of r.closest ?? []) closestAll.push({ ...h, alt });
        for (const h of r.hits) {
          const known = best.get(h.id);
          if (!known || h.score > known.score) best.set(h.id, { ...h, alt });
        }
      });
      const all = [...best.values()];
      allWordsTotal += allWords;
      return { total: all.length, hits: all, groups: groupsPerAlt };
    };
    for (const bank of targets) {
      if (!indexOf(bank).searchable) {
        skipped[bank.name] = 'no text index (NX2/NX1) on disk';
        continue;
      }
      try {
        const r = runBank(bank);
        if (r.total) perBank[bank.name] = r.total;
        r.groups.forEach((gs, alt) => {
          if (gs.length !== formTotals[alt]?.length) return;
          gs.forEach((forms, g) => {
            for (const f of forms) formTotals[alt][g].set(f.form, (formTotals[alt][g].get(f.form) ?? 0) + f.documents);
          });
        });
        for (const h of r.hits) hits.push(h);
      } catch (e) {
        const base = lib.findBank(bank.name)?.base;
        skipped[bank.name] = base && lib.updating(base) ? 'being updated right now, try again in a minute or two' : (e as Error).message;
      }
    }
    const allWordsInTargets = allWordsTotal;
    const titleInTargets = titleTotal;
    const closestInTargets = [...closestAll];
    const searchedBases = new Set(targets.map((b) => lib.findBank(b.name)?.base).filter((b): b is Base => !!b));
    // Nothing in the banks that were named: say how many the other banks of the same database hold.
    let otherBanks: Record<string, number> | undefined;
    if (!hits.length && a.banks?.length) {
      otherBanks = {};
      const named = new Set(targets.map((b) => b.name));
      for (const b of searchedBases) {
        for (const bank of b.installedBanks()) {
          if (named.has(bank.name) || bank.problem() || !indexOf(bank).searchable) continue;
          try {
            const n = runBank(bank).total;
            if (n) otherBanks[bank.name] = n;
          } catch {
            // a bank that cannot be searched adds nothing to the hint
          }
        }
      }
    }
    // A phrase, near or paragraph search that found nothing: how many documents hold all the words anywhere.
    // That count is a by-product of the search itself (the documents checked for word order), so it costs nothing.
    const withAllWords = !hits.length && (a.mode !== 'document' || altPhrases.some((p) => p.length)) && groups.length > 1 ? allWordsInTargets : undefined;
    const forms = formTotals.map((alt) => alt.map((m) => [...m].sort((x, y) => y[1] - x[1])));
    const formSets = forms.map((alt) => alt.map((g) => g.filter(([, n]) => n > 0).map(([f]) => f)));

    hits.sort((x, y) => y.score - x.score || y.date - x.date);
    if (titleGroups.length && !groups.length) rerankTitleHits(hits, new Set(formSets[0].flat()), !!a.kind);
    if (a.sort === 'date') hits.sort((x, y) => y.date - x.date || y.score - x.score);
    const present = (h: Hit, wordOrder: boolean): Record<string, unknown> => {
      const bank = lib.findBank(h.bank)!.bank;
      const out: Record<string, unknown> = { bank: h.bank, id: h.id, date: unpackDate(h.date) };
      if (h.notInForce) out.not_in_force = true;
      try {
        const card = bank.card(h.id);
        out.date ??= card.date;
        out.title = card.title;
        if (card.editionFrom) out.edition_from = card.editionFrom;
        const phrases = wordOrder ? altPhrases[h.alt ?? 0] : [];
        const found = groups.length ? snippets(bank.paragraphStream(h.id), formSets[h.alt ?? 0], a.fragments, undefined, phrases) : [];
        const s = found[0];
        if (s) {
          out.paragraph = s.paragraph;
          out.snippet = s.text;
        }
        if (found.length > 1) {
          out.more_fragments = found.slice(1).map((f) => ({ paragraph: f.paragraph, snippet: f.text, url: urlOf(bank, h.id, f.paragraph) }));
        }
        const url = urlOf(bank, h.id, s?.paragraph);
        if (url) out.link = markdownLink(card.title ?? `${h.bank} ${h.id}`, url);
      } catch (e) {
        out.error = (e as Error).message;
      }
      return out;
    };
    const results = hits.slice(a.offset, a.offset + a.limit).map((h) => present(h, true));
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
    // A title and a text query that found nothing together: how many documents the title alone matched.
    const titleMatches = !hits.length && titleGroups.length && groups.length ? titleInTargets : undefined;
    return {
      server_version: SERVER_VERSION,
      total: hits.length,
      showing: `${a.offset + 1}..${a.offset + results.length}`,
      per_bank: perBank,
      alternatives: alternatives.length > 1 ? alternatives.map((gs) => gs.map((g) => g.join('|')).join(' ')) : undefined,
      query_note: queryNote,
      word_forms: forms.flatMap((alt, i) =>
        alt.map((g) => ({
          ...(forms.length > 1 ? { alternative: i + 1 } : {}),
          matched_forms: g.length,
          top: Object.fromEntries(g.slice(0, 12)),
          not_in_index: g.filter(([, n]) => n === 0).map(([f]) => f),
        })),
      ),
      database: a.banks?.length ? undefined : base.root,
      current_as_of: [...searchedBases].map(baseCurrentAsOf).filter(Boolean).join(', ') || undefined,
      warning: [...searchedBases].map(staleWarning).filter(Boolean).join(' ') || undefined,
      other_banks: otherBanks,
      documents_with_all_words: withAllWords,
      title_matches: titleMatches,
      results,
      closest,
    };
  }),
);

server.registerTool(
  'expand_word',
  {
    title: 'Word forms present in the index',
    description:
      'Words of a bank that start with the given letters, with the number of documents each occurs in (all editions counted). ' +
      'Use it to choose the forms of a word for search, or to check a spelling exists at all.',
    inputSchema: {
      prefix: z.string().min(2).describe('Beginning of the word, e.g. "возмещ"'),
      bank: bankArg.default('').describe('Bank to look in; the largest bank of the first database when omitted'),
      limit: z.number().int().min(1).max(300).default(60),
    },
    annotations: READ_ONLY,
  },
  guarded(({ prefix, bank, limit }: { prefix: string; bank: string; limit: number }) => {
    const b = bank ? resolveBank(bank) : largestBank();
    return { bank: b.name, prefix, forms: Object.fromEntries(expandPrefix(b, prefix, limit).map((f) => [f.form, f.documents])) };
  }),
);

server.registerTool(
  'list_values',
  {
    title: 'Values of a requisite',
    description:
      'Existing values of a document requisite (kind, authority or number) that contain the given text, with document counts. ' +
      'Use it to learn how a kind or an authority is actually named before filtering search by it.',
    inputSchema: {
      field: z.enum(['kind', 'authority', 'number']),
      contains: z.string().default('').describe('Text the value must contain; empty lists the most used values'),
      bank: bankArg.default('').describe('Bank to look in; the largest bank of the first database when omitted'),
      limit: z.number().int().min(1).max(200).default(40),
    },
    annotations: READ_ONLY,
  },
  guarded(({ field, contains, bank, limit }: { field: 'kind' | 'authority' | 'number'; contains: string; bank: string; limit: number }) => {
    const b = bank ? resolveBank(bank) : largestBank();
    return { bank: b.name, field, values: Object.fromEntries(listValues(b, field, contains, limit).map((v) => [v.value, v.documents])) };
  }),
);

function pickBase(hint?: string): Base {
  if (!lib.bases.length) throw new Error(noBase());
  if (!hint) return lib.bases.find((b) => countryOf(b) === 'Россия') ?? lib.bases[0];
  const word = hint.trim();
  for (const [country, re] of Object.entries(COUNTRY_WORDS)) {
    if (!re.test(word)) continue;
    const found = lib.bases.find((b) => countryOf(b) === country);
    if (found) return found;
    throw new Error(`no ${country} database is installed; available: ${lib.bases.map((b) => `${b.root} (${countryOf(b)})`).join(', ')}`);
  }
  const low = hint.toLowerCase();
  const exact = lib.bases.filter((b) => b.root.toLowerCase() === low || path.basename(b.root).toLowerCase() === low);
  const matches = exact.length ? exact : lib.bases.filter((b) => b.root.toLowerCase().includes(low));
  if (matches.length !== 1) {
    throw new Error(`database "${hint}" matches ${matches.length} installations; available: ${lib.bases.map((b) => b.root).join(', ')}`);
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
    edition_to: c.editionTo,
    first_edition: c.firstEdition,
    topics: c.topics,
    notes: c.notes,
    publication: c.publication,
    has_text: c.hasText,
    ...(c.caseSummary ? { case_summary: c.caseSummary } : {}),
  };
}

server.registerTool(
  'feedback',
  {
    title: 'File a feedback report',
    description:
      'Report how this server served the conversation, so that it can be improved. ' +
      'Call it when the user asks for feedback, a report or wishes about the server ("фидбек", "отчёт", "пожелания", "feedback"), ' +
      'also as one item of a longer instruction - the request is this call, not a paragraph in the reply. ' +
      'Step 1: call with no content to get the template, the server version and the list of existing tools. ' +
      'Step 2: call with topic and content (the filled template, markdown). The server adds the provenance line and, as step 1 says, ' +
      'either saves the file (the answer names it) or returns a link that opens a prefilled public GitHub issue: give that link to the user, ' +
      'who checks the report and submits it; nothing is sent before that. Do not paste document text or personal data into a report.',
    inputSchema: {
      topic: z.string().max(120).default('').describe('Two to five words for what the conversation was doing'),
      content: z.string().default('').describe('The report in markdown. Empty = return the template'),
      append_to: z.string().optional().describe('File name returned by an earlier feedback call of this conversation: add to that report instead of creating a new one'),
    },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
  },
  guarded((a: { topic: string; content: string; append_to?: string }) => {
    const mode = feedbackMode();
    const provenance = provenanceLine({
      public: mode === 'github',
      databases: lib.bases.map((base) => ({
        root: base.root,
        country: countryOf(base),
        currentAsOf: baseCurrentAsOf(base),
      })),
    });
    if (a.content.trim()) {
      return mode === 'local' ? writeFeedback(a.topic, a.content, a.append_to, provenance) : feedbackIssue(a.topic, a.content, a.append_to, provenance);
    }
    const newest = changelog()[0];
    return {
      server_version: SERVER_VERSION,
      how: feedbackHow(mode),
      tools_that_already_exist: toolNames(),
      newest_change: newest ? { version: newest.version, date: newest.date, text: newest.text.slice(0, 1500) } : null,
      ...(mode === 'local'
        ? { reports_are_saved_in: feedbackDir() }
        : { reports_go_to: `a public issue in ${FEEDBACK_REPO}, which the user submits from a link` }),
      template: FEEDBACK_TEMPLATE,
    };
  }),
);

server.registerTool(
  'whats_new',
  {
    title: 'What changed in this server',
    description:
      'Changelog of this server, read from disk at call time. Call it when server_version in an answer is higher than the one seen ' +
      'earlier in the conversation, when the user asks what changed, and before reporting in feedback that something is missing.',
    inputSchema: {
      since_version: z.string().optional().describe('The older version you saw, e.g. 0.2.0; omitted = the newest few'),
      limit: z.number().int().min(1).max(20).default(5),
    },
    annotations: READ_ONLY,
  },
  guarded((a: { since_version?: string; limit: number }) => {
    const r = whatsNew(a.since_version, a.limit);
    return { server_version: SERVER_VERSION, ...(r.note ? { note: r.note } : {}), sections: r.sections };
  }),
);

const UNITS = ['part', 'section', 'subsection', 'chapter', 'paragraph_sign', 'article'] as const;

server.registerTool(
  'get_outline',
  {
    title: 'Table of contents of an act',
    description:
      'Structure of an act: parts, sections (РАЗДЕЛ), subsections, chapters (ГЛАВА), § and articles (Статья), each with the ' +
      'paragraph index where it starts. One line per heading: "<paragraph> <heading>". Use it to find the articles that ' +
      'matter in a long act, then read_article or read_document. depth=chapter leaves out articles and §. ' +
      'Documents without such headings (court decisions, letters, commentary) have an empty outline: read them directly.',
    inputSchema: {
      bank: bankArg,
      id: idArg,
      depth: z.enum(UNITS).default('article').describe('Smallest unit to list'),
      from_paragraph: z.number().int().min(0).default(0).describe('List only headings from this paragraph on'),
      limit: z.number().int().min(1).max(1000).default(400),
    },
    annotations: READ_ONLY,
  },
  guarded((a: { bank: string; id: number; depth: Unit; from_paragraph: number; limit: number }) => {
    const b = resolveBank(a.bank);
    const paragraphs = b.paragraphs(a.id);
    const maxLevel = UNITS.indexOf(a.depth);
    const all = outline(paragraphs).filter((h) => h.level <= maxLevel && h.paragraph >= a.from_paragraph);
    const shown = all.slice(0, a.limit);
    const header = {
      bank: b.name,
      id: a.id,
      title: b.card(a.id).title,
      headings: all.length,
      ...(all.length > shown.length ? { next_from_paragraph: all[shown.length].paragraph } : {}),
      total_paragraphs: paragraphs.length,
      url: urlOf(b, a.id),
    };
    if (!all.length) return { ...header, note: 'no structural headings found: read the document with read_document' };
    const lines = shown.map((h) => `${h.paragraph} ${'  '.repeat(Math.max(0, h.level - 1))}${h.text.length > 200 ? h.text.slice(0, 197) + '...' : h.text}`);
    return `${JSON.stringify(header)}\n\n${lines.join('\n')}`;
  }),
);

server.registerTool(
  'read_article',
  {
    title: 'Read an article or chapter',
    description:
      'Text of one structural unit of an act - by default an article (Статья) by its number, or a chapter, section, § - ' +
      'from its heading to the next unit of the same level. Numbers as written in the act: "101", "101-1", "IV". ' +
      'Read the edition you mean: the current one, or the one get_editions names for a date. ' +
      'Each paragraph line starts with its index in brackets, usable with get_links(paragraph=...). ' +
      'link is a markdown link that opens the article in the program: cite the article to the user with it, unchanged.',
    inputSchema: {
      bank: bankArg,
      id: idArg,
      number: z.string().min(1).max(20).describe('Number of the article (or chapter, section...)'),
      unit: z.enum(UNITS).default('article'),
      occurrence: z.number().int().min(1).max(20).default(1).describe('Which match to read when the number occurs several times'),
      max_chars: z.number().int().min(500).max(100000).default(30000),
    },
    annotations: READ_ONLY,
  },
  guarded((a: { bank: string; id: number; number: string; unit: Unit; occurrence: number; max_chars: number }) => {
    const b = resolveBank(a.bank);
    const paragraphs = b.paragraphs(a.id);
    const range = unitRange(outline(paragraphs), paragraphs.length, a.unit, a.number, a.occurrence);
    if (!range) {
      throw new Error(
        `No ${a.unit} ${a.number} found in ${b.name} ${a.id}. Use get_outline to see the structure, or find_in_document.`,
      );
    }
    const lines: string[] = [];
    let used = 0;
    let i = range.from;
    for (; i < range.to; i++) {
      const p = paragraphs[i];
      if (!p.trim()) continue;
      if (lines.length && used + p.length > a.max_chars) break;
      lines.push(`[${i}] ${p}`);
      used += p.length + 8;
    }
    const header = {
      bank: b.name,
      id: a.id,
      title: b.card(a.id).title,
      heading: range.heading.text,
      paragraphs: `${range.from}..${range.to - 1}`,
      ...(i < range.to ? { truncated: true, next_paragraph: i } : {}),
      ...(range.matches > 1 ? { matches: range.matches, note: 'the number occurs several times; pass occurrence for the others' } : {}),
    };
    const url = urlOf(b, a.id, range.from);
    if (url) {
      // «Кодекс Республики Беларусь об административных правонарушениях, Статья 24.23»: the act's own name and the unit.
      const title = b.card(a.id).title ?? '';
      const name = title.match(/"([^"]+)"/)?.[1] ?? title;
      const unit = range.heading.text.match(/^\S+\s+[^\s.]+(?:\.[^\s.]+)*/)?.[0].replace(/\.$/, '') ?? range.heading.text;
      Object.assign(header, { url, link: markdownLink(`${name}, ${unit}`, url) });
    }
    return `${JSON.stringify(header)}\n\n${lines.join('\n')}`;
  }),
);

server.registerTool(
  'read_fragments',
  {
    title: 'Read several fragments at once',
    description:
      'Paragraphs around given places of one or several documents in one call - e.g. the hits of a search, ' +
      'to compare them before choosing what to read in full. Each item: bank, id, paragraph, and how many paragraphs ' +
      'before / after (paragraphs with text) to include. Each fragment comes with its link: cite what you use to the user with it.',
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
    annotations: READ_ONLY,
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
        let used = 0;
        for (let i = from; i < to; i++) {
          const p = paragraphs[i];
          if (!p.trim()) continue;
          const room = per - used;
          if (room <= 0) break;
          const text = p.length > room ? p.slice(0, room) + ' …' : p;
          lines.push(`[${i}] ${text}`);
          used += text.length + 8;
        }
        const title = b.card(it.id).title;
        const url = urlOf(b, it.id, it.paragraph);
        return { bank: b.name, id: it.id, title, ...(url ? { link: markdownLink(title, url) } : {}), text: lines.join('\n') };
      } catch (e) {
        return { bank: it.bank, id: it.id, paragraph: it.paragraph, error: (e as Error).message };
      }
    });
  }),
);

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
  return out;
}

server.registerTool(
  'get_links',
  {
    title: 'Links between documents',
    description:
      'Documents connected to a document by the links of the database. direction=outgoing: what this document refers to ' +
      '(acts it is based on, amends, mentions). direction=incoming: who refers to it - court practice, commentary, later acts; ' +
      'this is how to find practice and explanations for a norm. Pass paragraph (an index from read_document / find_in_document) ' +
      'to get only the links from or to that paragraph, e.g. an article heading or a clause. ' +
      'Links address one particular edition of an act: for an act with several editions ask for the edition you quote ' +
      '(get_editions lists them). Without paragraph, incoming also returns the most cited paragraphs of the document.',
    inputSchema: {
      bank: bankArg,
      id: idArg,
      direction: z.enum(['outgoing', 'incoming']),
      paragraph: z.number().int().min(0).optional().describe('Only links from (outgoing) or to (incoming) this paragraph'),
      from_banks: z.array(z.string()).max(40).optional().describe('incoming only: limit the linking documents to these banks'),
      limit: z.number().int().min(1).max(100).default(25),
      offset: z.number().int().min(0).default(0),
    },
    annotations: READ_ONLY,
  },
  guarded((a: { bank: string; id: number; direction: 'outgoing' | 'incoming'; paragraph?: number; from_banks?: string[]; limit: number; offset: number }) => {
    const b = resolveBank(a.bank);
    const base = lib.findBank(b.name)!.base;
    const head = { bank: b.name, id: a.id, title: b.card(a.id).title, direction: a.direction, paragraph: a.paragraph };

    if (a.direction === 'outgoing') {
      const groups = new Map<string, { bank: Bank; id: number; links: number; kinds: Set<string>; from: Set<number>; labels: Set<number> }>();
      for (const l of outgoingLinks(base, b, a.id, { resolve: true })) {
        if (!l.targetBank) continue;
        if (a.paragraph !== undefined && l.paragraph !== a.paragraph) continue;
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
      const page = all.slice(a.offset, a.offset + a.limit).map((g) => {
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
      return { ...head, total: all.length, showing: `${a.offset + 1}..${a.offset + page.length}`, documents: page };
    }

    let label: number | undefined;
    if (a.paragraph !== undefined) {
      const l = labelOfParagraph(b, a.id, a.paragraph);
      if (l === null) throw new Error(`Paragraph ${a.paragraph} of this document cannot be addressed by links`);
      label = l;
    }
    const from = a.from_banks?.map((n) => resolveBank(n));
    const found = incomingLinks(base, b, a.id, { from, label, places: a.paragraph === undefined });
    const perBank: Record<string, number> = {};
    const flat: { bank: Bank; id: number }[] = [];
    const cited = new Map<number, number>();
    for (const f of found) {
      const src = base.bank(f.bank);
      if (!src || !f.ids.length) continue;
      perBank[f.bank] = f.ids.length;
      for (let i = f.ids.length - 1; i >= 0; i--) flat.push({ bank: src, id: f.ids[i] });
      for (const p of f.places ?? []) if (p.label !== null) cited.set(p.label, (cited.get(p.label) ?? 0) + p.documents);
    }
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
    const page = flat.slice(a.offset, a.offset + a.limit).map((d) => brief(d.bank, d.id));
    return {
      ...head,
      total: flat.length,
      per_bank: perBank,
      ...(mostCited?.length ? { most_cited_paragraphs: mostCited } : {}),
      showing: `${a.offset + 1}..${a.offset + page.length}`,
      documents: page,
    };
  }),
);

server.registerTool(
  'get_editions',
  {
    title: 'Editions of an act',
    description:
      'All editions of the act a document belongs to, oldest first, with the period each one was in force, and which edition ' +
      'is in force on a date (today by default). Each edition is a separate document id. Use it before quoting a norm, and to ' +
      'find the text that applied on the date of the facts. in_force_on_date is counted on on_date; place (current, ' +
      'superseded, future) is counted on today.',
    inputSchema: {
      bank: bankArg,
      id: idArg,
      on_date: z.string().regex(/^\d{4}-\d\d-\d\d$/).optional().describe('Date to resolve the edition in force for, YYYY-MM-DD'),
    },
    annotations: READ_ONLY,
  },
  guarded((a: { bank: string; id: number; on_date?: string }) => {
    const b = resolveBank(a.bank);
    const chain = editions(b, a.id, a.on_date);
    return {
      bank: b.name,
      title: b.card(a.id).title,
      status: chain.status,
      on_date: chain.onDate,
      in_force_id: chain.inForceId,
      ...(chain.basis === 'edition date' ? { in_force_note: 'approximate: the cards carry no validity dates, taken from edition dates' } : {}),
      current_id: chain.currentId,
      ...(chain.complete ? {} : { note: 'only this document is listed: the bank has no index of editions' }),
      editions: chain.editions.map((e) => ({
        id: e.id,
        edition_date: e.editionDate,
        valid_from: e.from,
        valid_to: e.openEnded ? 'open' : e.to,
        ...(e.partialFrom || e.partialTo ? { part_of_provisions: { from: e.partialFrom, to: e.partialTo } } : {}),
        place: e.place,
        in_force_on_date: e.inForce,
        url: lib.findBank(b.name) ? labelUrl(lib.findBank(b.name)!.base.root, b.name, e.id, undefined, LINK_PORT) : undefined,
      })),
    };
  }),
);

/** Names of the registered tools, for the feedback template. */
function toolNames(): string[] {
  return Object.keys((server as unknown as { _registeredTools?: Record<string, unknown> })._registeredTools ?? {}).sort();
}

/**
 * Warm-up: after start and after every finished update, read what the first search of a bank would build
 * (page tables, requisites, the paragraph-start directory), so that no chat waits for it. One bank at a time,
 * yielding between banks so that tool calls go in between.
 */
const WARM_EVERY_MS = 30_000;
const warmedAt = new Map<Base, number>();
let warming = false;
async function warmUp(): Promise<void> {
  if (warming) return;
  warming = true;
  try {
    for (const [base, last] of lib.lastWrites()) {
      if (warmedAt.get(base) === last || lib.updating(base)) continue;
      for (const bank of base.installedBanks()) {
        await new Promise((r) => setImmediate(r));
        try {
          if (!bank.problem()) warmBank(bank);
        } catch {
          // a bank that cannot be read now is read when asked, with the error it gives then
        }
      }
      warmedAt.set(base, last);
    }
  } finally {
    warming = false;
  }
}

startLinkServer((name) => lib.findBank(name)?.base.root);
await server.connect(new StdioServerTransport());
setTimeout(() => void warmUp(), 2000).unref();
setInterval(() => void warmUp(), WARM_EVERY_MS).unref();
process.stderr.write(`consultant-mcp: ready, ${lib.bases.length} database(s): ${lib.bases.map((b) => b.root).join(', ') || 'none'}\n`);
