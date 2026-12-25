import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Base } from '../base/base.js';
import { actsCited } from '../index/cited.js';
import { editions } from '../index/editions.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const base = Base.resolveBaseDir(ROOT) ? new Base(ROOT) : undefined;
const answers = base?.bank('PBI');

test('a consultation leads to the acts in force and to their articles', { skip: !answers?.has(347471) }, () => {
  // "Хочу уволиться на испытательном сроке ..."
  const acts = actsCited(base!, [{ bank: answers!, id: 347471 }], 3, 3, 60_000);
  assert.match(acts[0].bank.card(acts[0].id).title, /Трудовой кодекс/);
  assert.equal(acts[0].id, editions(base!.bank('LAW')!, 502632).inForceId);
  assert.ok(acts[0].places.some((p) => p.text.startsWith('Статья 71.')));
  assert.equal(acts[0].by, 1);
  assert.deepEqual(actsCited(base!, [], 3, 3, 1000), []);
});

test('a chain read once answers for every day', { skip: !base?.bank('LAW') }, () => {
  const law = base!.bank('LAW')!;
  const now = editions(law, 502632);
  const then = editions(law, now.inForceId!, '2015-06-01');
  assert.equal(now.family, then.family);
  assert.notEqual(now.inForceId, then.inForceId);
  assert.deepEqual(then, editions(new Base(ROOT).bank('LAW')!, now.inForceId!, '2015-06-01'));
  // What one caller does to the list is nothing to the next.
  now.editions[0].place = 'unknown';
  assert.notEqual(editions(law, 502632).editions[0].place, 'unknown');
});
