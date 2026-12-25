import type { Bank } from '../base/bank.js';
import { isCourtBank } from '../bankgroups.js';
import { IdSet, type IdFilter } from './idset.js';
import { decodeKey, encodeKey, isWordKey } from '../index/keys.js';
import type { DeltaIndex } from '../index/delta.js';
import type { PostingIndex } from '../index/postings.js';
import { indexOf, type BankIndex } from './bankindex.js';
import { alternateForm, alternateStems, isGenitivePlural, sameLexeme, stems } from './morph.js';
import { packDate } from './requisites.js';
import { rankNorms, type NormCandidate, type NormContext } from './norms.js';
import { TopHits, type Keep } from './tophits.js';

export type Mode = 'document' | 'phrase' | 'near' | 'paragraph';

/**
 * Service key of the text index whose positions are the starts of a document's paragraphs,
 * as the native program counts them: a heading or a table cell that takes several stored lines is one paragraph.
 */
const PARAGRAPH_STARTS = Buffer.from([0x2f, 0x6e]);
/** The native program does not match words of one paragraph that are this many words apart or more (a table is one paragraph). */
const PARAGRAPH_SPAN = 200;
/**
 * One posting of PARAGRAPH_STARTS holds at most 8192 starts. A longer document goes on in the keys "/n1", "/n2"…,
 * each with the next 8192 (BELAW 194599: «/n» ends at word 175516, «/n1» goes on to 227021).
 */
const MAX_STARTS_KEYS = 99;
/** Title words of acts that amend other acts: such titles rank below the act they amend. */
const AMENDING_FORMS = ['ИЗМЕНЕНИЙ', 'ИЗМЕНЕНИЯ', 'ИЗМЕНЕНИИ', 'ДОПОЛНЕНИЙ', 'ДОПОЛНЕНИЯ', 'ДОПОЛНЕНИИ'];
/** «Об утверждении Правил содержания ... и Правил изменения размера платы»: an act of its own that only speaks of changes. */
const APPROVING = 'УТВЕРЖДЕНИИ';
const APPROVED = ['ПРАВИЛ', 'ПОЛОЖЕНИЯ', 'ПОРЯДКА', 'РЕГЛАМЕНТА'];
const BRINGING_IN = ['ВНЕСЕНИИ', 'ВНЕСЕНИЯ', 'ВНОСЯТСЯ', 'ВНОСИМЫХ', 'ВНОСИМЫЕ'];
/** A query with a word starting like this asks for amending acts, and they are not pushed down. */
const AMENDING_STEMS = ['ИЗМЕН', 'ДОПОЛН', 'ВНЕСЕН'];

/** Kinds of the acts at the top of the hierarchy: the act a title search most likely means. */
export const MAIN_KINDS = /^(Кодекс|Закон|Декрет|Указ|Федеральный закон|Федеральный конституционный закон|Конституция)(?!\p{L})/iu;

export interface SearchRequest {
  /** AND of groups; each group is an OR of exact word forms. A form ending in `*` matches every word with that beginning. */
  groups: string[][];
  mode: Mode;
  /** For mode 'near': all groups must occur within a span of fewer than this many words. */
  distance: number;
  /** Include superseded and not-yet-effective editions. */
  allEditions: boolean;
  /** Leave out acts that are repealed or not yet in force; documents without a status are kept. */
  inForceOnly?: boolean;
  /** The banks were named in the request, so drafts are wanted as much as acts. */
  banksNamed?: boolean;
  /** The rule itself is looked for: an article with the words in its heading or close together goes before a book-long act that merely has them all. */
  norms?: boolean;
  /** Also match the other inflected forms of a word written alone in its group (see morph.ts). */
  morphology?: boolean;
  /** Where the words are looked up: document text (default) or document title. */
  scope?: 'text' | 'title';
  /** Runs of groups ([first, last] indexes) that must be adjacent and in order: the quoted parts of the query. */
  phrases?: [number, number][];
  /** When given, only these document ids can be returned (requisite conditions). */
  filter?: IdFilter;
  /** These documents cannot. */
  exclude?: IdFilter;
  /** Hits to return; all when omitted. `total` counts them all in any case. */
  keep?: Keep;
  /** Also return the ids of everything found. */
  collectIds?: boolean;
}

export interface Hit {
  bank: string;
  id: number;
  score: number;
  /** Packed document date, 0 when unknown. */
  date: number;
  /** Repealed, or not yet in force. */
  notInForce?: boolean;
  /** With `norms`: the act or an article of it is called by the words asked for. */
  devoted?: boolean;
  /** Index of the alternative query (from expandAlternatives) that found the document. */
  alt?: number;
}

export interface FormCount {
  form: string;
  documents: number;
  /** Set on the first form of a `prefix*` that stands for more words than were searched. */
  more?: true;
}

