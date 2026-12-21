// Checks of links and editions against a live base. Prints numbers only, no document text.
//   node scripts/check-links.mjs [root] [--deep]
// Default root: D:\Консультант Бел. --deep adds the slower sampled consistency checks.
import { Base } from '../dist/base/base.js';
import {
  bankNumbers,
  bankTitle,
  outgoingLinks,
  outgoingTargets,
  incomingLinks,
  paragraphLabels,
  paragraphOfLabel,
  labelOfParagraph,
  unknownTargetNumbers,
} from '../dist/index/links.js';
import { editions, familyMembers } from '../dist/index/editions.js';

const args = process.argv.slice(2);
const deep = args.includes('--deep');
const root = args.find((a) => !a.startsWith('--')) ?? 'D:\\Консультант Бел';
const base = new Base(root);
const hex = (n) => n.toString(16).padStart(4, '0');
const ms = (t0) => `${(performance.now() - t0).toFixed(1)} ms`;
let failures = 0;
const expect = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`  [${ok ? 'ok' : 'FAIL'}] ${name}${detail ? ' - ' + detail : ''}`);
};

console.log(`== bank numbers (${base.baseDir})`);
let t0 = performance.now();
const numbers = bankNumbers(base);
console.log(`  built in ${ms(t0)}; conflicts: ${numbers.conflicts.join(', ') || 'none'}`);
for (const [number, name] of [...numbers.byNumber].sort((a, b) => a[0] - b[0])) {
  console.log(`  ${hex(number)}  ${name.padEnd(8)} ${numbers.source.get(name).padEnd(12)} ${bankTitle(base.bank(name)) ?? '(no title)'}`);
}
const unmapped = base.installedBanks().filter((b) => !numbers.byName.has(b.name)).map((b) => b.name);
console.log(`  installed banks without a number: ${unmapped.join(', ') || 'none'}`);

const bank = (name) => base.bank(name);
const belaw = bank('BELAW');
const bemlaw = bank('BEMLAW');

