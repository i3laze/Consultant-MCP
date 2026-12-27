import * as fs from 'node:fs';
import * as path from 'node:path';
import { Bank } from './bank.js';
import { readSettings, writeSettings } from '../config.js';
import { closeFiles, STAMP_TTL_MS } from '../format/file.js';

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

  /** False once the folder was deleted, renamed or its drive disconnected while the server runs. */
  present(): boolean {
    return fs.existsSync(path.join(this.baseDir, 'BASELIST.CFG'));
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

  /** Forgets the banks and with them every table kept for one (they hang on the Bank object). */
  release(): void {
    this.banks.clear();
  }

  /** Banks named in BASELIST.CFG, whether or not their files are on disk. */
  listedBanks(): string[] {
    this.refresh();
    return this.listed;
  }

  /**
   * Changes when banks are updated, added or removed: the dates of the HDT files alone, one for each bank, which every
   * update writes anew. Library.lastWrites() looks at all the files, two thousand of them.
   */
  updateMark(): string {
    let banks = 0;
    let newest = 0;
    for (const name of this.listedBanks()) {
      const m = fs.statSync(path.join(this.baseDir, name, `${name}.HDT`), { throwIfNoEntry: false })?.mtimeMs;
      if (m === undefined) continue;
      banks++;
      if (m > newest) newest = m;
    }
    return `${banks}:${newest}`;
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
  private readonly opened: Base[] = [];
  private readonly notFound: string[] = [];

  /** The databases that are there now: a folder deleted meanwhile must not break calls about the others. */
  get bases(): Base[] {
    return this.opened.filter((b) => b.present());
  }

  /** Folders that were configured but hold no database (deleted, moved, renamed, a drive not connected). */
  get missing(): string[] {
    return [...this.notFound, ...this.opened.filter((b) => !b.present()).map((b) => b.root)];
  }

  add(root: string): Base {
    const dir = Base.resolveBaseDir(root);
    if (!dir) throw new Error(`No BASELIST.CFG under ${root} (expected <root>\\BASE\\BASELIST.CFG)`);
    const known = this.opened.find((b) => b.baseDir.toLowerCase() === dir.toLowerCase());
    if (known) return known;
    const base = new Base(root);
    this.opened.push(base);
    return base;
  }

  /**
   * Only folders the user named are used, nothing is searched for: explicit paths (CLI arguments, then
   * CONSULTANT_BASE, `;`-separated), else the `bases` of the installation settings (cli.js setup, set_base_path).
   */
  static discover(explicit: string[]): Library {
    const lib = new Library();
    const env = (process.env.CONSULTANT_BASE ?? '').split(';').map((s) => s.trim()).filter(Boolean);
    const given = [...explicit, ...env];
    for (const root of given.length ? given : (readSettings().bases ?? [])) {
      try {
        lib.add(root);
      } catch {
        lib.notFound.push(root);
        process.stderr.write(`consultant-mcp: no database at ${root}\n`);
      }
    }
    return lib;
  }

  /** Remember a user-supplied path in the installation settings. */
  remember(root: string): void {
    const bases = readSettings().bases ?? [];
    if (!bases.some((b) => path.resolve(b).toLowerCase() === path.resolve(root).toLowerCase())) bases.push(root);
    writeSettings({ bases });
    const i = this.notFound.findIndex((m) => path.resolve(m).toLowerCase() === path.resolve(root).toLowerCase());
    if (i >= 0) this.notFound.splice(i, 1);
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

  /** Forgets everything read from the databases; the next call reads what it needs again. */
  release(): void {
    for (const base of this.opened) base.release();
    closeFiles();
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
