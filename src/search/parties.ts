import type { DataFile } from '../format/file.js';
import { decodeKey, encodeKey } from '../index/keys.js';
import { PostingIndex } from '../index/postings.js';
import { readSections } from '../index/sections.js';
import { StringSection } from '../index/strindex.js';
import { loadBlob, saveBlob } from '../index/tablecache.js';

/** Participants of court cases, one value per name and role: "ООО "АГРОПРОМГАЗ" (Ответчик)", and again with "(Любой)". */
const F_PARTIES = 257;
/** "ИНН 3328472472" or "ОГРН 1027809242933", without and with the role: "ИНН 1310188611 (Любой)". */
const F_CODES = [203, 256];
/** Added to a field number to name its page tables in the cache: values, and the words of the values. */
const VALUES_TAG = 0x10000;
const WORDS_TAG = 0x20000;
const ORDINALS = 'partyord';
/** Forms of a name word followed for a trailing `*`. */
const MAX_WILDCARD_FORMS = 500;

/** Legal forms: one company is written now "ООО", now in full, now without any, so they are not looked up. */
const LEGAL_FORMS =
  /(?<![0-9A-ZА-ЯЁ])(ОБЩЕСТВ[ОА] С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ|(((НЕ)?ПУБЛИЧНО|ОТКРЫТО|ЗАКРЫТО)[ЕГОМУ]+ )?АКЦИОНЕРНО[ЕГОМУ]+ ОБЩЕСТВ[ОАУ]|ИНДИВИДУАЛЬН[А-Я]+ ПРЕДПРИНИМАТЕЛ[А-Я]+|ООО|ОАО|ЗАО|ПАО|НАО|АО|ИП)(?![0-9A-ZА-ЯЁ])/g;

/** Words as the index cuts them: digits, Latin and Cyrillic letters apart ("N5" is "N" and "5"). */
function split(upper: string): string[] {
  return upper.match(/(?:[0-9]+|[A-Z]+|[А-ЯЁ]+)\*?/g) ?? [];
}

/** What a `party` condition asks for: a taxpayer or registration number, or words of a name. */
export type PartyQuery = { code: string; role?: string } | { words: string[] };

export function parseParty(text: string): PartyQuery {
  const up = text.toUpperCase().replace(/\s+/g, ' ').trim();
  // "7708503727 истец", as the cards write it: "ИНН 7708503727 (Истец)".
  const withRole = /^(?:ИНН|ОГРН(?:ИП)?)?[\s:N№]*(\d{10}|\d{12}|\d{13}|\d{15}) *[(,]? *([А-ЯЁ]{4,}(?: [А-ЯЁ]+)*)\)?$/.exec(up);
  if (withRole) return { code: `${withRole[1].length === 10 || withRole[1].length === 12 ? 'ИНН' : 'ОГРН'} ${withRole[1]}`, role: withRole[2] };
  const digits = /^(?:ИНН|ОГРН(?:ИП)?)?[\s:N№]*(\d+)$/.exec(up)?.[1];
  if (digits) {
    if (digits.length === 10 || digits.length === 12) return { code: `ИНН ${digits}` };
    if (digits.length === 13 || digits.length === 15) return { code: `ОГРН ${digits}` };
    throw new Error(`party "${text}": an ИНН has 10 or 12 digits, an ОГРН 13 or 15`);
  }
  const named = split(up.replace(LEGAL_FORMS, ' '));
  // A name of a legal form and nothing else is looked up as written.
  const words = [...new Set(named.length ? named : split(up))];
  if (!words.length) throw new Error(`party "${text}": give a name, an ИНН or an ОГРН`);
  for (const w of words) if (w.endsWith('*') && w.length < 3) throw new Error(`party "${w}": * needs at least 2 characters before it`);
  return { words };
}

/** Roles of the participants as the database writes them, folded. */
export const ROLES = ['ИСТЕЦ', 'ОТВЕТЧИК', 'ТРЕТЬЕ ЛИЦО', 'ЗАЯВИТЕЛЬ', 'ДОЛЖНИК', 'КРЕДИТОР'];

