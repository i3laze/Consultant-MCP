import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Bank } from './bank.js';
import { STAMP_TTL_MS } from '../format/file.js';

/** Installation folders probed when nothing is configured. */
export const DEFAULT_ROOTS = ['D:\\Consultant_Bel', 'D:\\Consultant', 'C:\\Консультант'];

const CONFIG_FILE = path.join(os.homedir(), '.consultant-mcp.json');
const BANK_NAME = /^[A-Z0-9_]+$/;

/** One ConsultantPlus installation: a folder whose BASE subfolder holds BASELIST.CFG. */
export class Base {
  readonly baseDir: string;
  private banks = new Map<string, Bank>();
  private listed: string[] = [];
  private stamp = '';
  private checkedAt = -Infinity;

  constructor(readonly root: string) {
    this.baseDir = Base.resolveBaseDir(root)!;
  }

  /** Accepts either the installation root or the BASE folder itself. */
  static resolveBaseDir(root: string): string | undefined {
    for (const dir of [path.join(root, 'BASE'), root]) {
      if (fs.existsSync(path.join(dir, 'BASELIST.CFG'))) return dir;
    }
    return undefined;
  }

  /** BASELIST.CFG is re-read whenever it changes, so an update that adds banks is picked up. */
  private refresh(): void {
    const now = performance.now();
    if (now - this.checkedAt < STAMP_TTL_MS) return;
    this.checkedAt = now;
    const list = path.join(this.baseDir, 'BASELIST.CFG');
    const st = fs.statSync(list);
    const stamp = `${st.size}:${st.mtimeMs}`;
    if (stamp === this.stamp) return;
    this.stamp = stamp;
    const names = fs.readFileSync(list, 'latin1').split(/\s+/).filter((n) => BANK_NAME.test(n));
    this.listed = [...new Set(names)];
    for (const [name, bank] of this.banks) {
      if (!this.listed.includes(name)) {
        bank.close();
        this.banks.delete(name);
      }
    }
  }

  /** Banks named in BASELIST.CFG, whether or not their files are on disk. */
  listedBanks(): string[] {
    this.refresh();
    return this.listed;
  }

  /** Banks that are listed and have a folder on disk. */
  installedBanks(): Bank[] {
    this.refresh();
    const out: Bank[] = [];
    for (const name of this.listed) {
      const bank = this.bank(name);
      if (bank) out.push(bank);
    }
    return out;
  }

  bank(name: string): Bank | undefined {
    this.refresh();
    const key = name.toUpperCase();
    if (!this.listed.includes(key)) return undefined;
    let bank = this.banks.get(key);
    if (!bank) {
      if (!fs.existsSync(path.join(this.baseDir, key))) return undefined;
      bank = new Bank(this.baseDir, key);
      this.banks.set(key, bank);
    }
    return bank;
  }
}

/** All installations the server knows about; a bank name is resolved across them. */
export class Library {
  readonly bases: Base[] = [];

  add(root: string): Base {
    const dir = Base.resolveBaseDir(root);
    if (!dir) throw new Error(`No BASELIST.CFG under ${root} (expected <root>\\BASE\\BASELIST.CFG)`);
    const known = this.bases.find((b) => b.baseDir.toLowerCase() === dir.toLowerCase());
    if (known) return known;
    const base = new Base(root);
    this.bases.push(base);
    return base;
  }

  /**
   * Discovery order: explicit paths (CLI arguments, then CONSULTANT_BASE, `;`-separated),
   * then the path saved by set_base_path, then the default install folders.
   */
  static discover(explicit: string[]): Library {
    const lib = new Library();
    const env = (process.env.CONSULTANT_BASE ?? '').split(';').map((s) => s.trim()).filter(Boolean);
    const given = [...explicit, ...env];
    const candidates = given.length ? given : [...readSavedRoots(), ...DEFAULT_ROOTS];
    for (const root of candidates) {
      try {
        lib.add(root);
      } catch {
        if (given.includes(root)) process.stderr.write(`consultant-mcp: no database at ${root}\n`);
      }
    }
    return lib;
  }

  /** Remember a user-supplied path for future runs. */
  remember(root: string): void {
    const roots = [...new Set([...readSavedRoots(), root])];
    // Keep the other settings of the file (feedback, feedback_dir).
    let cfg: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) cfg = parsed;
    } catch {
      // no file yet, or not JSON: start a new one
    }
    fs.writeFileSync(CONFIG_FILE, JSON.stringify({ ...cfg, roots }, null, 2));
  }

  /**
   * Newest write time of any file of each database, looked up at most every UPDATE_CHECK_MS (a database
   * is a few hundred files: about 15 ms). An update rewrites the files over several minutes.
   */
  lastWrites(): Map<Base, number> {
    const now = Date.now();
    if (this.writes && now - this.writes.at < UPDATE_CHECK_MS) return this.writes.value;
    const value = new Map<Base, number>();
    for (const base of this.bases) value.set(base, newestWrite(base.baseDir));
    this.writes = { at: now, value };
    return value;
  }

  /** True while an update is being installed into the database: its files were written within UPDATE_QUIET_MS. */
  updating(base: Base): boolean {
    const last = this.lastWrites().get(base) ?? 0;
    return Date.now() - last < UPDATE_QUIET_MS;
  }

  private writes: { at: number; value: Map<Base, number> } | undefined;

  findBank(name: string): { base: Base; bank: Bank } | undefined {
    for (const base of this.bases) {
      const bank = base.bank(name);
      if (bank) return { base, bank };
    }
    return undefined;
  }
}

/** How often lastWrites() looks at the files again. */
const UPDATE_CHECK_MS = 5000;
/** Files written this recently mean an update is still going on. */
export const UPDATE_QUIET_MS = 90_000;

/** Newest mtime among the files of a BASE folder and its bank subfolders (0 when none can be read). */
function newestWrite(baseDir: string): number {
  let newest = 0;
  const visit = (dir: string, depth: number): void => {
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      const p = path.join(dir, it.name);
      if (it.isDirectory()) {
        if (depth < 1) visit(p, depth + 1);
        continue;
      }
      try {
        const m = fs.statSync(p).mtimeMs;
        if (m > newest) newest = m;
      } catch {
        // a file removed while looking: the update is going on, the next look sees it
      }
    }
  };
  visit(baseDir, 0);
  return newest;
}

function readSavedRoots(): string[] {
  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as { roots?: unknown };
    return Array.isArray(cfg.roots) ? cfg.roots.filter((r): r is string => typeof r === 'string') : [];
  } catch {
    return [];
  }
}
