/**
 * Local http endpoint behind document links. Chat clients show only http(s) links as clickable, so a link is
 * http://127.0.0.1:<port>/<BANK>/<id>[/<label>]; opening it starts the installed program on that document.
 *
 * Several server processes may run at once (one per chat client). The port is shared: whichever process
 * holds it serves everybody's links, and the others take over when it exits. Requests carry no state.
 */
import { execFile, spawn } from 'node:child_process';
import * as http from 'node:http';
import { readSettings } from './config.js';
import { nativeUrl, programOf } from './doclink.js';

const DEFAULT_PORT = 47815;
const RETRY_MS = 30_000;
const PATH = /^\/([A-Z0-9_]{1,32})\/(\d{1,10})(?:\/(\d{1,10}))?$/;
/** A file attached to a document: /<BANK>/<id>/file/<n>. */
const FILE_PATH = /^\/([A-Z0-9_]{1,32})\/(\d{1,10})\/file\/(\d{1,4})$/;

/**
 * Port from CONSULTANT_MCP_LINK_PORT, else `link_port` of the installation settings (chosen once by
 * `cli.js setup`), else DEFAULT_PORT for an installation set up before 0.11. 0 or "off" turns http links off
 * (answers then carry the program's own protocol).
 */
export function linkPort(): number {
  const raw = process.env.CONSULTANT_MCP_LINK_PORT;
  if (raw === undefined || raw === '') return readSettings().link_port ?? DEFAULT_PORT;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : 0;
}

const page = (title: string, text: string): string =>
  `<!doctype html><html lang="ru"><meta charset="utf-8"><title>${title}</title>` +
  `<body style="font:16px system-ui;margin:3em;color:#333"><p>${text}</p>` +
  '<script>setTimeout(function(){window.close()},1500)</script></body></html>';

/** The same link asked again within this time (a double click, a browser retry) is opened once. */
const REPEAT_MS = 3000;
/** Longest wait for one launch to hand its document over before the next launch starts. */
const HANDOVER_MS = 12_000;

let queue: Promise<void> = Promise.resolve();
const lastOpened = new Map<string, number>();

/** Running cons.exe processes (any installation); -1 when they cannot be counted. */
function countPrograms(): Promise<number> {
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq cons.exe', '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000 }, (err, out) => {
      resolve(err ? -1 : out.split(/\r?\n/).filter((l) => l.toLowerCase().startsWith('"cons.exe"')).length);
    });
  });
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Open a document through the shell's protocol handler («Cons.exe /url "<address>"»), one launch at a time.
 * Launched by the shell, cons.exe hands the address to the program already running and exits within seconds;
 * started directly from here it does not, and becomes a second program. Two launches at once both find no
 * program ready and each becomes a program of its own (checked 2026-12-21: two links 0.2 s apart left two
 * new instances, one link alone left none). So the next launch waits until the number of cons.exe processes
 * is back where it was (the handover is done), or HANDOVER_MS when the launch became the program itself.
 */
function open(address: string): void {
  const now = Date.now();
  if (now - (lastOpened.get(address) ?? 0) < REPEAT_MS) {
    process.stderr.write(`consultant-mcp: link ${address}: repeated within ${REPEAT_MS} ms, not opened again\n`);
    return;
  }
  lastOpened.set(address, now);
  for (const [k, t] of lastOpened) if (now - t > REPEAT_MS) lastOpened.delete(k);
  queue = queue.then(async () => {
    const before = await countPrograms();
    const started = Date.now();
    spawn('rundll32.exe', ['url.dll,FileProtocolHandler', address], { detached: true, stdio: 'ignore' }).unref();
    if (before < 0) {
      await sleep(3000);
      return;
    }
    let rose = false;
    for (;;) {
      await sleep(500);
      const n = await countPrograms();
      const waited = Date.now() - started;
      if (n > before) rose = true;
      if (n >= 0 && n <= before && (rose || waited > 2500)) {
        process.stderr.write(`consultant-mcp: link ${address}: handed over to the running program in ${waited} ms\n`);
        return;
      }
      if (waited > HANDOVER_MS) {
        process.stderr.write(`consultant-mcp: link ${address}: ${n} cons.exe after ${waited} ms (${before} before): it became a program\n`);
        return;
      }
    }
  });
}

/**
 * Starts listening (and keeps trying while another process holds the port).
 * `rootOfBank` maps a bank name to its installation folder, or undefined for an unknown bank.
 * `fileOf` returns a file attached to a document; it is sent as a download, never shown as a page.
 */
export function startLinkServer(
  rootOfBank: (bank: string) => string | undefined,
  fileOf: (bank: string, id: number, number: number) => { name: string; data: Buffer } | undefined,
): void {
  const port = linkPort();
  if (!port) return;

  const server = http.createServer((req, res) => {
    const send = (code: number, title: string, text: string): void => {
      res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : page(title, text));
    };
    // Only a browser on this computer addressing the loopback name is served.
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (host !== '127.0.0.1' && host !== 'localhost') return send(403, 'Отказано', 'Ссылка работает только на этом компьютере.');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Отказано', 'Неподдерживаемый запрос.');
    const asked = FILE_PATH.exec((req.url ?? '').split('?')[0]);
    if (asked) {
      let file: { name: string; data: Buffer } | undefined;
      try {
        file = fileOf(asked[1], Number(asked[2]), Number(asked[3]));
      } catch (e) {
        process.stderr.write(`consultant-mcp: file ${req.url}: ${(e as Error).message}\n`);
      }
      if (!file) return send(404, 'Не найдено', 'Файл не найден в базе.');
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': file.data.length,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : file.data);
      return;
    }
    const m = PATH.exec((req.url ?? '').split('?')[0]);
    if (!m) return send(404, 'Не найдено', 'Неверная ссылка на документ.');
    const root = rootOfBank(m[1]);
    const program = root ? programOf(root) : undefined;
    if (!root || !program) return send(404, 'Не найдено', `Банк ${m[1]} не найден или программа КонсультантПлюс не зарегистрирована.`);
    if (req.method === 'GET') {
      // The address holds only the registered protocol name, a validated bank name and numbers.
      open(nativeUrl(program.protocol, m[1], Number(m[2]), m[3] ? Number(m[3]) : undefined));
    }
    send(200, 'КонсультантПлюс', 'Документ открывается в программе КонсультантПлюс. Эту вкладку можно закрыть.');
  });

  const listen = (): void => {
    server.listen(port, '127.0.0.1');
  };
  server.on('error', (e: NodeJS.ErrnoException) => {
    // Another server process holds the port and serves the same links; take over when it is gone.
    if (e.code === 'EADDRINUSE') setTimeout(listen, RETRY_MS).unref();
    else process.stderr.write(`consultant-mcp: link server: ${e.message}\n`);
  });
  server.on('listening', () => process.stderr.write(`consultant-mcp: document links served on http://127.0.0.1:${port}\n`));
  server.unref();
  listen();
}