/** All the words of the role: the index writes the space of "третье лицо" in its own way. */
const hasRole = (text: string, role: string): boolean => role.split(' ').every((w) => text.includes(w));

/** Whether a participant as the card writes it ("ООО ... (Истец)", "ИНН ... (Истец)") is the one asked for. */
export function isParty(value: string, q: PartyQuery): boolean {
  const up = value.toUpperCase();
  if ('code' in q) return q.role ? up.startsWith(`${q.code} `) && hasRole(up, q.role) : up === q.code || up.startsWith(`${q.code} `);
  const has = split(up.replace(/Ё/g, 'Е'));
  return q.words.every((w) => {
    const word = w.replace(/Ё/g, 'Е');
    return word.endsWith('*') ? has.some((h) => h.startsWith(word.slice(0, -1))) : has.includes(word);
  });
}

/**
 * Participants of the cases of one bank, from its requisites index (NX1).
 *
 * After the names the index lists their words, each with the ordinals (from 1) of the names holding it, counting
 * different names in key order. A search goes word -> names -> documents. The first ordinal of every page of names is
 * not stored in the index: it is counted once and kept in the cache folder.
 */
export class PartyIndex {
  private names: { stamp: string; values: StringSection; words: PostingIndex; firstOrdinal: Uint32Array } | undefined;
  private readonly codes = new Map<number, StringSection>();

  constructor(private readonly nx1: DataFile) {}

  /** Documents with this participant; empty in a bank that does not list participants. */
  find(q: PartyQuery): Set<number> {
    return 'code' in q ? this.byCode(q.code, q.role) : this.byName(q.words);
  }

  private byCode(code: string, role?: string): Set<number> {
    const [name, digits] = code.split(' ');
    const key = Buffer.concat([encodeKey(name)!, Buffer.from(' '), encodeKey(digits)!]);
    const high = Buffer.concat([key, Buffer.from([0x20, 0xff])]);
    const ids = new Set<number>();
    for (const field of F_CODES) {
      const section = this.section(field);
      if (!section) continue;
      for (const e of section.range(key, high)) {
        // The role is in small letters: each is its capital plus one.
        if (role && !hasRole(decodeKey(Buffer.from(e.key.subarray(key.length).map((b) => (b >= 0x80 ? b & 0xfe : b)))), role)) continue;
        if (e.key.length === key.length || e.key[key.length] === 0x20) for (const id of e.ids) ids.add(id);
      }
    }
    return ids;
  }

  private byName(words: string[]): Set<number> {
    const ids = new Set<number>();
    const names = this.open();
    if (!names) return ids;
    let ordinals: Set<number> | undefined;
    // The longest word first: it is the rarest as a rule, and with nothing left the others need not be read.
    for (const word of [...words].sort((a, b) => b.length - a.length)) {
      const found = new Set<number>();
      for (const key of this.wordKeys(names.words, word)) {
        for (const n of names.words.lookup(key).ids) if (!ordinals || ordinals.has(n)) found.add(n);
      }
      ordinals = found;
      if (!found.size) return ids;
    }
    const wanted = [...ordinals!].sort((a, b) => a - b);
    const { firstOrdinal, values } = names;
    let page = 0;
    for (let k = 0; k < wanted.length; ) {
      while (page + 1 < firstOrdinal.length && firstOrdinal[page + 1] <= wanted[k]) page++;
      const next = page + 1 < firstOrdinal.length ? firstOrdinal[page + 1] : Infinity;
      const here = new Set<number>();
      for (; k < wanted.length && wanted[k] < next; k++) here.add(wanted[k]);
      // The list of a name can start on earlier pages (same ordinal) and, being the least key, run on to later ones.
      let from = page;
      while (from > 0 && firstOrdinal[from] === firstOrdinal[page] && here.has(firstOrdinal[page]) && this.startsBefore(names, from)) from--;
      for (let p = from; p <= page; p++) {
        for (const e of numbered(values.page(p), firstOrdinal[p])) if (here.has(e.ordinal)) for (const id of e.ids) ids.add(id);
      }
    }
    return ids;
  }