export interface BankResult {
  bank: string;
  total: number;
  /** Best first. */
  hits: Hit[];
  /** The newest ones, when `keep` asks for them. */
  recent: Hit[];
  /** Packed date of the newest document found, 0 when nothing was. */
  newestDate: number;
  /** With `collectIds`: every document found. */
  ids?: IdSet;
  /** Per group: the forms actually looked up and how many documents each occurs in (before filters). */
  groups: FormCount[][];
  /** Documents added or changed by updates since the main index was built; they are searched through the delta index. */
  deltaDocuments: number;
  /** Documents that hold every group anywhere and pass the filters, before word order, distance and paragraph checks. */
  withAllWords: number;
  /** When nothing was found: up to CLOSEST of those documents, best first. */
  closest?: Hit[];
}

/** Documents shown in `closest` when a search finds nothing. */
export const CLOSEST = 3;

/** Forms a single `prefix*` stands for at most, in a bank: the most used ones. */
const MAX_WILDCARD_FORMS = 300;
/** Documents of all its forms together: "пре*" has 23 million in one bank of courts, a minute of reading. */
const MAX_WILDCARD_DOCUMENTS = 3_000_000;
/** The same for a beginning of two or three letters, which says little about the word meant. */
const SHORT_WILDCARD = 3;
const MAX_SHORT_DOCUMENTS = 500_000;
/** Upper bound of dictionary words scanned for the forms of one word under morphology (most are other words). */
const MAX_STEM_FORMS = 20000;

