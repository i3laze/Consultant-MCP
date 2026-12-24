import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Base } from '../base/base.js';
import { actText, bySuccession, changedParagraphs, changeHistory, compareTexts, narrow, parseScope, present, type Line } from '../index/changes.js';
import { editions, type Edition } from '../index/editions.js';

const ROOT = process.env.CONSULTANT_TEST_RUSSIA ?? 'D:\\Consultant';
const law = Base.resolveBaseDir(ROOT) === undefined ? undefined : new Base(ROOT).bank('LAW');

const BEFORE = ['Глава 1. Общее', 'Статья 1. Предмет', 'Срок равен трем годам.', 'Статья 2. Лица', 'Один.', 'Статья 3. Старая', 'Текст.', 'Статья 4. Лишняя', 'Текст.', 'Глава 2. Иное'];
const AFTER = [
  'Глава 1. Общее', 'Статья 1. Предмет', '(в ред. Федерального закона от 01.02.2026 N 5-ФЗ)', 'Срок равен пяти годам.',
  'Статья 2. Лица', 'Один.', 'Статья 2.1. Новая', '(введена Федеральным законом от 02.02.2026 N 6-ФЗ)', 'Текст.',
  'Статья 3. Утратила силу. - Федеральный закон от 03.02.2026 N 7-ФЗ.', 'Глава 2. Другое',
];

test('articles changed, added, repealed and removed, with the acts that did it', () => {
  const changes = compareTexts(actText(BEFORE), actText(AFTER));
  assert.deepEqual(changes.map((c) => [c.number, c.kind, c.acts]), [
    ['1', 'changed', ['от 01.02.2026 N 5-ФЗ']],
    ['2.1', 'added', ['от 02.02.2026 N 6-ФЗ']],
    ['3', 'repealed', ['от 03.02.2026 N 7-ФЗ']],
    ['4', 'removed', []],
  ]);
  assert.deepEqual([changes[0].was.map((l) => l.text), changes[0].now.map((l) => l.text)], [['Срок равен трем годам.'], ['Срок равен пяти годам.']], 'the note is not a change of the norm');
  const of = (scope: string) => compareTexts(narrow(actText(BEFORE), parseScope(scope)), narrow(actText(AFTER), parseScope(scope))).map((c) => c.number);
  assert.deepEqual([of('2-1'), of('2'), of('ст. 1, 3'), of('глава 1'), of('3, глава 2'), of('глава 1 и 9')], [['2.1'], [], ['1', '3'], ['1', '2.1', '3', '4'], ['3'], ['1', '2.1', '3', '4']]);
});

test('an act without articles is compared as a whole; a new note alone is no change', () => {
  assert.deepEqual(compareTexts(actText(['1. Один']), actText(['1. Один', '2. Два'])).map((c) => [c.number, c.kind, c.now]), [['', 'changed', [{ text: '2. Два', at: 1, part: '2', head: 'part' }]]]);
  assert.deepEqual(compareTexts(actText(['1. Один']), actText(['1. Один', '(п. 1 в ред. Приказа от 01.02.2026 N 5)'])), []);
});

test('a sentence that stands in two parts and changes in one of them', () => {
  const act = (first: string, second: string) => actText(['Статья 1. Штрафы', '1. Одно', first, '2. Другое', second]);
  const [c, ...more] = compareTexts(act('штраф 1000 рублей.', 'штраф 1000 рублей.'), act('штраф 1000 рублей.', 'штраф 1500 рублей.'));
  assert.equal(more.length, 0);
  assert.deepEqual([c.was, c.now], [[{ text: 'штраф 1000 рублей.', at: 4, part: '2' }], [{ text: 'штраф 1500 рублей.', at: 4, part: '2' }]]);
});

test('the sections of an annex are compared with it', () => {
  const act = (line: string) => actText(['Статья 1. Предмет', 'Текст', 'Приложение', 'Раздел I', 'Перечень', 'Раздел II', line]);
  assert.deepEqual(compareTexts(act('Старое'), act('Новое')).map((c) => [c.number, c.kind]), [['Приложение', 'changed']]);
});

test('punctuation alone is no change, a number is', () => {
  const differ = (a: string, b: string) => compareTexts(actText([a]), actText([b])).length > 0;
  assert.equal(differ('финансово - хозяйственной;', 'финансово-хозяйственной.'), false);
  assert.equal(differ('Ставка 1,5 процента', 'Ставка 15 процентов'), true);
  assert.equal(differ('в размере 1,5', 'в размере 15'), true);
});

