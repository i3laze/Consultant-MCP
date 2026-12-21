#!/usr/bin/env node
/**
 * Command-line access to the same functions the MCP server exposes.
 *   node dist/cli.js banks
 *   node dist/cli.js card BELAW 242278
 *   node dist/cli.js read BELAW 242278 [fromParagraph] [maxChars]
 *   node dist/cli.js grep BELAW 242278 "слово" ["ещё слово"...]
 *   node dist/cli.js integrity
 */
import { Library } from './base/base.js';

const [cmd, ...args] = process.argv.slice(2);
const lib = Library.discover([]);
if (!lib.bases.length) {
  console.error('No ConsultantPlus database found. Set CONSULTANT_BASE.');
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
    console.error('commands: banks | card | read | grep | integrity');
    process.exit(1);
}
