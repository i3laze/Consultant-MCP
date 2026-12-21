import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { cardDate, editions, familyMembers } from '../index/editions.js';

// Behaviour on the live Belarus base; skipped on machines without it.
const ROOT = process.env.CONSULTANT_TEST_BASE ?? 'D:\\Консультант Бел';
const available = Base.resolveBaseDir(ROOT) !== undefined;
const base = available ? new Base(ROOT) : undefined;
const bank = (name: string) => {
  const b = base!.bank(name);
  assert.ok(b, `${name} is installed`);
  return b;
};

test('card dates: packed, not set, and the 4-byte form for years past 2037', () => {
  assert.equal(cardDate(Buffer.from('9ffb', 'hex')), '2035-12-31');
  assert.equal(cardDate(Buffer.from('0101', 'hex')), null);
  assert.equal(cardDate(Buffer.from('9f7b3308', 'hex')), '2099-12-31');
  assert.equal(cardDate(Buffer.from('c610fe07', 'hex')), '2046-06-06');
  assert.equal(cardDate(undefined), null);
  assert.equal(cardDate(Buffer.alloc(3)), null);
});

test('Labour Code: one chain, ordered, one current edition, in force by validity dates', { skip: !available }, () => {
  const b = bank('BELAW');
  const chain = editions(b, 219268, '2026-10-30');
  assert.equal(chain.family, 33020);
  assert.ok(chain.complete);
  assert.ok(chain.editions.length >= 43);
  assert.equal(chain.status, 'in force');
  assert.equal(chain.currentId, 219268);
  assert.equal(chain.inForceId, 219268);
  assert.equal(chain.basis, 'validity');
  assert.equal(chain.editions.filter((e) => e.current).length, 1);
  assert.equal(chain.editions.filter((e) => e.inForce).length, 1);
  assert.equal(chain.editions[0].id, 33020);
  const dates = chain.editions.map((e) => e.editionDate ?? '');
  assert.deepEqual(dates, [...dates].sort());
  const mine = chain.editions.find((e) => e.id === 219268)!;
  assert.deepEqual([mine.editionDate, mine.from, mine.to, mine.place], ['2025-12-09', '2026-01-01', '2027-06-30', 'current']);
  // Every member names the same first edition on its card.
  for (const e of chain.editions) {
    const f = b.cardFields(e.id).get(19)!;
    assert.equal(f.readUInt32LE(0) || e.id, 33020);
  }
});

test('the same chain is returned from any of its editions; other dates pick other editions', { skip: !available }, () => {
  const b = bank('BELAW');
  const now = editions(b, 219268, '2026-10-30');
  const viaFirst = editions(b, 33020, '2026-10-30');
  assert.deepEqual(viaFirst.editions.map((e) => e.id), now.editions.map((e) => e.id));
  const past = editions(b, 219268, '2020-06-01');
  assert.equal(past.basis, 'validity');
  assert.notEqual(past.inForceId, 219268);
  const then = past.editions.find((e) => e.id === past.inForceId)!;
  assert.ok(then.from! <= '2020-06-01' && (then.openEnded || then.to! >= '2020-06-01'));
  const future = editions(b, 219268, '2027-08-01');
  const next = future.editions.find((e) => e.id === future.inForceId)!;
  assert.equal(next.place, 'future');
  assert.ok(next.openEnded && next.to === null);
});

test('a document without other editions is a chain of one', { skip: !available }, () => {
  const chain = editions(bank('BEMLAW'), 148767, '2026-10-30');
  assert.deepEqual(chain.editions.map((e) => e.id), [148767]);
  assert.equal(chain.family, 148767);
  assert.equal(chain.currentId, 148767);
  assert.equal(chain.status, 'in force');
  // No validity dates on the card: the answer is flagged as derived from the edition date.
  assert.equal(chain.basis, 'edition date');
  assert.equal(chain.inForceId, 148767);
  assert.equal(editions(bank('BEMLAW'), 148767, '2020-01-01').inForceId, null);
});

test('a bank whose cards carry no edition field still answers', { skip: !available }, () => {
  const b = bank('BEARB');
  const id = b.ids().next().value as number;
  const chain = editions(b, id);
  assert.deepEqual(chain.editions.map((e) => e.id), [id]);
  assert.ok(chain.complete);
});

test('family index: unknown family is empty, bad date is rejected', { skip: !available }, () => {
  assert.deepEqual(familyMembers(bank('BELAW'), 0x7ffffff0), []);
  assert.throws(() => editions(bank('BELAW'), 219268, '30.10.2026'), /YYYY-MM-DD/);
  assert.throws(() => editions(bank('BELAW'), 0x7ffffff0));
});
