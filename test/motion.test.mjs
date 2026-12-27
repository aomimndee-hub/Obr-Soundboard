import test from 'node:test';
import assert from 'node:assert/strict';
import { createMotion, latest } from '../src/motion.js';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const item = (x) => ({ id: 'a', position: { x, y: 0 } });

test('ลากในเครื่อง: ตามทันทีและไม่เด้งกลับเมื่อของอื่นเปลี่ยน', () => {
  let t = 0; const m = createMotion(() => {}, () => t);
  m.set('a', { x: 100, y: 0 });
  m.settle([item(0)]);
  assert.equal(m.pos(item(0)).x, 100);
  m.set('a', { x: 150, y: 0 }, { end: true });
  m.settle([item(150)]);
  assert.equal(m.pos(item(150)).x, 150);
  assert.equal(m.pos(item(7)).x, 7); // กลับไปใช้ตำแหน่งจริงแล้ว
});
test('รับจากเครือข่าย: เลื่อนต่อเนื่อง ไม่กระโดด', () => {
  let t = 0; const m = createMotion(() => {}, () => t);
  m.set('a', { x: 100, y: 0 }, { glide: true, start: { x: 0, y: 0 } });
  assert.equal(m.pos(item(0)).x, 0);
  t = 50; assert.equal(m.pos(item(0)).x, 50);
  t = 60; m.set('a', { x: 200, y: 0 }, { glide: true });
  assert.equal(m.pos(item(0)).x, 60);
  t = 120; assert.equal(m.pos(item(0)).x, 200);
  m.set('a', { x: 200, y: 0 }, { glide: true, end: true }); t = 400; m.settle([item(200)]);
});
test('ผู้ลากหลุดไป: เลิกใช้ตำแหน่งสดเอง', async () => {
  let t = 0; const m = createMotion(() => {}, () => t);
  m.set('a', { x: 100, y: 0 }); t = 5000; await wait(40);
  assert.equal(m.pos(item(3)).x, 3);
});
test('latest: ไม่ซ้อนกัน และค่าสุดท้ายถูกส่งเสมอ', async () => {
  const sent = []; let open = 0, max = 0;
  const push = latest(async (v) => { max = Math.max(max, ++open); await wait(5); open--; sent.push(v); }, 10);
  for (let i = 0; i < 50; i++) { push(i); await wait(1); }
  await wait(60);
  assert.equal(max, 1); assert.equal(sent.at(-1), 49); assert.ok(sent.length < 15);
});
