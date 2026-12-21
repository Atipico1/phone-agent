import test from 'node:test';
import assert from 'node:assert/strict';
import { Meter } from '../src/lib/meter.mjs';

const chunk = (v) => { const b = Buffer.alloc(960); for (let i = 0; i < 480; i++) b.writeInt16LE(v, i * 2); return b; };

test('응답 지연과 끼어들기 멈춤 시간을 잰다', () => {
  let t = 1000;
  const m = new Meter(() => {}, () => t);
  const run = (ms, caller, ai) => { for (let i = 0; i < ms; i += 20) { t += 20; m.caller(chunk(caller)); m.ai(chunk(ai)); } };
  run(1000, 3000, 0);  // 상대가 말함
  run(400, 0, 0);      // 400ms 뒤 AI가 답함
  run(2000, 0, 3000);
  run(300, 3000, 3000); // 끼어들기, 300ms 뒤 AI 멈춤
  run(1000, 3000, 0);
  const s = m.summary();
  assert.ok(Math.abs(s.replyMs[0] - 400) <= 40, String(s.replyMs));
  assert.ok(Math.abs(s.bargeInStopMs[0] - 300) <= 40, String(s.bargeInStopMs));
});

test('주변 잡음이 깔려 있어도 말이 끝난 것을 알아챈다', () => {
  let t = 0;
  const m = new Meter(() => {}, () => t);
  const run = (ms, v) => { for (let i = 0; i < ms; i += 20) { t += 20; m.caller(chunk(v)); } };
  run(1000, 280);
  run(1000, 3000);
  assert.equal(m.sides.caller.talking, true);
  run(1000, 280);
  assert.equal(m.sides.caller.talking, false);
});
