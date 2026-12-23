import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import {
  bankNumbers,
  incomingLinks,
  labelOfParagraph,
  linkKeyNumber,
  outgoingLinks,
  outgoingTargets,
  paragraphLabels,
  paragraphOfLabel,
} from '../index/links.js';

// Behaviour on the live Russian base; skipped on machines without it. The base is updated every month:
// fixed ids belong to documents that stay, and dates are named, so an update does not change the answers.
const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const available = Base.resolveBaseDir(ROOT) !== undefined;
const base = available ? new Base(ROOT) : undefined;
const bank = (name: string) => {
  const b = base!.bank(name);
  assert.ok(b, `${name} is installed`);
  return b;
};

/** A commentary with a link to a paragraph of the act LAW 25574, and the Labour Code in force in the autumn of 2026. */
const SOURCE = 3;
const ACT = 25574;
const LABEL = 100225;
const LABOUR_CODE = 527116;

test('bank numbers come from the files and cover every installed bank', { skip: !available }, () => {
  const numbers = bankNumbers(base!);
  const installed = base!.installedBanks();
  assert.equal(numbers.byName.size, installed.length);
  assert.equal(numbers.byNumber.size, installed.length);
  assert.deepEqual(numbers.conflicts, []);
  assert.equal(numbers.byNumber.get(numbers.byName.get('LAW')!), 'LAW');
});

test('every bank has a number of its own in link keys', { skip: !available }, () => {
  const seen = new Map<number, string>();
  for (const name of ['LAW', 'MLAW', 'QUEST', 'PAP', 'ARB', 'ACN', 'PBI', 'CJI', 'KSOJ004', 'RAPS003', 'EXP', 'PPVS']) {
    const number = linkKeyNumber(base!, bank(name));
    assert.notEqual(number, undefined, name);
    assert.equal(seen.get(number!), undefined, `${name} and ${seen.get(number!)} share ${number}`);
    seen.set(number!, name);
  }
});

// PSR has no text links between its own documents: its number is found from the keys of its index.
test('a bank without text links of its own still has a key number', { skip: !available }, () => {
  const psr = bank('PSR');
  assert.notEqual(linkKeyNumber(base!, psr), undefined);
  // A monthly update rewrites this document: whatever it links to in its own bank, the newest of it here.
  const target = Math.max(...outgoingLinks(base!, psr, 2556).filter((l) => l.targetBank === 'PSR').map((l) => l.targetId));
  const [links] = incomingLinks(base!, psr, target, { from: [psr] });
  assert.ok(links.ids.includes(2556));
});

test('outgoing: a link of the text names its target paragraph', { skip: !available }, () => {
  const b = bank('PBI');
  const links = outgoingLinks(base!, b, SOURCE, { resolve: true });
  const link = links.find((l) => l.targetBank === 'LAW' && l.targetId === ACT && l.targetLabel === LABEL);
  assert.ok(link);
  assert.equal(link.targetCode, bankNumbers(base!).byName.get('LAW')! + 1);
  assert.ok(link.inText && link.indexed && !link.internal);
  assert.notEqual(link.paragraph, null);
  assert.equal(link.anchor?.length, link.length);
  // The link text is cut out of the paragraph the reader would be shown.
  assert.equal(b.paragraphs(SOURCE)[link.paragraph!].slice(link.start, link.start + link.length), link.anchor);
  const target = outgoingTargets(base!, b, SOURCE).find((t) => t.bank === 'LAW' && t.id === ACT);
  assert.ok(target?.labels.includes(LABEL));
});

test('outgoing: links inside the same document are returned only on request', { skip: !available }, () => {
  const b = bank('MLAW');
  const all = outgoingLinks(base!, b, 240, { internal: true });
  assert.ok(all.length > outgoingLinks(base!, b, 240).length);
  assert.ok(all.filter((l) => l.internal).every((l) => l.targetBank === 'MLAW' && l.targetId === 240));
});

test('outgoing: link tables with 2-byte field ids (court practice)', { skip: !available }, () => {
  assert.ok(outgoingLinks(base!, bank('RGSS'), 9152).some((l) => l.targetBank === 'LAW' && l.targetId === 148890));
});

test('labels map to paragraphs and back', { skip: !available }, () => {
  const b = bank('LAW');
  const labels = paragraphLabels(b, ACT);
  assert.ok(labels && labels.length >= b.paragraphs(ACT).length);
  const index = paragraphOfLabel(b, ACT, LABEL);
  assert.notEqual(index, null);
  assert.equal(labelOfParagraph(b, ACT, index!), LABEL);
  assert.equal(paragraphOfLabel(b, ACT, 99), null);
});

test('incoming: the index agrees with the outgoing links of the sources', { skip: !available }, () => {
  const law = bank('LAW');
  for (const name of ['PBI', 'RAPS017', 'CJI']) {
    const from = bank(name);
    const [whole] = incomingLinks(base!, law, ACT, { from: [from] });
    assert.ok(whole?.ids.length, name);
    assert.deepEqual(whole.ids, [...whole.ids].sort((a, b) => a - b));
    // The listed sources really have such a link, with the indexed flag.
    for (const id of whole.ids.slice(0, 60)) {
      assert.ok(outgoingLinks(base!, from, id).some((l) => l.indexed && l.targetBank === 'LAW' && l.targetId === ACT), `${name} ${id}`);
    }
  }
  const pbi = bank('PBI');
  const [whole] = incomingLinks(base!, law, ACT, { from: [pbi] });
  const [byLabel] = incomingLinks(base!, law, ACT, { from: [pbi], labels: [LABEL] });
  assert.ok(byLabel.ids.includes(SOURCE));
  assert.ok(byLabel.ids.length <= whole.ids.length);
  for (const id of byLabel.ids) {
    assert.ok(outgoingLinks(base!, pbi, id).some((l) => l.targetId === ACT && l.targetLabel === LABEL), `PBI ${id}`);
  }
});

// The page table of a large index is packed: read as missing, it gave no links at all.
test('incoming: all banks, per-paragraph counts, nothing for an unused id', { skip: !available }, () => {
  const law = bank('LAW');
  const all = incomingLinks(base!, law, LABOUR_CODE, { places: true });
  const from = (name: string) => all.find((x) => x.bank === name);
  assert.ok(from('LAW')!.ids.length >= 1000, 'LAW sources');
  assert.ok(from('PAP')!.ids.length >= 1000, 'PAP sources');
  assert.ok(all.every((x) => !x.error && x.ids.length > 0));
  const places = from('LAW')!.places!;
  assert.ok(places.length > 100);
  assert.ok(places.every((p, i) => i === 0 || places[i - 1].documents >= p.documents));
  assert.deepEqual(incomingLinks(base!, law, 0x7ffffff0), []);
});