test('a point of an act without articles, with the points below it', () => {
  const text = actText(['3. Общее', '3.2. Старое', 'абзац', '3.2.1. Ниже', '3.3. Иное']);
  assert.deepEqual([...narrow(text, parseScope('п. 3.2')).values()].map((u) => u.lines.map((l) => l.at)), [[1, 2, 3]]);
  assert.equal(narrow(text, parseScope('9')).size, 0);
});

const lines = (...texts: string[]): Line[] => {
  const unit = actText(texts).get('')!;
  return unit.lines;
};

test('changed paragraphs are paired and cut to the words that differ', () => {
  const filler = 'слово '.repeat(60);
  const [pair, extra] = changedParagraphs({ was: lines(`1. ${filler}три года ${filler}конец`), now: lines(`1. ${filler}пять лет ${filler}конец, а по налогам - десять лет`, 'Новый абзац.') }, 300);
  assert.ok(pair.was!.startsWith('… ') && pair.was!.includes('три года') && pair.was!.length < 310);
  assert.ok(pair.now!.includes('пять лет') && pair.now!.endsWith('а по налогам - десять лет'), 'every change of a long paragraph is shown');
  assert.deepEqual([pair.part, pair.paragraph], ['1', 0]);
  assert.deepEqual(extra, { part: '1', paragraph: 1, now: 'Новый абзац.' });
});

test('the penalty of a new part is not set against that of another part', () => {
  const penalty = (n: string) => `влечет наложение административного штрафа на граждан в размере ${n} рублей`;
  const got = changedParagraphs({ was: lines('6. Старый состав', penalty('300')).slice(1), now: lines('4.1. Реклама по сетям связи', penalty('500')) }, 300);
  assert.deepEqual(got.map((p) => [p.part, p.was !== undefined, p.now !== undefined]).sort(), [['4.1', false, true], ['4.1', false, true], ['6', true, false]]);
  // The same text under another number is the same part.
  const [moved] = changedParagraphs({ was: lines('5. Срок не может быть более трех лет со дня заключения договора'), now: lines('6. Срок не может быть более пяти лет со дня заключения договора') }, 300);
  assert.ok(moved.was && moved.now);
});

test('editions follow each other by the day they take effect', () => {
  const e = (id: number, from: string | null, editionDate: string) => ({ id, from, editionDate }) as Edition;
  assert.deepEqual(bySuccession([e(1, null, '2010-01-01'), e(2, '2026-09-01', '2026-01-01'), e(3, '2026-02-01', '2026-02-01')]).map((x) => x.id), [1, 3, 2]);
});

test('the Civil Code: history of article 196', { skip: !law }, async () => {
  const chain = editions(law!, 536617, '2026-10-30').editions;
  const h = await changeHistory(law!, chain, { scope: parseScope('196'), since: '2013-01-01', until: '2026-06-30', timeLimit: 60_000, maxEntries: 40 });
  assert.deepEqual(h.entries.map((x) => x.edition.id), [536617, 153956, 146225]);
  assert.equal(h.stoppedAt, undefined);
  const all = await changeHistory(law!, chain, { scope: parseScope('196'), until: '2026-06-30', timeLimit: 60_000, maxEntries: 40 });
  assert.equal(all.entries.length, 3);
  assert.ok(all.compared > 100);
  const cut = await changeHistory(law!, chain, { since: '2013-01-01', until: '2026-06-30', timeLimit: 60_000, maxEntries: 1 });
  assert.equal(cut.entries.length, 1);
  assert.ok(cut.stoppedAt! < '2026-06-10');
});

test('articles and chapters of one question, and which of them the text has', () => {
  assert.deepEqual(parseScope('145, глава 26.2'), { articles: ['145'], chapters: ['26-2'] });
  assert.deepEqual(parseScope('глава 26.2, 145'), { articles: ['145'], chapters: ['26-2'] });
  assert.deepEqual(parseScope('главы 26.2 и 26.5; статья 145'), { articles: ['145'], chapters: ['26-2', '26-5'] });
  assert.deepEqual(present(actText(AFTER), parseScope('2.1, 77, глава 1, глава 8')), ['2.1', 'глава 1']);
});

