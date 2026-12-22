import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { cardDate, editions, familyMembers } from '../index/editions.js';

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

/** Labour Code of Russia: its first edition, and the one in force on the day ON. */
const FIRST = 34683;
const IN_FORCE = 527116;
const ON = '2026-10-30';

test('card dates: packed, not set, and the 4-byte form for years past 2037', () => {
  assert.equal(cardDate(Buffer.from('9ffb', 'hex')), '2035-12-31');
  assert.equal(cardDate(Buffer.from('0101', 'hex')), null);
  assert.equal(cardDate(Buffer.from('9f7b3308', 'hex')), '2099-12-31');
  assert.equal(cardDate(Buffer.from('c610fe07', 'hex')), '2046-06-06');
  assert.equal(cardDate(undefined), null);
  assert.equal(cardDate(Buffer.alloc(3)), null);
});

test('Labour Code: one chain, ordered, one current edition, in force by validity dates', { skip: !available }, () => {
  const b = bank('LAW');
  const chain = editions(b, FIRST, ON);
  assert.equal(chain.family, FIRST);
  assert.ok(chain.complete);
  assert.ok(chain.editions.length >= 145);
  assert.equal(chain.status, 'in force');
  assert.ok(chain.currentId! >= IN_FORCE);
  assert.equal(chain.inForceId, IN_FORCE);
  assert.equal(chain.basis, 'validity');
  assert.equal(chain.editions.filter((e) => e.current).length, 1);
  assert.equal(chain.editions.filter((e) => e.inForce).length, 1);
  assert.equal(chain.editions[0].id, FIRST);
  const dates = chain.editions.map((e) => e.editionDate ?? '');
  assert.deepEqual(dates, [...dates].sort());
  const mine = chain.editions.find((e) => e.id === IN_FORCE)!;
  assert.deepEqual([mine.editionDate, mine.from], ['2026-05-25', '2026-09-01']);
  // Every member names the same first edition on its card.
  for (const e of chain.editions) {
    const f = b.cardFields(e.id).get(19)!;
    assert.equal(f.readUInt32LE(0) || e.id, FIRST);
  }
});

test('the same chain is returned from any of its editions; other dates pick other editions', { skip: !available }, () => {
  const b = bank('LAW');
  const now = editions(b, IN_FORCE, ON);
  const viaFirst = editions(b, FIRST, ON);
  assert.deepEqual(viaFirst.editions.map((e) => e.id), now.editions.map((e) => e.id));
  const past = editions(b, IN_FORCE, '2020-06-01');
  assert.equal(past.basis, 'validity');
  assert.equal(past.inForceId, 351274);
  const then = past.editions.find((e) => e.id === past.inForceId)!;
  assert.ok(then.from! <= '2020-06-01' && (then.openEnded || then.to! >= '2020-06-01'));
  // The last edition has no end date and is in force on any later day.
  const future = editions(b, IN_FORCE, '2036-01-01');
  const last = future.editions[future.editions.length - 1];
  assert.equal(future.inForceId, last.id);
  assert.ok(last.openEnded && last.to === null);
});

test('a document without other editions is a chain of one', { skip: !available }, () => {
  const chain = editions(bank('LAW'), 102200, ON);
  assert.deepEqual(chain.editions.map((e) => e.id), [102200]);
  assert.equal(chain.family, 102200);
  assert.equal(chain.currentId, 102200);
  assert.equal(chain.status, 'in force');
  // No validity dates on the card: the answer is flagged as derived from the edition date.
  assert.equal(chain.basis, 'edition date');
  assert.equal(chain.inForceId, 102200);
  assert.equal(editions(bank('LAW'), 102200, '2010-01-01').inForceId, null);
});

test('a bank whose cards carry no edition field still answers', { skip: !available }, () => {
  const b = bank('QUEST');
  const id = b.ids().next().value as number;
  const chain = editions(b, id);
  assert.deepEqual(chain.editions.map((e) => e.id), [id]);
  assert.ok(chain.complete);
});

test('family index: unknown family is empty, bad date is rejected', { skip: !available }, () => {
  assert.deepEqual(familyMembers(bank('LAW'), 0x7ffffff0), []);
  assert.throws(() => editions(bank('LAW'), IN_FORCE, '30.10.2026'), /YYYY-MM-DD/);
  assert.throws(() => editions(bank('LAW'), 0x7ffffff0));
});