if (belaw && bemlaw) {
  console.log('== outgoing: BEMLAW 148767');
  t0 = performance.now();
  const out = outgoingLinks(base, bemlaw, 148767, { resolve: true, internal: true });
  console.log(`  ${out.length} link records in ${ms(t0)}`);
  for (const l of out) {
    console.log(`  field ${l.sourceField} label ${l.sourceLabel} paragraph ${l.paragraph} [${l.start}+${l.length}] kind ${hex(l.kind)} flags ${l.flags} -> ${l.targetBank} ${l.targetId} label ${l.targetLabel}${l.internal ? ' (internal)' : ''} anchorLength ${l.anchor?.length ?? '-'}`);
  }
  const hit = out.find((l) => l.targetBank === 'BELAW' && l.targetId === 236241);
  expect('references BELAW 236241 with label 101801', hit?.targetLabel === 101801);
  expect('source paragraph resolved and link text has the stored length', hit?.paragraph !== null && hit?.anchor?.length === hit?.length);
  const para = paragraphOfLabel(belaw, 236241, 101801);
  expect('target label resolves to a paragraph of BELAW 236241', para !== null, `paragraph ${para}`);
  expect('labelOfParagraph is the inverse', para !== null && labelOfParagraph(belaw, 236241, para) === 101801);

  console.log('== incoming: BELAW 236241 from BEMLAW');
  t0 = performance.now();
  const inc = incomingLinks(base, belaw, 236241, { from: [bemlaw] });
  console.log(`  ${inc[0]?.ids.length ?? 0} documents in ${ms(t0)} (pages read ${inc[0]?.pagesRead}); expected 8 in the October notes`);
  const byLabel = incomingLinks(base, belaw, 236241, { from: [bemlaw], label: 101801 });
  expect('filter by label 101801 leaves BEMLAW 148767', byLabel[0]?.ids.includes(148767), `ids ${byLabel[0]?.ids.join(',')}`);

  console.log('== incoming: BELAW 219268 (all banks)');
  t0 = performance.now();
  const cold = incomingLinks(base, belaw, 219268);
  const coldMs = ms(t0);
  t0 = performance.now();
  const warm = incomingLinks(base, belaw, 219268, { places: true });
  console.log(`  cold ${coldMs} (pages read ${cold.reduce((n, b) => n + b.pagesRead, 0)} over ${base.installedBanks().length} banks), repeat ${ms(t0)}`);
  for (const b of warm) console.log(`  from ${b.bank.padEnd(8)} ${String(b.ids.length).padStart(5)} documents, ${b.places.length} distinct target paragraphs`);
  console.log(`  expected in the October notes: BELAW 598, BEARB 12`);
  const total = (name) => warm.find((b) => b.bank === name)?.ids.length ?? 0;
  console.log(`  now: BELAW ${total('BELAW')}, BEARB ${total('BEARB')} (a different snapshot; --deep verifies the index against DT4)`);
  expect('both banks still link to the Labour Code', total('BELAW') >= 598 && total('BEARB') >= 12);

  console.log('== lookup timing: 2000 random targets in BELAW.NX4');
  const ids = [...belaw.ids()];
  t0 = performance.now();
  let found = 0;
  for (let i = 0; i < 2000; i++) {
    const id = ids[(i * 7919) % ids.length];
    if (incomingLinks(base, belaw, id, { from: [belaw] }).length) found++;
  }
  const per = (performance.now() - t0) / 2000;
  console.log(`  ${per.toFixed(2)} ms per lookup, ${found} of 2000 targets have incoming links`);

  console.log('== editions');
  for (const [name, id, date] of [['BELAW', 219268, '2026-10-30'], ['BELAW', 219268, '2020-06-01'], ['BELAW', 236241, '2026-10-30'], ['BEMLAW', 148767, '2026-10-30']]) {
    t0 = performance.now();
    const chain = editions(bank(name), id, date);
    const took = ms(t0);
    const withDates = chain.editions.filter((e) => e.from).length;
    console.log(`  ${name} ${id} on ${date}: family ${chain.family}, ${chain.editions.length} editions (${withDates} with validity dates), status "${chain.status}", current ${chain.currentId}, in force ${chain.inForceId} by ${chain.basis}, ${took}`);
    for (const e of chain.editions.slice(-4)) {
      console.log(`     ${String(e.id).padStart(7)} ed ${e.editionDate} from ${e.from} to ${e.to}${e.openEnded ? ' (open)' : ''} ${e.place}${e.inForce ? ' IN-FORCE' : ''}`);
    }
    expect(`${name} ${id}: chain contains the document and is complete`, chain.complete && chain.editions.some((e) => e.id === id));
  }
  const labour = editions(belaw, 219268, '2026-10-30');
  expect('BELAW 219268 is the current edition and in force on 2026-10-30', labour.currentId === 219268 && labour.inForceId === 219268);
  expect('exactly one current edition', labour.editions.filter((e) => e.current).length === 1);
  const past = editions(belaw, 219268, '2020-06-01');
  expect('an earlier edition is in force on 2020-06-01', past.inForceId !== null && past.inForceId !== 219268 && past.basis === 'validity', `id ${past.inForceId}`);
}

