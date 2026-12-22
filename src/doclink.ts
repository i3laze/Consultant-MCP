/**
 * Links that open a document in the installed ConsultantPlus program.
 * The program registers a URL protocol per installation (consultantplus:, consultantbel:, ...);
 * the protocol of a database is the one whose open command points at that installation's cons.exe.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Bank } from './base/bank.js';
import { paragraphLabels } from './index/links.js';

const CLASSES = ['HKEY_CURRENT_USER\\Software\\Classes', 'HKEY_LOCAL_MACHINE\\Software\\Classes'];
/** Labels from this value up belong to auxiliary lines, which a link cannot address. */
const AUXILIARY_LABELS = 1_000_000_000;

export interface Program {
  /** URL protocol registered for the installation, e.g. consultantbel. */
  protocol: string;
  /** Full path of its cons.exe. */
  exe: string;
}

let protocols: Map<string, Program> | undefined;

/** Key names only (ASCII): `reg query` is enough for them. */
function query(args: string[]): string {
  try {
    return execFileSync('reg', ['query', ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
  } catch {
    return '';
  }
}

/**
 * A key as `reg export` writes it: UTF-16 whatever the system language. `reg query` writes values in the OEM code
 * page, where a Cyrillic folder ("C:\Консультант") is garbled or, on a non-Russian Windows, turned into "?".
 */
function exportKey(key: string): string {
  const file = path.join(os.tmpdir(), `consultant-mcp-${process.pid}-${Date.now()}.reg`);
  try {
    execFileSync('reg', ['export', key, file, '/y'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    return fs.readFileSync(file).toString('utf16le');
  } catch {
    return '';
  } finally {
    fs.rmSync(file, { force: true });
  }
}

/** The cons.exe of a protocol's `shell\open\command` default value in `reg export` text, unescaped. */
export function consExeOf(exported: string): string | undefined {
  let inCommand = false;
  for (const raw of exported.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      inCommand = /\\shell\\open\\command\]$/i.test(line);
      continue;
    }
    if (!inCommand || !line.startsWith('@="')) continue;
    const value = line.slice(3, -1).replace(/\\(["\\])/g, '$1');
    return /"([^"]+\\cons\.exe)"\s+\/url/i.exec(value)?.[1];
  }
  return undefined;
}

/** Installation folder (lower case) -> registered program, read from the registry once per process. */
function registeredProtocols(): Map<string, Program> {
  if (protocols) return protocols;
  protocols = new Map();
  if (process.platform !== 'win32') return protocols;
  for (const root of CLASSES) {
    const names = query([root, '/f', 'consultant', '/k'])
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.toLowerCase().startsWith(root.toLowerCase() + '\\'))
      .map((l) => l.slice(root.length + 1))
      .filter((n) => /^[a-z][a-z0-9+.-]*$/i.test(n));
    for (const name of names) {
      const key = `${root}\\${name}`;
      if (!/URL Protocol/i.test(query([key, '/v', 'URL Protocol']))) continue;
      const exe = consExeOf(exportKey(`${key}\\shell\\open\\command`));
      if (!exe) continue;
      const folder = path.dirname(exe).toLowerCase();
      if (!protocols.has(folder)) protocols.set(folder, { protocol: name.toLowerCase(), exe });
    }
  }
  return protocols;
}

/** Program registered for the installation at `root`, or undefined when it is not registered in Windows. */
export function programOf(root: string): Program | undefined {
  return registeredProtocols().get(path.resolve(root).toLowerCase());
}

/** Link in the program's own protocol; `label` positions the document at a paragraph. */
export function nativeUrl(protocol: string, bank: string, id: number, label?: number): string {
  return `${protocol}://offline/main?base=${bank};n=${id}${label ? `;dst=${label}` : ''}`;
}

/**
 * Link to document `id` of `bank`, optionally positioned at paragraph `paragraph` of Bank.paragraphs(id).
 * With `httpPort` the link is an http one served by this computer (clickable in chat clients);
 * without it, the program's own protocol. Undefined when the installation is not registered in Windows.
 */
export function documentUrl(root: string, bank: Bank, id: number, paragraph?: number, httpPort = 0): string | undefined {
  const program = programOf(root);
  if (!program) return undefined;
  const label = paragraph !== undefined && paragraph > 0 ? addressableLabel(bank, id, paragraph) : undefined;
  return labelUrl(root, bank.name, id, label, httpPort);
}

/** Same as documentUrl, positioned by a paragraph label taken from a link record. */
export function labelUrl(root: string, bank: string, id: number, label?: number | null, httpPort = 0): string | undefined {
  const program = programOf(root);
  if (!program) return undefined;
  const at = label && label < AUXILIARY_LABELS ? label : undefined;
  if (!httpPort) return nativeUrl(program.protocol, bank, id, at);
  return `http://127.0.0.1:${httpPort}/${bank}/${id}${at ? `/${at}` : ''}`;
}

/** Label of the paragraph, or of the nearest earlier one that the program can be positioned at. */
function addressableLabel(bank: Bank, id: number, paragraph: number): number | undefined {
  try {
    const labels = paragraphLabels(bank, id);
    if (!labels) return undefined;
    for (let raw = Math.min(paragraph + bank.leadingSkipped(id), labels.length - 1); raw >= 0; raw--) {
      if (labels[raw] && labels[raw] < AUXILIARY_LABELS) return labels[raw];
    }
  } catch {
    // a document without a label table still gets a link to its beginning
  }
  return undefined;
}

/** Markdown link with the document title as its text. */
export function markdownLink(title: string, url: string): string {
  // The digest that follows the name of a court decision is not part of the name.
  const name = title.replace(/\s+/g, ' ').replace(/(.{20,}?) (?:Требование|Категория спора|Обстоятельства|Нарушение|Вопрос|Жалоба)[а-я ]*: .*$/, '$1');
  const text = name.replace(/[[\]]/g, (c) => `\\${c}`).trim();
  return `[${text.length > 160 ? `${text.slice(0, 157)}...` : text}](${url})`;
}