/** Double quotes of every kind a user or a chat may type; they mark a phrase. */
const QUOTES = /["«»“”„]/g;

/** Alternatives joined by "|": each a block in parentheses, a phrase in quotes or a word. */
const OPERAND = '(?:\\([^()]*\\)|["«“„][^"«»“”„()]*["»”]|[^\\s"«»“”„()|]+)';
const JOINED = new RegExp(`${OPERAND}(?:\\s*\\|\\s*${OPERAND})+|["«“„][^"«»“”„]*["»”]`, 'g');
const PHRASE = /^["«“„]\s*\S+\s+\S/;

/**
 * «"неустойка снижена"|"неустойка уменьшена"» means either phrase, as «("…")|("…")» does: "|" alone would join the last
 * word of one with the first word of the other. A block that holds nothing but such alternatives loses its parentheses.
 */
function phraseAlternatives(query: string): string {
  const joined = (text: string): string =>
    text.replace(JOINED, (chain) => {
      const operands = chain.match(new RegExp(OPERAND, 'g')) ?? [];
      if (operands.length < 2 || operands.every((o) => o.startsWith('('))) return chain;
      // «командировка | аванс» with spaces are two words, «выплата|выплаты» without them forms of one.
      if (/\s\||\|\s/.test(chain) && operands.length <= MAX_ALTERNATIVES) return operands.map((o) => (o.startsWith('(') ? o : `(${o})`)).join('|');
      if (!operands.some((o) => PHRASE.test(o) || o.startsWith('('))) return chain;
      return operands.map((o) => (o.startsWith('(') ? o : `(${o})`)).join('|');
    });
  const bare = query.replace(/(?<!\|\s*)\(([^()]*)\)(?!\s*\|)/g, (block, inner: string) => {
    const out = joined(inner.trim());
    return out !== inner.trim() && !out.replace(/\([^()]*\)/g, '').replace(/[\s|]/g, '') ? out : block;
  });
  return joined(bare);
}

/**
 * A query as people write it, made of words the index holds. Letters and digits are separate words there, one after
 * another: «305-ЭС23-2969» becomes «"305 ЭС 23 2969"», «товаров,» loses its comma, a lone dash or № is dropped.
 */
export function tidyQuery(query: string): string {
  let quoted = false;
  let depth = 0;
  const partsOf = (word: string): string[] => {
    // «*слово» is a mistake to be told about, not to be searched as «слово».
    if (/^\*|\*[\p{L}\p{N}*]/u.test(word)) return [word];
    return word.match(/(?:\p{L}+|\p{N}+)\*?/gu) ?? [];
  };
  return phraseAlternatives(query).replace(/["«»“”„()]|[^\s"«»“”„()]+/g, (token) => {
    if (token === '(' || token === ')') {
      depth += token === '(' ? 1 : -1;
      return token;
    }
    if (/["«»“”„]/.test(token)) {
      quoted = !quoted;
      return token;
    }
    const words = token.split('|').map(partsOf);
    if (words.every((p) => p.length < 2)) return words.map((p) => p[0] ?? '').join('|');
    if (quoted) return words.length === 1 ? words[0].join(' ') : token;
    const phrases = words.filter((p) => p.length).map((p) => (p.length > 1 ? `"${p.join(' ')}"` : p[0]));
    if (words.length === 1) return phrases[0];
    // «купля-продажа|мена»: alternatives of which one is a phrase; inside parentheses they cannot be nested.
    return depth > 0 ? token : phrases.map((p) => `(${p})`).join('|');
  });
}

const FULL_COURTS: [RegExp, string][] = [
  [/(?<!\p{L})высш\p{L}*\*? +арбитражн\p{L}*\*? +суд\p{L}*\*?(?!\p{L})/giu, 'ВАС'],
  [/(?<!\p{L})верховн\p{L}*\*? +суд\p{L}*\*?(?!\p{L})/giu, 'ВС'],
  [/(?<!\p{L})конституционн\p{L}*\*? +суд\p{L}*\*?(?!\p{L})/giu, 'КС'],
];
const SHORT_COURTS: [RegExp, string][] = [
  [/(?<!\p{L})ВАС(?!\p{L})/gu, 'Высш* Арбитражн* Суд*'],
  [/(?<!\p{L})ВС(?!\p{L})/gu, 'Верховн* Суд*'],
  [/(?<!\p{L})КС(?!\p{L})/gu, 'Конституционн* Суд*'],
];

/**
 * A title with the name of a supreme court, then the same title with the other form of that name: titles say
 * «Пленума ВАС РФ» but «Пленума Верховного Суда РФ», and nobody asking can know which.
 */
export function courtNames(title: string): string[] {
  const swap = (pairs: [RegExp, string][]): string => pairs.reduce((t, [re, to]) => t.replace(re, to), title);
  const other = [swap(FULL_COURTS), swap(SHORT_COURTS)].filter((t) => t !== title);
  if (!other.length) return [title];
  const all = [title, ...other];
  return [...new Set([...all, ...all.map((t) => t.replace(/(?<!\p{L})российской +федерации(?!\p{L})/giu, 'РФ'))])];
}

/** Parse `word word|alt "..."`-style input: spaces separate groups, `|` separates alternatives; quotes are dropped. */
export function parseQuery(query: string): string[][] {
  return query
    .replace(QUOTES, ' ')
    .split(/\s+/)
    .map((g) => g.split('|').map((w) => w.trim()).filter(Boolean))
    .filter((g) => g.length > 0);
}

/**
 * Words written in double quotes must stand next to each other, in order, as in the program's own search
 * («"аренда зданий" ЕНВД»). Returns [first, last] group indexes (as parseQuery numbers them) of every quoted
 * run of two or more words; an unclosed quote is ignored.
 */
export function phraseSpans(query: string): [number, number][] {
  const spans: [number, number][] = [];
  let group = 0;
  let open = -1;
  for (const token of query.replace(QUOTES, ' " ').split(/\s+/)) {
    if (token === '"') {
      if (open < 0) open = group;
      else {
        if (group - 1 > open) spans.push([open, group - 1]);
        open = -1;
      }
    } else if (token.split('|').some((w) => w.trim())) group++;
  }
  return spans;
}

/** Most alternative queries one `(…)|(…)` query may expand to. */
export const MAX_ALTERNATIVES = 16;

/**
 * Expand alternative phrases: «пикетирование (одним гражданином)|(одним лицом)» becomes
 * «пикетирование одним гражданином» and «пикетирование одним лицом». Several blocks multiply.
 * A query without parentheses is returned as it is.
 */
export function expandAlternatives(query: string): string[] {
  const units = query.match(/\([^()]*\)(?:\s*\|\s*\([^()]*\))*|[^\s()]+/g) ?? [];
  let out: string[] = [''];
  for (const u of units) {
    const options = u.startsWith('(') ? [...u.matchAll(/\(([^()]*)\)/g)].map((m) => m[1].trim()).filter(Boolean) : [u];
    out = out.flatMap((prefix) => options.map((o) => `${prefix} ${o}`.trim()));
    if (out.length > MAX_ALTERNATIVES) throw new Error(`The query expands to more than ${MAX_ALTERNATIVES} alternatives: use fewer (…)|(…) blocks`);
  }
  return out.filter(Boolean);
}

/**
 * Groups whose `|` alternatives do not look like forms of one word («гражданином|одним»): `|` binds single
 * words, so such a query is most likely meant as alternative phrases. Returns the suspicious groups as written.
 */
export function suspiciousAlternatives(groups: string[][]): string[] {
  const stem = (w: string): string => normalize(w).replace(/\*$/, '').slice(0, 3);
  return groups.filter((g) => g.length > 1 && new Set(g.map(stem)).size > 1).map((g) => g.join('|'));
}

/** Reject a query that no bank could answer, with a message for the caller. */
export function validateQuery(groups: string[][]): void {
  if (!groups.length) throw new Error('Empty query');
  for (const raw of groups.flat()) {
    const word = normalize(raw);
    const wildcard = word.endsWith('*');
    const key = encodeKey(wildcard ? word.slice(0, -1) : word);
    if (!key || key.length === 0) {
      throw new Error(`"${raw}" cannot be searched: a word is letters and digits, with \`*\` only at its end; alternatives with \`|\` inside parentheses are single words`);
    }
    if (wildcard && key.length < 2) throw new Error(`"${raw}": a wildcard needs at least 2 leading characters`);
  }
}

function normalize(word: string): string {
  return word.toUpperCase().replace(/Ё/g, 'Е');
}

export function searchBank(bank: Bank, req: SearchRequest): BankResult {
  const idx = indexOf(bank);
  const words = req.scope === 'title' ? idx.titleWords() : idx.words();
  const delta = req.scope === 'title' ? undefined : idx.delta();
  const groupForms: FormCount[][] = [];
  const groupKeys: Buffer[][] = [];
  const groupIds: IdSet[] = [];
  const postings: Map<number, number[]>[] = [];

  for (const group of req.groups) {
    const forms: FormCount[] = [];
    const keys = new Map<string, Buffer>();
    let more = false;
    for (const raw of group) {
      const word = normalize(raw);
      if (word.endsWith('*')) {
        const prefix = encodeKey(word.slice(0, -1));
        if (!prefix || prefix.length < 2) throw new Error(`"${raw}": a wildcard needs at least 2 leading characters made of letters or digits`);
        const room = word.length - 1 > SHORT_WILDCARD ? MAX_WILDCARD_DOCUMENTS : MAX_SHORT_DOCUMENTS;
        for (const index of [words, delta]) {
          const used = mostUsed(index?.keysWithPrefix(prefix, MAX_STEM_FORMS) ?? [], room);
          for (const k of used.keys) if (k.documents > 0) keys.set(decodeKey(k.key), k.key);
          more ||= used.more;
        }
      } else {
        const key = encodeKey(word);
        if (!key) throw new Error(`"${raw}": only letters and digits can be searched (hyphenated words are indexed as separate words)`);
        keys.set(word, key);
        // A word written alone (not one of several `|` alternatives) also matches its other inflected forms.
        const wordStems = req.morphology && group.length === 1 ? stems(word) : [];
        if (wordStems.length) {
          const prefix = encodeKey(wordStems[wordStems.length - 1])!;
          const accept = (k: Buffer): void => {
            if (!isWordKey(k)) return;
            const form = decodeKey(k);
            if (sameLexeme(word, form, wordStems)) keys.set(form, k);
          };
          for (const k of words.keysWithPrefix(prefix, MAX_STEM_FORMS)) accept(k.key);
          for (const k of delta?.keysWithPrefix(prefix, MAX_STEM_FORMS) ?? []) if (k.documents > 0) accept(k.key);
          if (isGenitivePlural(word, (f) => keys.has(f))) for (const form of [...keys.keys()]) if (form !== word && form.startsWith(word)) keys.delete(form);
          // A fleeting vowel: убыток → убытка, убытков → убыток.
          for (const alt of alternateStems(word, wordStems)) {
            const altPrefix = encodeKey(alt.stem);
            if (!altPrefix) continue;
            const acceptAlt = (k: Buffer): void => {
              if (!isWordKey(k)) return;
              const form = decodeKey(k);
              if (alternateForm(form, [alt])) keys.set(form, k);
            };
            for (const k of words.keysWithPrefix(altPrefix, MAX_STEM_FORMS)) acceptAlt(k.key);
            for (const k of delta?.keysWithPrefix(altPrefix, MAX_STEM_FORMS) ?? []) if (k.documents > 0) acceptAlt(k.key);
          }
        }
      }
    }
    // First pass: documents only. Positions are decoded later, for the documents that survive every condition.
    const ids = new IdSet();
    for (const [form, key] of keys) {
      const main = words.lookup(key);
      const p = delta ? delta.overlay(main, key) : main;
      forms.push({ form, documents: p.ids.length });
      for (const id of p.ids) ids.add(id);
    }
    forms.sort((a, b) => b.documents - a.documents);
    if (more && forms.length) forms[0].more = true;
    groupForms.push(forms);
    groupKeys.push([...keys.values()]);
    groupIds.push(ids);
  }

  const { hidden, nonCurrent, notInForce, dates } = idx.requisites();
  // Documents holding every group and passing the requisite and edition filters.
  const candidates: number[] = [];
  if (groupIds.length) {
    const order = groupIds.map((_, i) => i).sort((a, b) => groupIds[a].size - groupIds[b].size);
    outer: for (const id of groupIds[order[0]]) {
      if (req.filter && !req.filter.has(id)) continue;
      if (req.exclude?.has(id)) continue;
      if (hidden.has(id) || (!req.allEditions && nonCurrent.has(id))) continue;
      if (req.inForceOnly && notInForce.has(id)) continue;
      for (let g = 1; g < order.length; g++) if (!groupIds[order[g]].has(id)) continue outer;
      candidates.push(id);
    }
  } else {
    for (const id of req.filter ?? []) {
      if (req.exclude?.has(id)) continue;
      if (hidden.has(id) || (!req.allEditions && nonCurrent.has(id))) continue;
      if (req.inForceOnly && notInForce.has(id)) continue;
      candidates.push(id);
    }
  }

  const top = new TopHits(req.keep);
  const ids = req.collectIds ? new IdSet() : undefined;
  const found = (id: number, score: number, devoted = false): void => {
    ids?.add(id);
    top.add({ bank: bank.name, id, score, date: dates[id] ?? 0, ...(notInForce.has(id) ? { notInForce: true } : {}), ...(devoted ? { devoted } : {}) });
  };
  const result = (closest?: Hit[]): BankResult => ({
    bank: bank.name,
    total: top.total,
    hits: top.list(),
    recent: top.recent(),
    newestDate: top.newestDate,
    ids,
    groups: groupForms,
    deltaDocuments: delta?.documents().length ?? 0,
    withAllWords: candidates.length,
    closest,
  });

  const draft = !req.banksNamed && req.scope !== 'title' && DRAFTS.test(bank.name) && !asksForDrafts(req);
  // Only the number of documents is wanted, and words anywhere in the text need no positions to be counted.
  if (req.keep && !req.keep.best && !req.keep.newest && !req.keep.recent && req.mode === 'document' && !req.phrases?.length) {
    for (const id of candidates) found(id, 0);
    return result();
  }

  // Second pass: positions of the candidates only.
  const wanted = IdSet.of(candidates);
  const want = (id: number): boolean => wanted.has(id);
  // One group alone has no word order or distance to check: the number of its positions is all the score needs.
  if (groupKeys.length === 1 && !req.phrases?.length && !req.norms) {
    const counts = new Uint8Array(candidates.reduce((m, id) => Math.max(m, id), 0) + 1);
    const into = (id: number, n: number): void => {
      counts[id] = Math.min(MAX_COUNTED, counts[id] + n);
    };
    if (wanted.size) {
      for (const key of groupKeys[0]) {
        if (delta) delta.tallyOver(words, key, want, into);
        else words.tally(key, want, into);
      }
    }
    const amending = amendingTitles(words, req, groupKeys, wanted);
    const acts = mainActs(idx, req);
    const budgets = budgetActs(idx, req, wanted);
    for (const id of candidates) {
      let score = req.scope === 'title' ? 1 : Math.log2(1 + counts[id]);
      if (amending?.has(id)) score -= 8;
      else if (acts?.has(id)) score += 0.5;
      if (budgets?.has(id)) score *= OF_A_BUDGET;
      if (draft) score *= OF_A_DRAFT;
      found(id, score);
    }
    return result();
  }
  for (const keys of groupKeys) {
    const merged = new Map<number, number[]>();
    if (wanted.size) {
      for (const key of keys) {
        const main = words.lookup(key, true, want);
        const p = delta ? delta.overlay(main, key, want) : main;
        for (let i = 0; i < p.ids.length; i++) {
          const known = merged.get(p.ids[i]);
          merged.set(p.ids[i], known ? union(known, p.positions![i]) : p.positions![i]);
        }
      }
    }
    postings.push(merged);
  }

  const listsOf = (id: number): number[][] => postings.map((m) => m.get(id) ?? []);
  const brokenPhrase = (lists: number[][]): boolean => !!req.phrases?.some(([from, to]) => to < lists.length && !hasPhrase(lists.slice(from, to + 1)));
  let starts: Map<number, number[]> | undefined;
  let near: number[] | undefined;
  if (req.mode === 'paragraph' && postings.length > 1 && req.scope !== 'title') {
    // Words further apart than PARAGRAPH_SPAN can never match, nor a document without the quoted words together:
    // only the rest need their paragraph starts, which take longest to read.
    near = candidates.filter((id) => {
      const lists = listsOf(id);
      return smallestSpan(lists) < PARAGRAPH_SPAN && !brokenPhrase(lists);
    });
    starts = paragraphStarts(words, delta, near);
  }

  const amending = amendingTitles(words, req, groupKeys, wanted);
  const acts = mainActs(idx, req);
  const budgets = budgetActs(idx, req, wanted);
  // The title of a decision retells the whole case, and a repealed act is not what a question is about.
  const named = isCourtBank(bank.name) ? undefined : namedByTitle(idx, req, groupKeys, (id) => want(id) && !notInForce.has(id));

  const norm = req.norms && req.scope !== 'title' ? normContext(bank, idx, req, groupKeys, groupForms, wanted, dates) : undefined;
  const ranked: NormCandidate[] = [];
  const lately = packDate(new Date(Date.now() - LATELY_MS).toISOString().slice(0, 10));
  for (const id of near ?? candidates) {
    if (postings.some((m) => !m.has(id))) continue;
    const lists = listsOf(id);
    const span = lists.length > 1 && !norm ? smallestSpan(lists) : 0;
    const adjacent = lists.length > 1 && hasPhrase(lists);
    if (req.mode === 'phrase' && lists.length > 1 && !adjacent) continue;
    if (!near && brokenPhrase(lists)) continue;
    if (req.mode === 'near' && span >= req.distance) continue;
    if (starts && !sameParagraph(lists, starts.get(id) ?? [])) continue;
    if (norm) {
      ranked.push({ id, lists, inTitle: norm.inTitle(id) });
      continue;
    }
    let score = 0;
    // In a title a repeated word («О внесении… "О массовых…"») says nothing about relevance: count each group once.
    if (req.scope === 'title') score = lists.length;
    else for (const l of lists) score += Math.log2(1 + Math.min(l.length, MAX_COUNTED));
    if (adjacent) score += 4;
    else if (lists.length > 1 && span < 20) score += 2;
    if (amending?.has(id)) score -= 8;
    else if (acts?.has(id)) score += 0.5;
    if (budgets?.has(id)) score *= OF_A_BUDGET;
    if (draft) score *= OF_A_DRAFT;
    if (named?.has(id)) score += NAMED * lists.length * ((dates[id] ?? 0) >= lately ? 1 : 0.5);
    found(id, score);
  }
  if (norm) {
    const { scores, devoted } = rankNorms(ranked, norm);
    for (const [id, score] of scores) found(id, score, devoted.has(id));
  }
  // Nothing passed the word order, distance or paragraph check: the best documents that hold every word anywhere,
  // ranked as in document mode, so that the caller sees where the words are without another search.
  let closest: Hit[] | undefined;
  if (!top.total && candidates.length && postings.length > 1) {
    const nearest = new TopHits({ best: CLOSEST, newest: 0 });
    for (const id of candidates) {
      let score = 0;
      for (const m of postings) score += Math.log2(1 + Math.min(m.get(id)?.length ?? 0, MAX_COUNTED));
      nearest.add({ bank: bank.name, id, score, date: dates[id] ?? 0, ...(notInForce.has(id) ? { notInForce: true } : {}) });
    }
    closest = nearest.list();
  }
  return result(closest);
}

/** Codes and laws of the country; a decree of the Union State only outlines the laws of its members. */
const LAW_KINDS = /^(?:Кодекс|Закон|Федеральный закон|Федеральный конституционный закон|Конституция)(?!\p{L})/iu;
const HEADING_WORDS = ['СТАТЬЯ', 'ГЛАВА'];
/** «Об ответственном обращении с животными и о внесении изменений в ...» is the act itself. */
const ONLY_CHANGES = /["<]\s*(?:Об?|о)\s+(?:внесении|введении|признании|ратификации)/u;

/** What rankNorms asks of the indexes. */
function normContext(bank: Bank, idx: BankIndex, req: SearchRequest, groupKeys: Buffer[][], groupForms: FormCount[][], candidates: IdSet, dates: ArrayLike<number | undefined>): NormContext & { inTitle: (id: number) => number } {
  const inTitles = (keys: Buffer[]): IdSet => {
    const out = new IdSet();
    for (const key of keys) for (const id of idx.titleWords().lookup(key, false, (n) => candidates.has(n)).ids) out.add(id);
    return out;
  };
  const amending = inTitles(['ВНЕСЕНИИ', 'ВВЕДЕНИИ', 'ПРИЗНАНИИ', 'РАТИФИКАЦИИ'].map((w) => encodeKey(w)!));
  const laws = new IdSet();
  for (const k of idx.values('kind')) {
    if (!LAW_KINDS.test(k.value.trim())) continue;
    for (const id of k.ids) {
      if (!candidates.has(id)) continue;
      if (amending.has(id) && ONLY_CHANGES.test(bank.card(id).title ?? '')) continue;
      laws.add(id);
    }
  }
  const want = (id: number): boolean => laws.has(id);
  const headings = new Map<number, number[]>();
  for (const word of HEADING_WORDS) {
    const key = encodeKey(word)!;
    const main = idx.words().lookup(key, true, want);
    // The newest editions, those of the codes above all, are in the delta.
    const { ids, positions } = idx.delta()?.overlay(main, key, want) ?? main;
    ids.forEach((id, i) => headings.set(id, [...(headings.get(id) ?? []), ...positions![i]]));
  }
  const titled = groupKeys.map(inTitles);
  const budgets = budgetActs(idx, req, candidates);
  return {
    bank,
    spanOf: smallestSpan,
    forms: groupForms.map((g) => g.map((f) => f.form.replace(/Ё/g, 'Е'))),
    isLaw: want,
    isAmending: (id) => amending.has(id) && !laws.has(id),
    isBudget: (id) => !!budgets?.has(id),
    headings: (id) => headings.get(id),
    dates,
    inTitle: (id) => titled.reduce((n, t) => n + Number(t.has(id)), 0),
  };
}

/** What a word of the query adds when all of them stand in the title: «Что делать, если шумят соседи?» goes before books that use the words often. */
const NAMED = 3;
/** Five years: an older answer to the same question gets half of it. */
const LATELY_MS = 5 * 365 * 86_400_000;

/** Documents whose title holds every word of a text query. */
function namedByTitle(idx: BankIndex, req: SearchRequest, groupKeys: Buffer[][], want: (id: number) => boolean): IdSet | undefined {
  if (req.scope === 'title' || (req.keep && !req.keep.best)) return undefined;
  let named: IdSet | undefined;
  for (const keys of groupKeys) {
    const before = named;
    const ids = new IdSet();
    const wanted = before ? (id: number): boolean => before.has(id) : want;
    for (const key of keys) for (const id of idx.titleWords().lookup(key, false, wanted).ids) ids.add(id);
    if (!ids.size) return undefined;
    named = ids;
  }
  return named;
}

/** What is left of the score of a draft when the request does not ask for one: the act in force has the same words. */
const OF_A_DRAFT = 0.6;
const DRAFTS = /^(?:PNPA|PRJ)$/;
const asksForDrafts = (req: SearchRequest): boolean => req.groups.some((g) => g.some((w) => /^(?:ЗАКОНО)?ПРОЕКТ/.test(normalize(w))));

/** What is left of the score of a budget when the request is not about one. */
const OF_A_BUDGET = 0.2;

/** Laws on a budget and on its fulfilment: their annexes hold the words of every subject. Undefined when the request is about budgets. */
function budgetActs(idx: BankIndex, req: SearchRequest, candidates: IdSet): IdSet | undefined {
  const has = (re: RegExp): boolean => req.groups.some((g) => g.some((w) => re.test(normalize(w))));
  // "расходы области на 2027 год" is about a budget too.
  if (req.scope === 'title' || has(/^БЮДЖЕТ/) || (has(/^(?:РАСХОД|ДОХОД|ДЕФИЦИТ)/) && has(/^(?:ОБЛАСТ|ГОРОД|РЕГИОН|КРА[ЙЯЕ]|РАЙОН|ОКРУГ|МОСКВ|МУНИЦИПАЛ|ГОСУДАРСТВ|ФЕДЕРАЛЬН)/))) return undefined;
  const having = (form: string, among: (id: number) => boolean): readonly number[] | Iterable<number> => idx.titleWords().lookup(encodeKey(form)!, false, among).ids;
  const out = new IdSet();
  for (const id of having('БЮДЖЕТЕ', (id) => candidates.has(id))) out.add(id);
  const fulfilled = new IdSet();
  for (const form of ['ИСПОЛНЕНИИ', 'ИСПОЛНЕНИЮ']) for (const id of having(form, (id) => candidates.has(id))) fulfilled.add(id);
  for (const form of ['БЮДЖЕТА', 'БЮДЖЕТОВ']) for (const id of having(form, (id) => fulfilled.has(id))) out.add(id);
  return out;
}

/** Occurrences of a word beyond this many add nothing to a document's score. */
const MAX_COUNTED = 64;

/**
 * A title search for an act should put the act itself above the acts that amend it
 * («О внесении изменений в Закон "О массовых мероприятиях"»), unless the query asks for amendments:
 * the documents to lower, or undefined. A law that also amends others («Об автомобильных дорогах ... и о внесении
 * изменений в отдельные законодательные акты») has the words asked for before those: it is the act itself.
 */
function amendingTitles(words: PostingIndex, req: SearchRequest, asked: Buffer[][], candidates: IdSet): IdSet | undefined {
  if (req.scope !== 'title') return undefined;
  if (req.groups.some((g) => g.some((w) => AMENDING_STEMS.some((s) => normalize(w).startsWith(s))))) return undefined;
  const holding = (forms: string[]): IdSet => {
    const found = new IdSet();
    for (const form of forms) for (const id of words.lookup(encodeKey(form)!).ids) found.add(id);
    return found;
  };
  const approving = holding([APPROVING]);
  const approved = holding(APPROVED);
  const bringing = holding(BRINGING_IN);
  const ids = new IdSet();
  for (const form of AMENDING_FORMS) {
    for (const id of words.lookup(encodeKey(form)!).ids) if (bringing.has(id) || !approving.has(id) || !approved.has(id)) if (candidates.has(id)) ids.add(id);
  }
  if (!ids.size) return ids;
  const first = (keys: Buffer[]): Map<number, number> => {
    const out = new Map<number, number>();
    for (const key of keys) {
      const { ids: found, positions } = words.lookup(key, true, (id) => ids.has(id));
      found.forEach((id, i) => out.set(id, Math.min(out.get(id) ?? Infinity, positions![i][0] ?? Infinity)));
    }
    return out;
  };
  const amends = first(AMENDING_FORMS.map((f) => encodeKey(f)!));
  const wordsAsked = asked.map(first);
  const out = new IdSet();
  for (const id of ids) if (!wordsAsked.every((g) => (g.get(id) ?? Infinity) < (amends.get(id) ?? 0))) out.add(id);
  return out;
}

/**
 * Codes and laws, for a title search. Thousands of titles hold the same words («О защите прав потребителей») and
 * score alike; the newest come first, so that an act of 1992 would not be among those whose cards are compared.
 */
function mainActs(idx: BankIndex, req: SearchRequest): IdSet | undefined {
  if (req.scope !== 'title') return undefined;
  const ids = new IdSet();
  for (const k of idx.values('kind')) if (MAIN_KINDS.test(k.value)) for (const id of k.ids) ids.add(id);
  return ids;
}

/**
 * Paragraph starts of the given documents: "/n" and its continuations "/n1", "/n2"… concatenated.
 * The main index is read through its list directory (a few bytes per document instead of the whole 76 MB
 * chain); a document the delta index supersedes takes its starts from the delta.
 */
function paragraphStarts(words: PostingIndex, delta: DeltaIndex | undefined, ids: number[]): Map<number, number[]> {
  const starts = new Map<number, number[]>();
  if (!ids.length) return starts;
  const fromDelta = delta ? ids.filter((id) => delta.supersedes(id)) : [];
  const deltaSet = new Set(fromDelta);
  const fromMain = fromDelta.length ? ids.filter((id) => !deltaSet.has(id)) : ids;
  const wantDelta = (id: number): boolean => deltaSet.has(id);
  for (let k = 0; k <= MAX_STARTS_KEYS; k++) {
    const key = k === 0 ? PARAGRAPH_STARTS : Buffer.concat([PARAGRAPH_STARTS, Buffer.from(String(k), 'latin1')]);
    const inMain = words.directory(key).length > 0;
    const d = fromDelta.length && delta ? delta.lookup(key, true, wantDelta) : undefined;
    if (k > 0 && !inMain && !d?.ids.length && !(delta && delta.lookup(key).ids.length)) break;
    const add = (id: number, list: number[]): void => {
      const have = starts.get(id);
      starts.set(id, have ? have.concat(list) : list);
    };
    if (inMain) for (const [id, list] of words.positionsFor(key, fromMain)) add(id, list);
    if (d) for (let i = 0; i < d.ids.length; i++) add(d.ids[i], d.positions![i]);
  }
  return starts;
}

/** Build (or load from the cache folder) everything the first search of a bank would otherwise wait for. */
export function warmBank(bank: Bank): void {
  bank.documentCount();
  const idx = indexOf(bank);
  if (!idx.searchable) return;
  idx.requisites();
  void idx.titleWords().pageCount;
  void idx.delta()?.pageCount;
  idx.parties.warm();
  // Any number: the page table of the numbers is built on the way.
  idx.numberIds('1');
  const words = idx.words();
  for (let k = 0; k <= MAX_STARTS_KEYS; k++) {
    const key = k === 0 ? PARAGRAPH_STARTS : Buffer.concat([PARAGRAPH_STARTS, Buffer.from(String(k), 'latin1')]);
    if (!words.directory(key).length && k > 0) break;
  }
}

/** Of the words with a beginning the most used: by the alphabet "дет*" would end before "дети". */
function mostUsed(found: { key: Buffer; documents: number }[], room = Infinity): { keys: { key: Buffer; documents: number }[]; more: boolean } {
  const all = found.filter((k) => isWordKey(k.key)).sort((a, b) => b.documents - a.documents);
  let n = 0;
  for (let sum = 0; n < all.length && n < MAX_WILDCARD_FORMS; n++) {
    sum += all[n].documents;
    if (n && sum > room) break;
  }
  return { keys: all.slice(0, n), more: n < all.length };
}

/** Word forms in the bank's dictionary that start with `prefix`, most frequent first. */
export function expandPrefix(bank: Bank, prefix: string, limit: number): FormCount[] {
  const key = encodeKey(normalize(prefix));
  if (!key || key.length < 2) throw new Error('Give at least 2 leading letters or digits');
  return mostUsed(indexOf(bank).words().keysWithPrefix(key, MAX_STEM_FORMS))
    .keys.slice(0, limit)
    .map((k) => ({ form: decodeKey(k.key), documents: k.documents }));
}

function union(a: number[], b: number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] < b[j]) out.push(a[i++]);
    else if (a[i] > b[j]) out.push(b[j++]);
    else {
      out.push(a[i++]);
      j++;
    }
  }
  while (i < a.length) out.push(a[i++]);
  while (j < b.length) out.push(b[j++]);
  return out;
}

/** True when some position p has group k at p + k for every k (the groups form a phrase in order). */
function hasPhrase(lists: number[][]): boolean {
  // All lists ascend, so one pass over each is enough.
  const at = lists.map(() => 0);
  outer: for (const p of lists[0]) {
    for (let k = 1; k < lists.length; k++) {
      const list = lists[k];
      while (at[k] < list.length && list[at[k]] < p + k) at[k]++;
      if (at[k] === list.length) return false;
      if (list[at[k]] !== p + k) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * True when one paragraph holds a position from every list, with all of them closer than PARAGRAPH_SPAN words.
 * `starts` are the ascending first positions of the paragraphs.
 */
function sameParagraph(lists: number[][], starts: number[]): boolean {
  const paragraphOf = (p: number): number => {
    let lo = 0;
    let hi = starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] <= p) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const byParagraph = lists.map((l) => {
    const m = new Map<number, number[]>();
    for (const p of l) {
      const n = paragraphOf(p);
      const known = m.get(n);
      if (known) known.push(p);
      else m.set(n, [p]);
    }
    return m;
  });
  const smallest = byParagraph.reduce((x, y) => (y.size < x.size ? y : x));
  for (const n of smallest.keys()) {
    const inside: number[][] = [];
    for (const m of byParagraph) {
      const l = m.get(n);
      if (!l) break;
      inside.push(l);
    }
    if (inside.length === lists.length && smallestSpan(inside) < PARAGRAPH_SPAN) return true;
  }
  return false;
}

/** Smallest (max - min) over choices of one position from every list. */
function smallestSpan(lists: number[][]): number {
  const at = lists.map(() => 0);
  let best = Infinity;
  for (;;) {
    let lo = Infinity;
    let hi = -Infinity;
    let loList = 0;
    for (let k = 0; k < lists.length; k++) {
      const v = lists[k][at[k]];
      if (v < lo) {
        lo = v;
        loList = k;
      }
      if (v > hi) hi = v;
    }
    if (hi - lo < best) best = hi - lo;
    if (++at[loList] >= lists[loList].length) return best;
  }
}

/** One word is a term, not a question. */
const QUESTION_WORDS = 2;

/**
 * Whether a query may be a question in everyday words: several words, none with a star or alternatives. Someone who
 * writes those knows the wording that is looked for.
 */
export function everydayWords(query: string): boolean {
  if (/[|*()]/.test(query)) return false;
  return (query.match(/\p{L}{4,}/gu) ?? []).length >= QUESTION_WORDS;
}
