/**
 * Settings of one installation, kept in a file inside the installation folder: two copies of the server on
 * the same computer (one for Claude, one for ChatGPT, say) are independent. Written by `cli.js setup`
 * and by the set_base_path tool; never by hand needed.
 *
 * Read order for every setting: command line and environment first (where a setting has one), then this
 * file, then ~/.consultant-mcp.json (the per-user file of versions before 0.11, read only when the
 * installation has no file of its own), then the built-in default.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Folder that holds package.json and CHANGELOG.md (dist/ is one level below it). */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL_FILE = 'consultant-mcp.config.json';
const LEGACY_FILE = path.join(os.homedir(), '.consultant-mcp.json');

export interface Settings {
  /** Installation folders of the ConsultantPlus databases (each holds BASE\BASELIST.CFG). */
  bases?: string[];
  /** Port of the local http endpoint behind document links; 0 = no http links. */
  link_port?: number;
  /** Where feedback reports go: "github" (default) or "local" files. */
  feedback?: 'local' | 'github';
  /** Folder for local feedback reports. */
  feedback_dir?: string;
  /** false = do not ask GitHub once a week whether a newer release is out. */
  update_check?: boolean;
}

/** The settings file of this installation; CONSULTANT_MCP_CONFIG names another one (tests). */
export function configFile(): string {
  return process.env.CONSULTANT_MCP_CONFIG || path.join(PACKAGE_ROOT, INSTALL_FILE);
}

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

function clean(raw: Record<string, unknown>): Settings {
  const out: Settings = {};
  const bases = raw.bases ?? raw.roots;
  if (Array.isArray(bases)) out.bases = bases.filter((b): b is string => typeof b === 'string' && b.trim() !== '');
  if (typeof raw.link_port === 'number' && Number.isInteger(raw.link_port) && raw.link_port >= 0 && raw.link_port < 65536) out.link_port = raw.link_port;
  if (raw.feedback === 'local' || raw.feedback === 'github') out.feedback = raw.feedback;
  if (typeof raw.feedback_dir === 'string' && raw.feedback_dir) out.feedback_dir = raw.feedback_dir;
  if (typeof raw.update_check === 'boolean') out.update_check = raw.update_check;
  return out;
}

/** Where the settings came from, for setup's report. */
export function settingsSource(): string | undefined {
  if (fs.existsSync(configFile())) return configFile();
  if (!process.env.CONSULTANT_MCP_CONFIG && fs.existsSync(LEGACY_FILE)) return LEGACY_FILE;
  return undefined;
}

/** Settings of this installation (its own file, else the legacy per-user file, else none). */
export function readSettings(): Settings {
  const own = readJson(configFile());
  if (own) return clean(own);
  if (process.env.CONSULTANT_MCP_CONFIG) return {};
  const legacy = readJson(LEGACY_FILE);
  return legacy ? clean(legacy) : {};
}

/** Changes some settings of this installation and keeps the others; returns the file written. */
export function writeSettings(patch: Settings): string {
  const file = configFile();
  const next = { ...readSettings(), ...patch };
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return file;
}
