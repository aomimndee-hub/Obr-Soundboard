import test from 'node:test';
import assert from 'node:assert/strict';
import { curPos, isFinished, drift, metaSize } from '../src/shared.js';

test('เสียงไม่วนซ้ำจบเมื่อเลยความยาว', () => {
  assert.equal(isFinished({ p: 1, t: 0, l: 0 }, 5, 6000), true);
  assert.equal(isFinished({ p: 1, t: 0, l: 0 }, 5, 4000), false);
  assert.equal(isFinished({ p: 1, t: 0, l: 1 }, 5, 6000), false);
  assert.equal(isFinished({ p: 1, t: 0, l: 0 }, 0, 6000), false);
  assert.equal(isFinished(undefined, 5), false);
});
test('ตำแหน่งวนกลับเมื่อวนซ้ำ', () => assert.equal(curPos({ p: 1, t: 0, l: 1 }, 5, 6000), 1));
test('drift ข้ามรอยต่อของลูปไม่นับว่าเหลื่อม', () => {
  assert.ok(Math.abs(drift(99.9, 0.1, 100, 1) - 0.2) < 1e-9);
  assert.ok(drift(99.9, 0.1, 100, 0) > 99);
  assert.equal(drift(10, 13, 100, 1), 3);
});
test('ขนาดนับเป็น byte', () => assert.equal(metaSize(['ก'], {}), 9));
