import * as path from 'node:path';
import * as fs from 'node:fs';
import { DataFile } from '../format/file.js';
import { Directory } from '../format/directory.js';
import { DOC_BLOCK, inflate, parseCardFields, picturesOf, textPieces, textStreams } from '../format/document.js';
import { dateField, datesField, unpackDate } from '../format/dates.js';

const cp866 = new TextDecoder('ibm866');

/** Card field ids established so far (DT1). */
const F = {
  notes: 3,
  statusReason: 43,
  status: 56,
  authority: 4,
  kind: 5,
  date: 6,
  number: 7,
  title: 9,
  publication: 10,
  topics: 12,
  editionDate: 17,
  firstEdition: 19,
  registrationDate: 40,
  registrationNumber: 41,
  editionFrom: 67,
  editionTo: 97,
} as const;

/**
 * Court practice (ACN, APV, KSOJ...) and Belarus articles (BEARB) use another layout: no field 6,
 * the kind in 4, numbers in 5, the date in 10, publication in 14, the court or author in 64.
 * Court decisions add the first-instance court (33) and date (66) and the judges (39, "court_name").
 */
const P = { kind: 4, number: 5, date: 10, publication: 14, firstInstanceCourt: 33, judges: 39, author: 64, firstInstanceDate: 66 } as const;
/** Federal acts name the authority in 84, federal reference material in 64; Belarus acts in 4. */
const AUTHORITY_FALLBACK = [84, 64];
/** Federal reference material (IPNK, FKBS, GRXXIII): no field 6, a date in 12 (where Belarus keeps topics). */
const MATERIAL_DATE = 12;

type Layout = 'act' | 'practice' | 'material';

/** A short value that decodes as a packed date. */
function isDate(v: Buffer | undefined): boolean {
  return !!v && !(v.length % 2) && dateField(v) !== null && (v.length <= 4 || datesField(v).length === v.length / 2);
}

function layoutOf(f: Map<number, Buffer>): Layout {
  if (f.has(F.date)) return 'act';
  if (isDate(f.get(P.date))) return 'practice';
  if (isDate(f.get(MATERIAL_DATE))) return 'material';
  return 'act';
}

/** "Court_Full name" -> "Court"; the middle dots around "· КонсультантПлюс ·" go. */
function names(v: Buffer | undefined): string[] {
  return strings(v).map((s) => s.split('_')[0].replace(/^[\s·]+|[\s·]+$/g, '')).filter(Boolean);
}

/** "Open-ended" marker the database stores as the end date of the current edition. */
const FOREVER = '2035-12-31';

export interface Card {
  bank: string;
  id: number;
  title: string;
  kind: string[];
  authority: string[];
  date: string | null;
  /** Every date of the act: a joint act has one per authority. */
  dates: string[];
  number: string[];
  registrationDate: string | null;
  registrationNumber: string | null;
  /** Date of the amending act that produced this edition, when the card states it. */
  editionDate: string | null;
  editionFrom: string | null;
  editionTo: string | null;
  /** Id of the first document in the chain of editions, when this is a later edition. */
  firstEdition: number | null;
  topics: string[];
  notes: string;
  /** Code of the status, finer than the one the index has: 1 repealed, 2 in force, 3 not yet, 33, 37, 61 (see STATUS_WORDS). */
  statusCode: number | null;
  /** Which act or court took the force away, in the words of the editors. */
  statusReason: string;
  publication: string;
  hasText: boolean;
  /** Court practice: the database's own digest of the case, when the card has one. */
  caseSummary: CaseSummary | null;
}

/** Digest of a court case kept in the card of federal court practice (fields 256..266). */
export interface CaseSummary {
  /** Judges of the court that took this decision. */
  judges: string[];
  /** The court of first instance and the date of its decision, when the card names them. */
  firstInstance: { court: string | null; date: string | null } | null;
  /** "ООО ... (Истец)", one per participant. */
  parties: string[];
  /** "ИНН ... (Ответчик)", one per participant that has one. */
  inn: string[];
  /** Section title (Предмет спора, Доводы истца, Выводы суда, Сумма иска...) -> its points. */
  sections: Record<string, string[]>;
}

/** Fields 256 and 257 list participants; 258.. are titled sections (title first, then points). */
const CASE_INN = 256;
const CASE_PARTIES = 257;
const CASE_SECTIONS_FROM = 258;
const CASE_SECTIONS_TO = 299;

export interface TextPage {
  totalParagraphs: number;
  totalChars: number;
  from: number;
  /** Index of the first paragraph not returned, or null when the document end was reached. */
  next: number | null;
  paragraphs: string[];
}