test('a point that now reads as another one of the article did not go away', () => {
  const before = actText(['Статья 1. Счет', '1. Состав:', '1) количество товара;', '2. Сводный счет:', '1) количество товара.']);
  const after = actText(['Статья 1. Счет', '1. Состав:', '1) количество товара;', '2. Сводный счет:', '1) количество товара;', '2) цена.']);
  const [change] = compareTexts(before, after);
  assert.deepEqual([change.was, change.now.map((l) => l.text)], [[], ['2) цена.']]);
});

test('a law that amended the article before is named by the note under the paragraph', () => {
  const note = '(в ред. Федерального закона от 28.11.2025 N 425-ФЗ)';
  const old = '(в ред. Федерального закона от 27.07.2010 N 229-ФЗ)';
  const both = '(в ред. Федеральных законов от 27.07.2010 N 229-ФЗ, от 28.11.2025 N 425-ФЗ)';
  const [change] = compareTexts(actText(['Статья 1. Счет', '1. Первый.', note, '2. Утверждает Правительство.', old]), actText(['Статья 1. Счет', '1. Первый.', note, '2. Утверждает служба.', both]));
  assert.deepEqual(change.acts, ['от 28.11.2025 N 425-ФЗ']);
});

test('the line left in the place of a paragraph is a note, not a text', () => {
  const [change] = compareTexts(actText(['Статья 1. Вычет', 'Первый.', 'Второй абзац.']), actText(['Статья 1. Вычет', 'Первый.', 'Абзац утратил силу с 1 января 2025 года. - Федеральный закон от 12.07.2024 N 176-ФЗ.']));
  assert.deepEqual([change.acts, change.was.map((l) => l.text), change.now], [['от 12.07.2024 N 176-ФЗ'], ['Второй абзац.'], []]);
  assert.deepEqual(compareTexts(actText(['Статья 1. Вычет', 'Первый.']), actText(['Статья 1. Вычет', 'Первый.', 'Абзац исключен. - Федеральный закон от 29.12.2000 N 166-ФЗ.'])), []);
});

test('steps of a scale cut anew are not set against each other', () => {
  const [change] = compareTexts(
    actText(['Статья 1. Пошлина', 'до 100 000 рублей - 400 рублей;', 'от 200 001 рубля до 1 000 000 рублей - 5 200 рублей плюс 1 процент;']),
    actText(['Статья 1. Пошлина', 'до 100 000 рублей - 4000 рублей;', 'от 10 000 001 рубля до 50 000 000 рублей - 325 000 рублей плюс 1 процент;']),
  );
  assert.deepEqual(changedParagraphs(change, 500).map((p) => [p.was?.slice(0, 12), p.now?.slice(0, 12)]).sort(), [['до 100 000 р', 'до 100 000 р'], ['от 200 001 р', undefined], [undefined, 'от 10 000 00']].sort());
});

test('a note that got a number, a paragraph after a list, a number written together', () => {
  const [change] = compareTexts(actText(['Статья 1. Штраф', '1. Одно - 6 000 рублей.', 'Примечание. За нарушение отвечают как юридические лица.']), actText(['Статья 1. Штраф', '1. Одно - 6000 рублей.', 'Примечания:', '1. За нарушение отвечают как юридические лица.', '2. Новое.']));
  assert.deepEqual([change.was, change.now.map((l) => l.text)], [[], ['2. Новое.']]);
  const list = actText(['Статья 1. Работа', 'Допускается:', '1) первое;', '2) второе.', 'Продолжительность не более 4 часов.']).get('1')!.lines;
  assert.deepEqual(list.map((l) => l.point), [undefined, undefined, '1', '2', undefined]);
});

test('rows of an annex are known by their numbers, each annex is compared with itself', () => {
  const act = (rows: string[], other: string) => actText(['1. Правила.', 'Приложение 1', 'Знаки', ...rows, 'Приложение 2', 'Строки', other]);
  const changes = compareTexts(
    act(['3.10 "Движение пешеходов запрещено".', '3.33 "Движение с грузом запрещено".'], '3.10 "Старое".'),
    act(['3.10 "Движение пешеходов запрещено". Запрещается и иное.', '3.33 "Движение с грузом запрещено".', '3.34 "Движение автобусов запрещено".'], '3.10 "Старое".'),
  );
  assert.equal(changes.length, 1);
  assert.deepEqual(changedParagraphs(changes[0], 500).map((p) => [p.part, p.was?.slice(0, 20), p.now?.slice(0, 20)]), [['3.10', '3.10 "Движение пешех', '3.10 "Движение пешех'], ['3.34', undefined, '3.34 "Движение автоб']]);
});

