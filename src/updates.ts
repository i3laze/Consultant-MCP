/**
 * Whether a newer release of this server is out. Looked up at most once a week, in the background of a tool call:
 * a server nobody asks anything stays off the network. One request for the address of the latest release; nothing
 * about the user, the database or the installed version is sent, and only the version number is taken from the
 * answer. Nothing is downloaded: a chat is asked to offer the update, at most once a week.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PACKAGE_ROOT, readSettings } from './config.js';
import { FEEDBACK_REPO, serverVersion } from './feedback.js';
import { cacheDir } from './index/tablecache.js';

const DAY = 24 * 3600_000;
const LOOK_EVERY = 7 * DAY;
const OFFER_EVERY = 7 * DAY;
/** After a failure (no network, GitHub closed off) the next attempt. */
const RETRY_AFTER = DAY;

/** Shared by the processes of one installation (chats and Code have one each) and kept over restarts. */
interface State {
  next_look?: number;
  latest?: string;
  offered_at?: number;
}

export interface NewRelease {
  version: string;
  installed: string;
  release: string;
}

function stateFile(): string {
  const hash = crypto.createHash('sha1').update(PACKAGE_ROOT.toLowerCase()).digest('hex').slice(0, 16);
  return path.join(cacheDir(), `release.${hash}.json`);
}

function readState(): State {
  try {
    const v = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function writeState(patch: State): void {
  const file = stateFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...readState(), ...patch }));
  for (let tries = 1; ; tries++) {
    try {
      return fs.renameSync(tmp, file);
    } catch (e) {
      // Windows refuses for a moment while a scanner looks at the file just written (about 2 in 1000).
      if (tries === 10) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

/** CONSULTANT_MCP_UPDATE_CHECK=0, else `update_check` in the installation settings; on by default. */
export function updateCheckOn(): boolean {
  const env = process.env.CONSULTANT_MCP_UPDATE_CHECK;
  if (env === '0' || env === '1') return env === '1';
  return readSettings().update_check !== false;
}

/** 1.10.0 is newer than 1.9.0. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** Whether `every` has passed; a time further ahead than that comes from a clock set back. */
const due = (next: number | undefined, every: number, now: number): boolean => !next || now >= next || next - now > every;

/** Never throws and is never waited for by an answer. */
export async function lookForRelease(now = Date.now()): Promise<void> {
  try {
    if (!updateCheckOn() || !due(readState().next_look, LOOK_EVERY, now)) return;
    // Written before the request: a failure is retried tomorrow, and the other process does not ask as well
    // (unless both began at the same moment, which costs one more request).
    writeState({ next_look: now + RETRY_AFTER });
    const url = process.env.CONSULTANT_MCP_UPDATE_URL || `${FEEDBACK_REPO}/releases/latest`;
    // The answer is a redirect to .../releases/tag/v<version>; the page itself is not needed.
    const answer = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    const latest = /\/releases\/tag\/v?(\d{1,4}\.\d{1,4}\.\d{1,4})$/.exec(answer.headers.get('location') ?? '')?.[1];
    if (latest) writeState({ next_look: now + LOOK_EVERY, latest });
  } catch {
    // offline, or the cache folder cannot be written: tomorrow again
  }
}

/** The newer release found last, if any. Files already updated on disk need a restart only, not an offer. */
export function newRelease(running: string): NewRelease | undefined {
  if (!updateCheckOn()) return undefined;
  const latest = readState().latest;
  if (typeof latest !== 'string' || !/^\d+\.\d+\.\d+$/.test(latest)) return undefined;
  if (!isNewer(latest, running) || !isNewer(latest, serverVersion())) return undefined;
  return { version: latest, installed: running, release: `${FEEDBACK_REPO}/releases/tag/v${latest}` };
}

/** What a chat is asked to do about a new release; undefined when there is none or it was offered this week. */
export function releaseOffer(running: string, now = Date.now()): string | undefined {
  try {
    const found = newRelease(running);
    const { offered_at } = readState();
    if (!found || !due(offered_at && offered_at + OFFER_EVERY, OFFER_EVERY, now)) return undefined;
    writeState({ offered_at: now });
    const how = fs.existsSync(path.join(PACKAGE_ROOT, '.git'))
      ? `if you can run commands on the user's computer, run in ${PACKAGE_ROOT}: git pull, npm install, npm run build (one after another, stop at the first error); if you cannot, give the user these commands for that folder. `
      : `show the user how: ${FEEDBACK_REPO}#обновление (this server is in ${PACKAGE_ROOT}). `;
    return (
      `A new version of this server is out: ${found.version}, installed is ${found.installed}. ` +
      'First answer the question as usual; then add one line at the end, in the language of the user: ' +
      `a new version of Консультант-MCP is out (both numbers), what is new: ${found.release} - update it? ` +
      `Do nothing about it without a yes. After a yes: ${how}Then the user restarts the chat client.`
    );
  } catch {
    return undefined;
  }
}