if (deep) {
  console.log('== deep: every indexed outgoing link (text, flag bit 2 clear) must be findable as an incoming link');
  for (const source of base.installedBanks()) {
    if (!source.hasFile('DT4') || !source.hasFile('NX4')) continue;
    const ids = [...source.ids()];
    const step = Math.max(1, Math.floor(ids.length / 150));
    let links = 0, missing = 0, unknownBank = 0, docs = 0, wholeMissing = 0;
    t0 = performance.now();
    for (let i = 0; i < ids.length; i += step) {
      docs++;
      const seen = new Set();
      for (const l of outgoingLinks(base, source, ids[i])) {
        if (!l.targetBank) { unknownBank++; continue; }
        if (!l.indexed) continue;
        const key = `${l.targetBank}:${l.targetId}:${l.targetLabel}:${l.kind}`;
        if (seen.has(key) || seen.size > 40) continue;
        seen.add(key);
        links++;
        const target = bank(l.targetBank);
        const exact = incomingLinks(base, target, l.targetId, { from: [source], label: l.targetLabel ?? 0xffffffff, kind: l.kind });
        if (!exact[0]?.ids.includes(ids[i])) missing++;
        const whole = incomingLinks(base, target, l.targetId, { from: [source] });
        if (!whole[0]?.ids.includes(ids[i])) wholeMissing++;
      }
    }
    console.log(`  ${source.name.padEnd(8)} ${docs} documents, ${links} distinct links checked: ${missing} not found by (label, kind), ${wholeMissing} not found at all, ${unknownBank} to unknown banks, ${ms(t0)}`);
    if (wholeMissing) failures++;
  }

  console.log('== deep: target bank numbers that belong to no installed bank');
  for (const source of base.installedBanks()) {
    const unknown = unknownTargetNumbers(base, source);
    if (unknown.size) console.log(`  ${source.name}: ${[...unknown].map(([n, c]) => `${hex(n)} x${c}`).join(', ')}`);
  }

  console.log('== deep: paragraph labels cover the stored text');
  for (const name of ['BELAW', 'BEMLAW', 'BEARB']) {
    const b = bank(name);
    if (!b) continue;
    const ids = [...b.ids()];
    const step = Math.max(1, Math.floor(ids.length / 200));
    let docs = 0, withLabels = 0, fits = 0, anchors = 0, anchorsOk = 0;
    for (let i = 0; i < ids.length; i += step) {
      docs++;
      const labels = paragraphLabels(b, ids[i]);
      if (!labels) continue;
      withLabels++;
      let n;
      try { n = b.paragraphs(ids[i]).length + b.leadingSkipped(ids[i]); } catch { continue; }
      // paragraphs() also drops trailing empty lines, so the label list may be longer but never shorter.
      if (labels.length >= n) fits++;
      for (const l of outgoingLinks(base, b, ids[i], { resolve: true, internal: true })) {
        if (l.sourceField !== 18) continue;
        anchors++;
        if (l.anchor && l.anchor.length === l.length) anchorsOk++;
      }
    }
    console.log(`  ${name.padEnd(8)} ${docs} documents, ${withLabels} with labels, ${fits} consistent with the text; link texts resolved ${anchorsOk} of ${anchors}`);
  }

  console.log('== deep: editions index agrees with the cards');
  for (const name of ['BELAW', 'BEMLAW']) {
    const b = bank(name);
    if (!b) continue;
    const ids = [...b.ids()];
    const step = Math.max(1, Math.floor(ids.length / 400));
    let docs = 0, chains = 0, bad = 0, members = 0, oneCurrent = 0, multi = 0;
    t0 = performance.now();
    for (let i = 0; i < ids.length; i += step) {
      docs++;
      const chain = editions(b, ids[i], '2026-10-30');
      chains++;
      members += chain.editions.length;
      if (!chain.complete || !chain.editions.some((e) => e.id === ids[i])) bad++;
      for (const e of chain.editions) {
        const f = b.cardFields(e.id).get(19);
        const fam = f?.length === 4 && f.readUInt32LE(0) ? f.readUInt32LE(0) : e.id;
        if (fam !== chain.family) bad++;
      }
      if (chain.editions.length > 1) {
        multi++;
        if (chain.editions.filter((e) => e.current).length === 1) oneCurrent++;
      }
    }
    console.log(`  ${name.padEnd(8)} ${docs} documents, ${members} chain members, ${bad} inconsistencies, ${oneCurrent} of ${multi} multi-edition chains have exactly one current edition, ${ms(t0)}`);
    if (bad) failures++;
    expect(`${name}: familyMembers of a missing family is empty`, familyMembers(b, 0x7ffffff0)?.length === 0);
  }
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