  /** Whether the least name of page `n` is also the greatest of the page before. */
  private startsBefore(names: { values: StringSection; firstOrdinal: Uint32Array }, n: number): boolean {
    const least = names.values.page(n).at(-1)!.key;
    return names.values.page(n - 1)[0].key.equals(least);
  }

  private *wordKeys(index: PostingIndex, word: string): Generator<Buffer> {
    if (word.endsWith('*')) {
      for (const k of index.keysWithPrefix(encodeKey(word.slice(0, -1))!, MAX_WILDCARD_FORMS)) yield k.key;
      return;
    }
    // Names are written with Ё or Е at will: try both at every such letter (a word has one or two).
    let forms = [''];
    for (const ch of word) forms = forms.flatMap((f) => (/[ЕЁ]/.test(ch) && word.length < 20 ? [`${f}Е`, `${f}Ё`] : [f + ch])).slice(0, 64);
    for (const f of forms) yield encodeKey(f)!;
  }

  private section(field: number): StringSection | undefined {
    const s = readSections(this.nx1).find((x) => x.field === field);
    if (!s) return undefined;
    let section = this.codes.get(field);
    if (section?.start !== s.start || section.end !== s.end) {
      this.codes.set(field, (section = new StringSection(this.nx1, s.start, s.end, VALUES_TAG + field)));
    }
    return section;
  }

  private open(): typeof this.names {
    const stamp = this.nx1.stamp();
    if (this.names?.stamp === stamp) return this.names;
    this.names = undefined;
    const values = this.section(F_PARTIES);
    if (!values || !values.pageCount) return undefined;
    const area = { field: F_PARTIES, pointer: 0, start: values.valuesEnd(), end: values.end };
    const words = new PostingIndex(this.nx1, WORDS_TAG + F_PARTIES, area);
    const stored = loadBlob(this.nx1.path, ORDINALS, stamp);
    let firstOrdinal: Uint32Array;
    if (stored && stored.length === values.pageCount * 4) {
      firstOrdinal = Uint32Array.from({ length: values.pageCount }, (_, k) => stored.readUInt32LE(k * 4));
    } else {
      firstOrdinal = countOrdinals(values);
      const blob = Buffer.alloc(firstOrdinal.length * 4);
      firstOrdinal.forEach((n, k) => blob.writeUInt32LE(n, k * 4));
      saveBlob(this.nx1.path, ORDINALS, stamp, blob);
    }
    return (this.names = { stamp, values, words, firstOrdinal });
  }

  /** Reads (or builds) the tables a search needs. */
  warm(): void {
    void this.open()?.words.pageCount;
  }
}

/** Ordinal of the least name of every page. */
function countOrdinals(values: StringSection): Uint32Array {
  const out = new Uint32Array(values.pageCount);
  let last = 0;
  let greatest: Buffer | undefined;
  for (let p = 0; p < out.length; p++) {
    const page = values.page(p);
    const first = greatest?.equals(page.at(-1)!.key) ? last : last + 1;
    out[p] = first;
    for (const e of numbered(page, first)) last = e.ordinal;
    greatest = Buffer.from(page[0].key);
  }
  return out;
}

/** Entries of a page from the least key up, with their ordinals; entries of one name (a long list) share one. */
function* numbered(page: { key: Buffer; ids: number[] }[], first: number): Generator<{ ordinal: number; ids: number[] }> {
  let ordinal = first;
  for (let k = page.length - 1; k >= 0; k--) {
    if (k < page.length - 1 && !page[k].key.equals(page[k + 1].key)) ordinal++;
    yield { ordinal, ids: page[k].ids };
  }
}
