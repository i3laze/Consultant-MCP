/**
 * What people call an act or an article ("пдд", "тк еаэс", "491", "ст 81 тк рф"): SYSTEM\SM3.CFG, next to the BASE folder.
 *
 * A short binary header, then every byte XOR 0xba: CP1251 JSON
 *   {"SM":[{"HINT":act of an article,"LINK":name,"REFS":[{"LAW":[[id of the first edition, paragraph label or 0]]}],"SYNS":[{"P":phrase,"W":weight}]}]}
 * A phrase is in small letters with spaces for punctuation ("N" excepted) and stands once in the file.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface NamedAct {
  bank: string;
  /** Id of the first edition. */
  id: number;
  /** Label of the paragraph of an article or chapter; 0 = the whole act. */
  label: number;
  name: string;
}

export type ActNames = Map<string, NamedAct>;

const KEY = 0xba;

/** The spelling of a phrase in the file, but for the case and ё. */
export function phraseOf(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е').replace(/№/g, ' n ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function parseActNames(b: Buffer): ActNames {
  const plain = Buffer.from(b);
  for (let i = 0; i < plain.length; i++) plain[i] ^= KEY;
  const start = plain.indexOf('{"SM":');
  if (start < 0) throw new Error('no list of names');
  const { SM } = JSON.parse(new TextDecoder('windows-1251').decode(plain.subarray(start))) as {
    SM: { LINK: string; REFS: Record<string, [number, number][]>[]; SYNS: { P: string }[] }[];
  };
  const names: ActNames = new Map();
  for (const { LINK, REFS, SYNS } of SM) {
    const [bank, places] = Object.entries(REFS[0] ?? {})[0] ?? [];
    if (!bank || !places?.length) continue;
    const act = { bank, id: places[0][0], label: places[0][1], name: LINK };
    for (const { P } of SYNS) {
      const phrase = phraseOf(P);
      if (!names.has(phrase)) names.set(phrase, act);
    }
  }
  return names;
}

/** "жк рф", "конституция": the file may lead to the part of the act that is read most; the name is that of the whole act. */
const WHOLE_ACT = /^(?:конституция|\S+(?: \S+)? кодекс|[а-я]{1,4}к(?=(?: рф)$))(?: рф| россии)?$/;

/** The act or article a query is the name of, whole: "статья 81 тк" is written "ст 81 тк рф" in the file. */
export function actNamed(names: ActNames, text: string): NamedAct | undefined {
  // Operators of the search make it no name.
  if (/[*|]/.test(text)) return undefined;
  const phrase = phraseOf(text);
  if (!phrase) return undefined;
  const short = phrase.replace(/(?<!\p{L})российской федерации(?!\p{L})/u, 'рф').replace(/^стать[яиюе] (?=\d)/, 'ст ');
  for (const p of [phrase, short, `${short} рф`, short.replace(/ рф$/, '')]) {
    const act = names.get(p);
    if (act) return act.label && WHOLE_ACT.test(short) ? { ...act, label: 0 } : act;
  }
  return undefined;
}

const loaded = new Map<string, { stamp: string; names: ActNames | undefined }>();

/** The names of the installation whose BASE folder is `baseDir`; undefined when it has none that can be read. */
export function actNamesOf(baseDir: string): ActNames | undefined {
  const file = path.join(path.dirname(baseDir), 'SYSTEM', 'SM3.CFG');
  let stamp = '';
  try {
    const st = fs.statSync(file);
    stamp = `${st.size}:${st.mtimeMs}`;
  } catch {
    return undefined;
  }
  const known = loaded.get(file);
  if (known?.stamp === stamp) return known.names;
  let names: ActNames | undefined;
  try {
    names = parseActNames(fs.readFileSync(file));
  } catch (e) {
    process.stderr.write(`consultant-mcp: ${file}: ${(e as Error).message}\n`);
  }
  loaded.set(file, { stamp, names });
  return names;
}
