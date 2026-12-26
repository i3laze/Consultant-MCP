import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markedAt, markPictures } from '../format/pictures.js';

test('a value drawn as a picture leaves a mark', () => {
  assert.equal(markPictures('допускается увеличение уклона до  при длине до 5,0 м'), 'допускается увеличение уклона до {рисунок} при длине до 5,0 м');
  assert.equal(markPictures('с уклоном не более  (1:12,5).'), 'с уклоном не более {рисунок} (1:12,5).');
  assert.equal(markPictures('поперечный уклон от 5 до .'), 'поперечный уклон от 5 до {рисунок}.');
  assert.equal(markPictures('где  - масса груза, кг'), 'где {рисунок} - масса груза, кг');
});

test('two spaces before a common word are of the typist, unless a sign tells of a value', () => {
  for (const p of ['Приказами Минюста России от  25 января 2002 г. N 22', 'в  связи с изменением', 'на  основании', 'не более  15 см', 'и  Министерства финансов']) assert.equal(markPictures(p), p);
  assert.equal(markPictures('элементы с поворотом на  (180°)'), 'элементы с поворотом на {рисунок} (180°)');
  assert.equal(markPictures('трещины при  > 0,7'), 'трещины при {рисунок} > 0,7');
  assert.equal(markPictures('где  - масса; при  можно не считать'), 'где {рисунок} - масса; при {рисунок} можно не считать');
  assert.equal(markPictures('при  можно, не пользуясь формулой', true), 'при {рисунок} можно, не пользуясь формулой');
});

test('spaces of the typist are left alone', () => {
  for (const p of ['│ до  5 │ от  7 │', '    в  соответствии  с  договором', 'в  соответствии  с  настоящим  договором стороны', 'до 5 м, при длине', 'статья 5.  Общие положения']) assert.equal(markPictures(p), p);
});

test('a formula in a line of its own leaves a mark', () => {
  const law = ['Ставка определяется как решение уравнения:', '', ',', '', 'где ДП - сумма платежа;', ' - срок платежа;', '2. Стороны:', ' - продавец'];
  assert.deepEqual(law.map((_, i) => markedAt(law, i)), [law[0], '', '{рисунок},', '', law[4], '{рисунок} - срок платежа;', law[6], law[7]]);
  const rules = ['Размер платы определяется по формуле 3:', '', '', '', 'где:', 'V - объем'];
  assert.equal(markedAt(rules, 1), '{рисунок}');
  assert.equal(markedAt(rules, 2), '');
  const numbered = ['по следующей формуле:', '', ', (14)', '', 'где'];
  assert.equal(markedAt(numbered, 2), '{рисунок}, (14)');
});

test('empty lines and stray points of ordinary texts are no formulas', () => {
  const p = ['Утверждено', '', '.', '', 'Перечень документов по формуле изобретения:', '', 'заявление', 'по формуле:', '', 'X = 2', '', 'где X - число'];
  assert.deepEqual(p.map((_, i) => markedAt(p, i)), p);
});
