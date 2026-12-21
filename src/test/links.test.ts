import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import {
  bankNumbers,
  bankTitle,
  incomingLinks,
  labelOfParagraph,
  linkKeyNumber,
  outgoingLinks,
  outgoingTargets,
  paragraphLabels,
  paragraphOfLabel,
} from '../index/links.js';

// Behaviour on the live Belarus base; skipped on machines without it.
const ROOT = process.env.CONSULTANT_TEST_BASE ?? 'D:\\Консультант Бел';
const available = Base.resolveBaseDir(ROOT) !== undefined;
const base = available ? new Base(ROOT) : undefined;
const bank = (name: string) => {
  const b = base!.bank(name);
  assert.ok(b, `${name} is installed`);
  return b;
};

test('bank numbers come from the files and cover every installed bank', { skip: !available }, () => {
  const numbers = bankNumbers(base!);
  const installed = base!.installedBanks();
  assert.equal(numbers.byName.size, installed.length);
  assert.equal(numbers.byNumber.size, installed.length);
  assert.deepEqual(numbers.conflicts, []);
  assert.equal(numbers.byNumber.get(numbers.byName.get('BELAW')!), 'BELAW');
  for (const b of installed) assert.equal(linkKeyNumber(base!, b), numbers.byName.get(b.name), `${b.name} key number`);
});

test('bank titles are read from the INI files', { skip: !available }, () => {
  assert.equal(bankTitle(bank('BELAW')), 'Беларусь');
  for (const b of base!.installedBanks()) assert.ok(bankTitle(b), `${b.name} has a title`);
});

test('outgoing: BEMLAW 148767 refers to a paragraph of BELAW 236241', { skip: !available }, () => {
  const links = outgoingLinks(base!, bank('BEMLAW'), 148767, { resolve: true });
  const link = links.find((l) => l.targetBank === 'BELAW' && l.targetId === 236241);
  assert.ok(link);
  assert.equal(link.targetLabel, 101801);
  assert.equal(link.targetCode, bankNumbers(base!).byName.get('BELAW')! + 1);
  assert.ok(link.inText && link.indexed && !link.internal);
  assert.notEqual(link.paragraph, null);
  assert.equal(link.anchor?.length, link.length);
  // The link text is cut out of the paragraph the reader would be shown.
  assert.equal(bank('BEMLAW').paragraphs(148767)[link.paragraph!].slice(link.start, link.start + link.length), link.anchor);

  const targets = outgoingTargets(base!, bank('BEMLAW'), 148767);
  assert.deepEqual(targets.map((t) => `${t.bank}:${t.id}`), ['BELAW:236241']);
  assert.deepEqual(targets[0].labels, [101801]);
});

test('outgoing: links inside the same document are returned only on request', { skip: !available }, () => {
  const b = bank('BEMLAW');
  const all = outgoingLinks(base!, b, 148767, { internal: true });
  assert.ok(all.length > outgoingLinks(base!, b, 148767).length);
  assert.ok(all.filter((l) => l.internal).every((l) => l.targetBank === 'BEMLAW' && l.targetId === 148767));
});

test('labels map to paragraphs and back', { skip: !available }, () => {
  const b = bank('BELAW');
  const labels = paragraphLabels(b, 236241);
  assert.ok(labels && labels.length >= b.paragraphs(236241).length);
  const index = paragraphOfLabel(b, 236241, 101801);
  assert.notEqual(index, null);
  assert.equal(labelOfParagraph(b, 236241, index!), 101801);
  assert.equal(paragraphOfLabel(b, 236241, 99), null);
});

test('incoming: the index agrees with the outgoing links of the sources', { skip: !available }, () => {
  const belaw = bank('BELAW');
  const bemlaw = bank('BEMLAW');
  const [whole] = incomingLinks(base!, belaw, 236241, { from: [bemlaw] });
  assert.ok(whole.ids.includes(148767));
  assert.deepEqual(whole.ids, [...whole.ids].sort((a, b) => a - b));
  // Every listed source really has such a link, with the indexed flag.
  for (const id of whole.ids) {
    assert.ok(outgoingLinks(base!, bemlaw, id).some((l) => l.indexed && l.targetBank === 'BELAW' && l.targetId === 236241), `BEMLAW ${id}`);
  }
  const [byLabel] = incomingLinks(base!, belaw, 236241, { from: [bemlaw], label: 101801 });
  assert.ok(byLabel.ids.includes(148767));
  assert.ok(byLabel.ids.length <= whole.ids.length);
  for (const id of byLabel.ids) {
    assert.ok(outgoingLinks(base!, bemlaw, id).some((l) => l.targetId === 236241 && l.targetLabel === 101801), `BEMLAW ${id}`);
  }
});

test('incoming: all banks, per-paragraph counts, nothing for an unused id', { skip: !available }, () => {
  const belaw = bank('BELAW');
  const all = incomingLinks(base!, belaw, 219268, { places: true });
  const from = (name: string) => all.find((x) => x.bank === name);
  assert.ok(from('BELAW')!.ids.length >= 598, 'BELAW sources');
  assert.ok(from('BEARB')!.ids.length >= 12, 'BEARB sources');
  assert.ok(all.every((x) => !x.error && x.ids.length > 0));
  const places = from('BELAW')!.places!;
  assert.ok(places.length > 100);
  assert.ok(places.every((p, i) => i === 0 || places[i - 1].documents >= p.documents));
  assert.deepEqual(incomingLinks(base!, belaw, 0x7ffffff0), []);
});