/** The case digest of a court-practice card, or null for any other card. */
function caseSummary(f: Map<number, Buffer>): CaseSummary | null {
  // "(Любой)" repeats every participant under a catch-all role; ">>>" ends a point that links into the text.
  const people = (v: Buffer | undefined): string[] => strings(v).filter((s) => !/\(Любой\)$/.test(s));
  const point = (s: string): string => s.replace(/\s*>>>\s*$/, '');
  const sections: Record<string, string[]> = {};
  for (let k = CASE_SECTIONS_FROM; k <= CASE_SECTIONS_TO; k++) {
    const [title, ...points] = strings(f.get(k));
    if (title && points.length) sections[title] = points.map(point).filter(Boolean);
  }
  const parties = people(f.get(CASE_PARTIES));
  const inn = people(f.get(CASE_INN));
  const judges = strings(f.get(P.judges)).map((s) => s.slice(s.indexOf('_') + 1).trim()).filter(Boolean);
  const court = names(f.get(P.firstInstanceCourt))[0] ?? null;
  const date = dateField(f.get(P.firstInstanceDate));
  const firstInstance = court || date ? { court, date } : null;
  if (!parties.length && !inn.length && !Object.keys(sections).length && !judges.length && !firstInstance) return null;
  return { judges, firstInstance, parties, inn, sections };
}

