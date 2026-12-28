#!/usr/bin/env node
/**
 * Command-line access to the same functions the MCP server exposes.
 *   node dist/cli.js banks
 *   node dist/cli.js card BELAW 242278
 *   node dist/cli.js read BELAW 242278 [fromParagraph] [maxChars]
 *   node dist/cli.js grep BELAW 242278 "слово" ["ещё слово"...]
 *   node dist/cli.js integrity
 *   node dist/cli.js setup --base <folder> [--base <folder>...] [--port <n> | --new-port] [--feedback local|github] [--feedback-dir <folder>] [--update-check on|off]
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Base, Library } from './base/base.js';
import { configFile, readSettings, settingsSource, writeSettings, type Settings } from './config.js';
import { blockedRanges, inRanges, pickPort, portFree } from './portpick.js';

const [cmd, ...args] = process.argv.slice(2);

/**
 * Installation step: records the database folders the user named and fixes the link port. Folders are
 * checked first and nothing is written when one holds no database. Run again to add a folder; the port
 * stays unless --port or --new-port is given.
 */
async function setup(argv: string[]): Promise<number> {
  const bases: string[] = [];
  let port: number | undefined;
  let newPort = false;
  const patch: Settings = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--base') bases.push(value());
    else if (a === '--port') port = Number(value());
    else if (a === '--new-port') newPort = true;
    else if (a === '--feedback') {
      const v = value();
      if (v !== 'local' && v !== 'github') throw new Error('--feedback is local or github');
      patch.feedback = v;
    } else if (a === '--feedback-dir') patch.feedback_dir = path.resolve(value());
    else if (a === '--update-check') {
      const v = value();
      if (v !== 'on' && v !== 'off') throw new Error('--update-check is on or off');
      patch.update_check = v === 'on';
    }
    else throw new Error(`unknown option ${a}`);
  }

  const current = readSettings();
  const wrong = bases.filter((b) => !Base.resolveBaseDir(b));
  if (wrong.length) {
    console.error(`No ConsultantPlus database in: ${wrong.join(', ')}`);
    console.error('Give the installation folder that holds BASE\\BASELIST.CFG (where cons.exe is). Nothing was saved.');
    return 1;
  }
  const all = [...(current.bases ?? [])];
  for (const b of bases.map((x) => path.resolve(x))) {
    if (!all.some((k) => path.resolve(k).toLowerCase() === b.toLowerCase())) all.push(b);
  }
  if (!all.length) {
    console.error('No database folder is configured. Ask the user for the ConsultantPlus installation folder(s) and run:');
    console.error('  node dist/cli.js setup --base "<folder>" [--base "<another folder>"]');
    return 2;
  }
  patch.bases = all;

  if (port !== undefined) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('--port is 1024..65535');
    if (inRanges(port, blockedRanges())) throw new Error(`port ${port} is reserved by Windows or in its dynamic range`);
    patch.link_port = port;
  } else if (newPort || !current.link_port) {
    patch.link_port = await pickPort();
  }

  const legacy = settingsSource();
  const file = writeSettings(patch);
  const saved = readSettings();
  const linkPort = saved.link_port!;
  const portNote = (await portFree(linkPort)) ? 'free' : "in use now: by this installation's running server, or by another program (then pick another with --new-port)";
  console.log(`Settings saved to ${file}`);
  if (legacy && legacy !== file) console.log(`(settings carried over from ${legacy})`);
  console.log(`  databases: ${saved.bases!.join(', ')}`);
  console.log(`  link port: ${linkPort} (${portNote})`);
  console.log(`  feedback:  ${saved.feedback ?? (saved.feedback_dir ? 'local' : 'github')}${saved.feedback_dir ? ` -> ${saved.feedback_dir}` : ''}`);
  console.log(`  updates:   ${saved.update_check === false ? 'not checked' : 'GitHub is asked once a week for the latest version'}`);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const server = path.join(root, 'dist', 'server.js');
  // The node that runs setup, by full path: the client then starts the server without node on PATH.
  const node = process.execPath;
  console.log('');
  console.log('NEXT STEP - connect the server to the chat client; the installation is not finished before that:');
  console.log(`  ChatGPT Desktop (Work mode) and Codex: codex mcp add Consultant-MCP -- "${node}" "${server}"`);
  console.log('    Chat mode of ChatGPT Desktop does not get local MCP tools (openai/codex#38162): use Work mode.');
  console.log(`  Claude Code: claude mcp add --scope user Consultant-MCP -- "${node}" "${server}"`);
  console.log('  Claude Desktop - steps for the user (the app rewrites its config on exit; an agent inside it stops with it):');
  console.log('    quit the app (tray icon > Quit), add this entry under "mcpServers" in claude_desktop_config.json');
  console.log('    (Settings > Developer > Edit Config shows the file), start the app:');
  console.log(`    "Consultant-MCP": ${JSON.stringify({ command: node, args: [server] })}`);
  console.log('Tell the user what was installed (server, databases, link port) and to restart the chat client.');
  return 0;
}

if (cmd === 'setup') {
  try {
    process.exit(await setup(args));
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}

const lib = Library.discover([]);
if (!lib.bases.length) {
  console.error(`No ConsultantPlus database configured. Run: node dist/cli.js setup --base "<folder>" (settings: ${configFile()})`);
  process.exit(1);
}

function bank(name: string) {
  const hit = lib.findBank(name);
  if (!hit) throw new Error(`unknown bank ${name}`);
  return hit.bank;
}

const out = (v: unknown) => console.log(JSON.stringify(v, null, 2));

switch (cmd) {
  case 'banks':
    for (const base of lib.bases) {
      console.log(base.root);
      for (const b of base.installedBanks()) {
        const problem = b.problem();
        console.log(`  ${b.name.padEnd(10)} ${b.snapshotDate()} ${problem ?? `docs=${b.documentCount()}`}`);
      }
    }
    break;
  case 'card':
    out(bank(args[0]).card(Number(args[1])));
    break;
  case 'read': {
    const page = bank(args[0]).page(Number(args[1]), Number(args[2] ?? 0), Number(args[3] ?? 4000));
    console.log(`[paragraphs ${page.from}..${(page.next ?? page.totalParagraphs) - 1} of ${page.totalParagraphs}, ${page.totalChars} chars]`);
    console.log(page.paragraphs.join('\n'));
    break;
  }
  case 'grep':
    out(bank(args[0]).grep(Number(args[1]), args.slice(2)));
    break;
  case 'integrity':
    console.log('bank;cards;texts;cards_without_text');
    for (const base of lib.bases) {
      for (const b of base.installedBanks()) {
        if (b.problem()) {
          console.log(`${b.name};unreadable`);
          continue;
        }
        let cards = 0;
        let missing = 0;
        for (const id of b.ids()) {
          cards++;
          if (!b.card(id).hasText) missing++;
          if (cards >= Number(args[0] ?? 2000)) break;
        }
        console.log(`${b.name};${b.documentCount()};sampled ${cards};${missing}`);
      }
    }
    break;
  default:
    console.error('commands: setup | banks | card | read | grep | integrity');
    process.exit(1);
}
