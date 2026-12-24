import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { bankGroup } from '../bankgroups.js';
import { asksForForm, formsFor } from '../search/similar.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const base = Base.resolveBaseDir(ROOT) ? new Base(ROOT) : undefined;
const banks = base?.installedBanks().filter((b) => bankGroup('формы')!.test(b.name) && !b.problem()) ?? [];

test('a request for a paper is told from a question about it', () => {
  for (const q of ['бланк доверенности', 'подготовь договор поставки', 'напиши исковое заявление о взыскании алиментов', 'как составить претензию продавцу', 'типовая форма трудового договора', 'нужен договор займа', 'заявление об увольнении по собственному желанию', 'акт о заливе квартиры', 'дкп машины', 'брачный контракт', 'дарственная на квартиру дочери', 'авансовый отчет', 'товарная накладная торг-12', 'образец товарной накладной', 'заявление приставам о розыске должника', 'отозвать заявление об увольнении', 'решение единственного участника о создании ООО'])
    assert.ok(asksForForm(q), q);
  for (const q of ['доверенность сколько действует', 'образец товара', 'приказ Минздрава 29н', 'форма сделки письменная', 'форма собственности жилья', 'срок подачи искового заявления', 'нужно ли согласие супруга на продажу', 'состав преступления', 'составитель протокола', 'муж не платит алименты', 'кто должен составить акт о несчастном случае', 'что будет, если не составить акт', 'штраф за отсутствие трудового договора установленного образца', 'подделка образца подписи в договоре'])
    assert.ok(!asksForForm(q), q);
});

test('the paper itself goes before its annexes, archives are left out', { skip: !banks.length }, () => {
  const titles = (q: string): string[] => formsFor(banks, q, 5).map((f) => f.bank.card(f.id).title ?? '');
  assert.match(titles('подготовь договор купли-продажи автомобиля')[0], /^Форма: Договор купли-продажи автомобиля/);
  assert.ok(titles('бланк приказа об увольнении по собственному желанию').every((t) => /Приказ/.test(t) && !/^Архив/.test(t)));
  assert.deepEqual(titles('бланк'), []);
  // Sums and terms are to be filled in; everyday words stand for those of the titles.
  assert.match(titles('составь договор найма квартиры за 45000 рублей в месяц')[0], /найма квартиры/);
  assert.match(titles('составить претензию застройщику за просрочку сдачи квартиры')[0], /неустойки за нарушение сроков/);
  assert.ok(titles('составь договор займа между физлицами на 500 тысяч рублей под 10 процентов').some((t) => /процентного займа между физическими лицами/.test(t)));
  assert.match(titles('образец согласия на выезд ребенка за границу')[0], /на выезд из/);
  // Dates, sums and everyday words do not hide the form of the paper.
  assert.match(titles('заявление об увольнении по собственному желанию с 15 января 2027 года')[0], /об увольнении по собственному желанию/);
  assert.match(titles('расписка в получении денег в долг 200000 рублей до 1 марта 2027 года')[0], /Расписка заемщика/);
  assert.match(titles('заявление на отпуск за свой счет')[0], /за свой счет|без сохранения/);
  assert.match(titles('согласие супруга на продажу квартиры')[0], /квартиры/);
  assert.match(titles('доверенность на машину')[0], /на управление/);
  // The opposite of what was asked for is not the first.
  assert.ok(!/без условия|не предусм/i.test(titles('составь трудовой договор с водителем, испытательный срок 3 месяца')[0]));
  assert.match(titles('заявление на увольнение без отработки')[0], /без отработки/);
  assert.doesNotMatch(titles('возражения на исковое заявление пропущен срок исковой давности')[0], /относительно заявления/);
  // The legal name for the one people use.
  assert.match(titles('договор аренды квартиры между физ лицами на 11 месяцев')[0], /найма квартиры между гражданами/);
  assert.match(titles('брачный контракт')[0], /^Форма: Брачный договор/);
  assert.match(titles('заявление о вступлении в наследство')[0], /принятии наследства/);
  assert.match(titles('иск о разводе есть несовершеннолетние дети')[0], /расторжении брака/);
  assert.match(titles('авансовый отчет')[0], /^Форма: Авансовый отчет/);
  assert.ok(!formsFor(banks, 'заявление в управляющую компанию о перерасчете за отопление', 5).some((f) => f.close));
  const close = (q: string): boolean => formsFor(banks, q, 5).some((f) => f.close);
  for (const q of ['акт о заливе квартиры соседями сверху', 'составь согласие на выезд ребенка за границу с бабушкой в Турцию', 'жалоба на соседей которые шумят ночью, образец']) assert.ok(close(q), q);
});
