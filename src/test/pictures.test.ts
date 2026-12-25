import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markPictures } from '../format/pictures.js';

test('a value drawn as a picture leaves a mark', () => {
  assert.equal(markPictures('допускается увеличение уклона до  при длине до 5,0 м'), 'допускается увеличение уклона до {рисунок} при длине до 5,0 м');
  assert.equal(markPictures('с уклоном не более  (1:12,5).'), 'с уклоном не более {рисунок} (1:12,5).');
  assert.equal(markPictures('поперечный уклон от 5 до .'), 'поперечный уклон от 5 до {рисунок}.');
  assert.equal(markPictures('где  - масса груза, кг'), 'где {рисунок} - масса груза, кг');
});

test('spaces of the typist are left alone', () => {
  for (const p of ['│ до  5 │ от  7 │', '    в  соответствии  с  договором', 'в  соответствии  с  настоящим  договором стороны', 'до 5 м, при длине', 'статья 5.  Общие положения']) assert.equal(markPictures(p), p);
});