test('points put in later have a number in brackets', () => {
  const text = actText(['7. Общее', '7(4). Новое', 'абзац', '8. Иное']);
  assert.deepEqual([...narrow(text, parseScope('7(4)')).values()].map((u) => u.lines.map((l) => l.at)), [[1, 2]]);
});

test('a sentence is compared within its own part, though it now stands in the next one', () => {
  const [change] = compareTexts(
    actText(['Статья 1. Штрафы', '6. Стоянка -', 'влечет штраф в размере 500 рублей.', '7. Движение -', 'влечет штраф в размере 5000 рублей.']),
    actText(['Статья 1. Штрафы', '6. Стоянка -', 'влечет штраф в размере 5000 рублей.', '7. Движение -', 'влечет штраф в размере 7500 рублей.']),
  );
  assert.deepEqual(changedParagraphs(change, 500).map((p) => [p.part, p.was, p.now]), [
    ['6', 'влечет штраф в размере 500 рублей.', 'влечет штраф в размере 5000 рублей.'],
    ['7', 'влечет штраф в размере 5000 рублей.', 'влечет штраф в размере 7500 рублей.'],
  ]);
});

test('renumbered parts keep their text, a new one is new', () => {
  const [change] = compareTexts(
    actText(['Статья 1. Счет', '1. Первая часть о порядке учета товаров.', '2. Вторая часть о сроках хранения товаров.', 'Абзац второй части.']),
    actText(['Статья 1. Счет', '1. Первая часть о порядке учета товаров.', '2. Утверждает правила уполномоченная служба.', '3. Вторая часть о сроках хранения товаров.', 'Абзац второй части.']),
  );
  assert.deepEqual(changedParagraphs(change, 500).map((p) => [p.part, p.was?.slice(0, 9), p.now?.slice(0, 12)]), [['2', undefined, '2. Утверждае'], ['3', '2. Вторая', '3. Вторая ча']]);
});

test('an inserted paragraph does not take the old text of the next one', () => {
  const old = 'Положения настоящего пункта применяются также при проведении капитального строительства объектов.';
  const added = 'Положения настоящего пункта применяются при получении средств в виде капитального гранта из бюджета.';
  const now = 'Положения настоящего пункта применяются также при приобретении имущества, проведении капитального строительства объектов.';
  const [change] = compareTexts(actText(['Статья 1. Налог', old]), actText(['Статья 1. Налог', added, now]));
  assert.deepEqual(changedParagraphs(change, 1000).map((p) => [p.was, p.now]), [[undefined, added], [old, now]]);
});

test('the act and the rules it approves number their points apart, a moved point names its former number', () => {
  const act = (own: string, rule: string): string[] => ['1. Утвердить правила.', `5. ${own}`, 'Утверждены', 'постановлением Правительства', 'ПРАВИЛА', 'ХРАНЕНИЯ', '1. Общее.', `5. ${rule}`];
  const [before, after] = [actText(act('Срок до 2026 г.', 'Хранить на складе.')), actText(act('Срок до 2032 г.', 'Хранить в шкафу.'))];
  assert.deepEqual(compareTexts(before, after).map((c) => c.number), ['', 'ПРАВИЛА ХРАНЕНИЯ']);
  assert.deepEqual(compareTexts(narrow(before, parseScope('5')), narrow(after, parseScope('5'))).map((c) => c.number), ['5', '5, ПРАВИЛА ХРАНЕНИЯ']);
  const text = 'Газовые баллоны располагаются вне зданий в шкафах у глухого простенка стены';
  const [change] = compareTexts(actText(['1. Общее.', `57. ${text}.`]), actText(['1. Общее.', `40(1). ${text} на видных местах.`]));
  assert.deepEqual(changedParagraphs(change, 500).map((p) => [p.part, p.was_part]), [['40(1)', '57']]);
});

test('a changed cell is shown with its row, a dash is a cell', () => {
  const table = (...rows: string[]): string[] => ['1. Общее.', 'Приложение 7', '1.', 'Топор', '1', '1', '2.', 'Багор', '1', '-', ...rows];
  const [change] = compareTexts(actText(table('3.', 'Ведро', '2', '1')), actText(table('3.', 'Ведро', '2', '-')));
  assert.deepEqual(changedParagraphs(change, 500).map((p) => [p.row, p.was, p.now]), [['3', '3. | Ведро | 2 | 1', '3. | Ведро | 2 | -']]);
});

