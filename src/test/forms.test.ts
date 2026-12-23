import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { bankGroup } from '../bankgroups.js';
import { asksForForm, formsFor } from '../search/similar.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const base = Base.resolveBaseDir(ROOT) ? new Base(ROOT) : undefined;
const banks = base?.installedBanks().filter((b) => bankGroup('формы')!.test(b.name) && !b.problem()) ?? [];

test('a request for a paper is told from a question about it', () => {
  for (const q of ['бланк доверенности', 'подготовь договор поставки', 'напиши исковое заявление о взыскании алиментов', 'как составить претензию продавцу', 'типовая форма трудового договора', 'нужен договор займа'])
    assert.ok(asksForForm(q), q);
  for (const q of ['форма сделки письменная', 'форма собственности жилья', 'срок подачи искового заявления', 'нужно ли согласие супруга на продажу', 'состав преступления', 'составитель протокола', 'муж не платит алименты'])
    assert.ok(!asksForForm(q), q);
});

test('the paper itself goes before its annexes, archives are left out', { skip: !banks.length }, () => {
  const titles = (q: string): string[] => formsFor(banks, q, 5).map((f) => f.bank.card(f.id).title ?? '');
  assert.match(titles('подготовь договор купли-продажи автомобиля')[0], /^Форма: Договор купли-продажи автомобиля/);
  assert.ok(titles('бланк приказа об увольнении по собственному желанию').every((t) => /Приказ/.test(t) && !/^Архив/.test(t)));
  assert.deepEqual(titles('бланк'), []);
});