function strings(v: Buffer | undefined): string[] {
  if (!v) return [];
  return cp866
    .decode(v)
    .split('\0')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** CP866 control positions that the database uses as printable glyphs. */
function cleanParagraph(s: string): string {
  return s
    .replace(/\x15/g, '§')
    .replace(/\x14/g, '¶')
    .replace(/[\x01-\x1f]/g, ' ')
    // trimEnd, not /\s+$/: the regex backtracks over every run of spaces and was a fifth of a search's time.
    .trimEnd();
}

/** Cards kept unpacked per bank: an answer asks for the same card several times. */
const CARDS_KEPT = 64;
/** Characters of decoded text kept per bank (about 2 bytes each in memory). */
const TEXT_CACHE_CHARS = 16_000_000;

interface DecodedText {
  paragraphs: string[];
  skipped: number;
  chars: number;
}

interface Loaded {
  stamp: string;
  cards: Directory;
  texts: Directory;
}

export class Bank {
  readonly dir: string;
  private readonly dt1: DataFile;
  private readonly dt2: DataFile;
  private loaded: Loaded | undefined;
  /** Recently decoded documents, least recently used first. */
  private readonly texts = new Map<string, DecodedText>();
  private textChars = 0;
  private readonly cardsKept = new Map<number, Map<number, Buffer>>();
  /** Leading empty paragraphs of documents read through paragraphStream() (no full decode needed for links). */
  private readonly skippedOf = new Map<string, number>();

  constructor(
    readonly baseDir: string,
    readonly name: string,
  ) {
    this.dir = path.join(baseDir, name);
    this.dt1 = new DataFile(this.file('DT1'));
    this.dt2 = new DataFile(this.file('DT2'));
  }

  file(ext: string): string {
    return path.join(this.dir, `${this.name}.${ext}`);
  }

  hasFile(ext: string): boolean {
    return fs.existsSync(this.file(ext));
  }

  /** True when both the card and the text files are present. */
  get readable(): boolean {
    return this.dt1.exists() && this.dt2.exists();
  }

  /** Date the bank's content is current as of (from the HDT file), or null. */
  snapshotDate(): string | null {
    try {
      const b = fs.readFileSync(this.file('HDT'));
      return b.length >= 54 ? unpackDate(b.readUInt16LE(52)) : null;
    } catch {
      return null;
    }
  }

  /** Directories are cached and rebuilt when either file changes on disk (database update). */
  private state(): Loaded {
    const stamp = `${this.dt1.stamp()}|${this.dt2.stamp()}`;
    if (!this.loaded || this.loaded.stamp !== stamp) {
      this.dt1.close();
      this.dt2.close();
      this.loaded = { stamp, cards: Directory.load(this.dt1), texts: Directory.load(this.dt2) };
      this.texts.clear();
      this.cardsKept.clear();
      this.textChars = 0;
      this.skippedOf.clear();
    }
    return this.loaded;
  }

  /** Changes when the files of the bank do. */
  get version(): string {
    return this.state().stamp;
  }

  /** Null when the bank can be read; otherwise why not (missing or truncated files). */
  problem(): string | null {
    if (!this.dt1.exists()) return 'card file (DT1) is missing';
    if (!this.dt2.exists()) return 'text file (DT2) is missing';
    try {
      this.state();
      return null;
    } catch (e) {
      return `files are incomplete or damaged: ${(e as Error).message}`;
    }
  }

  documentCount(): number {
    return this.state().cards.count();
  }

  ids(): Generator<number> {
    return this.state().cards.ids();
  }

  has(id: number): boolean {
    return this.state().cards.has(id);
  }

  private block(file: DataFile, dir: Directory, id: number): Buffer {
    const loc = dir.locate(id);
    if (!loc) throw new Error(`${this.name}: document ${id} not found`);
    const buf = file.read(loc.offset, loc.size);
    if (buf.readUInt16LE(0) !== DOC_BLOCK || buf.readUInt32LE(2) !== loc.size) {
      throw new Error(`${this.name}: document ${id} block is damaged`);
    }
    return buf;
  }

  cardFields(id: number): Map<number, Buffer> {
    const st = this.state();
    let fields = this.cardsKept.get(id);
    if (fields) this.cardsKept.delete(id);
    else fields = parseCardFields(this.block(this.dt1, st.cards, id));
    this.cardsKept.set(id, fields);
    if (this.cardsKept.size > CARDS_KEPT) this.cardsKept.delete(this.cardsKept.keys().next().value!);
    return fields;
  }

  card(id: number): Card {
    const st = this.state();
    const f = this.cardFields(id);
    const first = f.get(F.firstEdition);
    // A 4-byte value here is a different encoding seen on current editions; only the 2-byte form is a date.
    const to = dateField(f.get(F.editionTo));
    const layout = layoutOf(f);
    const practice = layout === 'practice';
    // Belarus acts keep the authority in 4; federal ones in 84 or 64.
    let authority = practice ? names(f.get(P.author)) : layout === 'act' ? names(f.get(F.authority)) : [];
    for (const k of AUTHORITY_FALLBACK) if (!authority.length && !practice) authority = names(f.get(k));
    const dateValue = f.get(practice ? P.date : layout === 'material' ? MATERIAL_DATE : F.date);
    const date = dateField(dateValue);
    return {
      bank: this.name,
      id,
      title: strings(f.get(F.title)).join(' '),
      kind: strings(f.get(practice ? P.kind : F.kind)),
      authority,
      date,
      // A court decision may carry a second date (the operative part); only acts list one date per authority.
      dates: practice ? (date ? [date] : []) : datesField(dateValue),
      number: strings(f.get(practice ? P.number : F.number)),
      registrationDate: dateField(f.get(F.registrationDate)),
      registrationNumber: strings(f.get(F.registrationNumber))[0] ?? null,
      editionDate: dateField(f.get(F.editionDate)),
      editionFrom: dateField(f.get(F.editionFrom)),
      editionTo: to === FOREVER ? null : to,
      firstEdition: first?.length === 4 ? first.readUInt32LE(0) : null,
      topics: layout === 'material' ? [] : strings(f.get(F.topics)),
      notes: strings(f.get(F.notes)).join('\n'),
      statusCode: f.get(F.status)?.length === 2 ? f.get(F.status)!.readUInt16LE(0) : null,
      statusReason: strings(f.get(F.statusReason)).join(' ').trim(),
      publication: practice ? strings(f.get(P.publication)).join('\n') : isDate(f.get(F.publication)) ? '' : strings(f.get(F.publication)).join('\n'),
      hasText: st.texts.has(id),
      caseSummary: practice ? caseSummary(f) : null,
    };
  }

  private cachedText(id: number): DecodedText | undefined {
    const st = this.state();
    const key = `${st.stamp}#${id}`;
    const hit = this.texts.get(key);
    if (hit) {
      // Most recently used goes last.
      this.texts.delete(key);
      this.texts.set(key, hit);
    }
    return hit;
  }

  /** Pictures that stand in the text, most of them formulas (src/index/formulas.ts). */
  pictures(id: number): (() => Buffer)[] {
    return picturesOf(this.block(this.dt2, this.state().texts, id));
  }

  /** Whole document as paragraphs (empty separator lines preserved as ''). */
  paragraphs(id: number): string[] {
    const cached = this.cachedText(id);
    if (cached) return cached.paragraphs;
    const st = this.state();
    const key = `${st.stamp}#${id}`;
    const raw = Buffer.concat(textStreams(this.block(this.dt2, st.texts, id)));
    const paragraphs = cp866.decode(raw).split('\0').map(cleanParagraph);
    let skipped = 0;
    while (skipped < paragraphs.length && !paragraphs[skipped]) skipped++;
    paragraphs.splice(0, skipped);
    while (paragraphs.length && !paragraphs[paragraphs.length - 1]) paragraphs.pop();
    const chars = paragraphs.reduce((n, p) => n + p.length, 0);
    this.texts.set(key, { paragraphs, skipped, chars });
    this.textChars += chars;
    // Keep the most recent documents up to a character budget (the newest one always stays).
    for (const [k, t] of this.texts) {
      if (this.textChars <= TEXT_CACHE_CHARS || k === key) break;
      this.texts.delete(k);
      this.textChars -= t.chars;
    }
    return paragraphs;
  }

  /**
   * The document's paragraphs in order, decoding its compressed pieces only as far as the caller reads:
   * a snippet is usually found in the first few percent of a long act. Indexes match paragraphs()
   * (leading empty paragraphs are dropped the same way); trailing empty ones may follow.
   */
  *paragraphStream(id: number): Generator<string> {
    const cached = this.cachedText(id);
    if (cached) {
      yield* cached.paragraphs;
      return;
    }
    const st = this.state();
    const pieces = textPieces(this.block(this.dt2, st.texts, id));
    const key = `${st.stamp}#${id}`;
    let carry = '';
    let started = false;
    let skipped = 0;
    for (const piece of pieces) {
      const parts = (carry + cp866.decode(inflate(piece))).split('\0');
      carry = parts.pop()!;
      for (const raw of parts) {
        const p = cleanParagraph(raw);
        if (!started && !p) {
          skipped++;
          continue;
        }
        if (!started) this.rememberSkipped(key, skipped);
        started = true;
        yield p;
      }
    }
    const last = cleanParagraph(carry);
    if (!started && last) this.rememberSkipped(key, skipped);
    if (started || last) yield last;
  }

  private rememberSkipped(key: string, skipped: number): void {
    this.skippedOf.set(key, skipped);
    if (this.skippedOf.size > 4096) this.skippedOf.delete(this.skippedOf.keys().next().value!);
  }

  /**
   * Number of leading empty paragraphs that paragraphs() drops for this document.
   * Position of a paragraph in the stored text = its index in paragraphs() + this value.
   */
  leadingSkipped(id: number): number {
    const known = this.skippedOf.get(`${this.state().stamp}#${id}`);
    if (known !== undefined) return known;
    this.paragraphs(id);
    return this.cachedText(id)!.skipped;
  }

  /** A window of the document starting at paragraph `from`, limited by character budget. */
  page(id: number, from = 0, maxChars = 20000): TextPage {
    const all = this.paragraphs(id);
    const out: string[] = [];
    let used = 0;
    let i = Math.max(0, from);
    for (; i < all.length; i++) {
      const p = all[i];
      if (out.length && used + p.length > maxChars) break;
      out.push(p.length > maxChars ? p.slice(0, maxChars) + ' …[paragraph truncated]' : p);
      used += p.length + 1;
    }
    return {
      totalParagraphs: all.length,
      totalChars: all.reduce((n, p) => n + p.length + 1, 0),
      from: Math.max(0, from),
      next: i < all.length ? i : null,
      paragraphs: out,
    };
  }

  /**
   * Paragraphs of one document holding every needle (case-insensitive). A table cell is a paragraph of its own (the row "1.7. индивидуального
   * предпринимателя" and its rate "0,5 базовой величины" are two), so two neighbouring paragraphs that hold
   * the needles only together are a hit as well, marked with `through` = the second paragraph.
   */
  grep(id: number, needles: (string | ((paragraph: string) => boolean))[], limit = 20, context = 0, from = 0): { index: number; through?: number; text: string }[] {
    const all = this.paragraphs(id);
    const tests = needles.map((n) => (typeof n === 'string' ? ((low) => (p: string) => p.toLowerCase().includes(low))(n.toLowerCase()) : n));
    const has = (i: number) => {
      return tests.map((t) => t(all[i]));
    };
    const hits: { index: number; through?: number; text: string }[] = [];
    let next = from < all.length ? has(from) : [];
    for (let i = from; i < all.length && hits.length < limit; i++) {
      const here = next;
      next = i + 1 < all.length ? has(i + 1) : [];
      let last = i;
      if (!here.every(Boolean)) {
        // Only a pair that needs both paragraphs; a paragraph matching alone is reported on its own.
        if (needles.length < 2 || !next.length || next.every(Boolean) || !here.some(Boolean)) continue;
        if (!here.every((h, k) => h || next[k])) continue;
        last = i + 1;
      }
      const a = Math.max(0, i - context);
      const b = Math.min(all.length, last + context + 1);
      hits.push(last === i ? { index: i, text: all.slice(a, b).join('\n') } : { index: i, through: last, text: all.slice(a, b).join('\n') });
    }
    return hits;
  }

  close(): void {
    this.dt1.close();
    this.dt2.close();
  }
}