test('annexes of an act without articles, their notes and the cells of their tables', () => {
  const table = (x: string): string[] => ['1. Общие положения.', 'Приложение N 1(1)', 'Год', 'Срок', '2019', '6 месяцев', '2020', '12 месяцев', '2021', x, '2022', '30 месяцев'];
  const scope = parseScope('приложение N 1(1)');
  const before = actText(table('18 месяцев'));
  const after = actText(table('30 месяцев'), new Map([[2, 'Список изменяющих документов (в ред. Постановления Правительства РФ от 05.11.2026 N 1458)']]));
  assert.equal(present(after, scope).length, 1);
  const [change] = compareTexts(narrow(before, scope), narrow(after, scope));
  assert.deepEqual(change.acts, ['от 05.11.2026 N 1458']);
  assert.deepEqual(changedParagraphs(change, 500).map((p) => [p.was, p.now]), [['2021 | 18 месяцев', '2021 | 30 месяцев']]);
});

test('a fee of one point is not set against that of another', () => {
  const people = (n: string): string => `для физических лиц - ${n} рублей;`;
  const firms = (n: string): string => `для организаций - ${n} рублей;`;
  const contracts = '2) при подаче искового заявления по спорам, возникающим при заключении договоров';
  const orders = 'при подаче заявления об оспаривании нормативных правовых актов органов власти:';
  const [change] = compareTexts(
    actText(['Статья 1. Пошлина', '1. Уплачивается в следующих размерах:', `${contracts}, - 6 000 рублей;`, `2.1) ${orders}`, people('300'), firms('2 000')]),
    actText(['Статья 1. Пошлина', '1. Уплачивается в следующих размерах:', `${contracts}:`, people('15 000'), firms('50 000'), `5) ${orders}`, people('10 000'), firms('60 000')]),
  );
  const shown = changedParagraphs(change, 500).map((p) => [p.point, p.was, p.now]);
  assert.deepEqual(shown.filter(([, , now]) => now === people('15 000') || now === firms('50 000')), [['2)', undefined, people('15 000')], ['2)', undefined, firms('50 000')]]);
  assert.deepEqual(shown.filter(([point]) => point === '5)'), [['5)', people('300'), people('10 000')], ['5)', firms('2 000'), firms('60 000')]]);
});

test('points of the notes of an article are no parts of it', () => {
  const [change] = compareTexts(actText(['Статья 1. Счет', '1. Часть.']), actText(['Статья 1. Счет', '1. Часть.', 'Примечания. 1. Под счетом понимается запись.', '2. Для целей статьи запись ведется.']));
  assert.deepEqual(changedParagraphs(change, 500).map((p) => p.part), ['примечание 1', 'примечание 2']);
});

test('the act named in the text of a repealed point, a heading pushed down by new points', () => {
  const [change] = compareTexts(
    actText(['1. Порядок учета.', 'Правила хранения', '2. Срок хранения.']),
    actText(['1. Порядок учета.', '1.1. Новый порядок описи.', 'Правила хранения', '2. Утратил силу. - Постановление Правительства РФ от 12.06.2024 N 792.']),
  );
  assert.deepEqual(change.acts, ['от 12.06.2024 N 792']);
  assert.ok(![...change.was, ...change.now].some((l) => l.text === 'Правила хранения'));
});

test('annexes in a list', () => {
  assert.deepEqual(parseScope('приложение 3, 4').articles, parseScope('приложение 3, приложение 4').articles);
  assert.deepEqual(parseScope('приложение 3, п. 4').articles, ['ПРИЛОЖЕНИЕ-3', '4']);
});

test('points of a chapter put in later, 2(2).6', () => {
  const act = (days: string): string[] => ['2. Общее', 'Глава 2(2). Новая', '2(2).5. Один.', `2(2).6. Срок ${days} дней.`, '3. Иное'];
  const was = actText(act('пять'));
  const now = actText(act('семь'));
  const [change] = compareTexts(was, now);
  assert.deepEqual(change.now.map((l) => l.part), ['2(2).6']);
  assert.equal(compareTexts(narrow(was, parseScope('2(2).6')), narrow(now, parseScope('2(2).6'))).length, 1);
  assert.equal(compareTexts(narrow(was, parseScope('глава 2(2)')), narrow(now, parseScope('глава 2(2)'))).length, 1);
  assert.equal(compareTexts(narrow(was, parseScope('2(2).5')), narrow(now, parseScope('2(2).5'))).length, 0);
});
