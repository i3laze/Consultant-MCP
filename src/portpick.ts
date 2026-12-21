/**
 * Picks the port of the document-link endpoint once, at installation (cli.js setup). The port stays fixed
 * afterwards: links already given in chats keep working across restarts.
 *
 * Range 20000..48999: registered ports (IANA 1024..49151), below the dynamic range Windows hands out to
 * outgoing connections (49152..65535 by default) and away from the low ports well-known services use.
 * On Windows the dynamic range and the excluded port ranges (Hyper-V, WSL, Docker reserve blocks) are read
 * from netsh, since an administrator may have moved them.
 */
import { execFileSync } from 'node:child_process';
import * as net from 'node:net';

export const PICK_FROM = 20000;
export const PICK_TO = 48999;

export interface Range {
  from: number;
  to: number;
}

/** Start and count of the dynamic range from `netsh int ipv4 show dynamicport tcp`. */
export function parseDynamicRange(text: string): Range | undefined {
  const start = /Start Port\s*:\s*(\d+)/i.exec(text);
  const count = /Number of Ports\s*:\s*(\d+)/i.exec(text);
  if (!start || !count) return undefined;
  const from = Number(start[1]);
  return { from, to: from + Number(count[1]) - 1 };
}

/** Rows "  5357  5357" of `netsh int ipv4 show excludedportrange protocol=tcp`. */
export function parseExcludedRanges(text: string): Range[] {
  const out: Range[] = [];
  for (const m of text.matchAll(/^\s*(\d+)\s+(\d+)\s*\*?\s*$/gm)) out.push({ from: Number(m[1]), to: Number(m[2]) });
  return out;
}

function netsh(args: string[]): string {
  try {
    return execFileSync('netsh', args, { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
  } catch {
    return '';
  }
}

/** Ports a fixed service must not take on this computer. */
export function blockedRanges(): Range[] {
  if (process.platform !== 'win32') return [];
  const out = parseExcludedRanges(netsh(['int', 'ipv4', 'show', 'excludedportrange', 'protocol=tcp']));
  out.push(parseDynamicRange(netsh(['int', 'ipv4', 'show', 'dynamicport', 'tcp'])) ?? { from: 49152, to: 65535 });
  return out;
}

/** True when nothing listens on 127.0.0.1:port and the port may be bound. */
export function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

export const inRanges = (port: number, ranges: Range[]): boolean => ranges.some((r) => port >= r.from && port <= r.to);

/** A random free port of PICK_FROM..PICK_TO outside the blocked ranges. */
export async function pickPort(
  blocked: Range[] = blockedRanges(),
  free: (port: number) => Promise<boolean> = portFree,
  random: () => number = Math.random,
): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const port = PICK_FROM + Math.floor(random() * (PICK_TO - PICK_FROM + 1));
    if (inRanges(port, blocked)) continue;
    if (await free(port)) return port;
  }
  throw new Error(`No free port found in ${PICK_FROM}..${PICK_TO}`);
}
