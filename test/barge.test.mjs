import test from 'node:test';
import assert from 'node:assert/strict';
import { createBarge } from '../src/lib/barge.mjs';
import { createControl, gated } from '../src/lib/control.mjs';
import { createClosing } from '../src/lib/guard.mjs';
import { createPacer } from '../src/lib/pacer.mjs';
import { rms } from '../src/lib/meter.mjs';

const chunk = (v, ms = 20) => { const b = Buffer.alloc(ms * 48); for (let i = 0; i < b.length; i += 2) b.writeInt16LE(v, i); return b; };

// 가짜 pacer: 모아 둔 말소리가 있는지와 멈춤·버림만 흉내 낸다.
function setup() {
  const p = { queue: [], held: false, cleared: 0, nudged: 0 };
  p.pacer = {
    push: (b) => p.queue.push(b),
    hold: (on) => { p.held = on; },
    clear: () => { p.queue = []; p.cleared++; },
    get speaking() { return p.queue.some((b) => rms(b) >= 100); },
  };
  const barge = createBarge({ pacer: p.pacer, nudge: () => p.nudged++ });
  const caller = (ms, v) => { for (let i = 0; i < ms; i += 20) barge.caller(chunk(v)); };
  return { p, barge, caller, ai: (v, ms = 100) => barge.push(chunk(v, ms)) };
}

test('끼어들면 0.5초 안에 멈추고, 하던 답은 잇지 않고 새 답만 낸다', () => {
  const { p, ai, caller } = setup();
  ai(3000);
  caller(300, 3000);
  assert.equal(p.held, true); // 0.3초 만에 멈춘다
  caller(400, 3000);
  assert.equal(p.cleared, 1);
  ai(3000); ai(0, 200); ai(0, 200); ai(3000); // 상대가 말하는 중에 모델이 다시 말해도 버린다
  assert.equal(p.queue.length, 0);
  caller(1000, 0);
  p.queue = [];
  ai(3000);
  assert.equal(p.queue.length, 0); // 버린 말의 뒷부분은 상대가 조용해져도 잇지 않는다
  ai(0, 200); ai(0, 200); ai(3000);
  assert.ok(p.pacer.speaking); // 새로 시작한 답
});

test('짧은 "네"에는 이어 말하고, 잡음과 작은 울림에는 멈추지 않는다', () => {
  const { p, ai, caller } = setup();
  ai(3000);
  caller(200, 3000); caller(400, 0); // 짧은 소리
  caller(2000, 400);                 // 작은 울림
  assert.equal(p.held, false);
  caller(400, 3000);                 // 조금 긴 "네에": 잠깐 멈췄다가
  assert.equal(p.held, true);
  caller(400, 0);                    // 이어 낸다
  assert.equal(p.held, false);
  assert.equal(p.cleared, 0);
  assert.equal(p.queue.length, 1);
});

test('상대 말에 겹쳐 시작한 답을 버려 조용해지면 한 번 다시 말하게 한다', () => {
  const { p, ai, caller } = setup();
  ai(3000);
  caller(800, 3000);
  ai(0, 400); ai(3000);
  caller(3000, 0);
  assert.equal(p.nudged, 1);
});

test('멈춘 pacer는 모아 둔 소리를 내지 않고 버리지도 않는다', async (t) => {
  const out = [];
  const pacer = createPacer((b) => out.push(rms(b)), { bufferMs: 0 });
  t.after(() => pacer.stop());
  pacer.hold(true);
  pacer.push(chunk(3000, 100));
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(out.length && out.every((x) => x === 0));
  assert.equal(pacer.speaking, true);
});

function call({ answering }) {
  let time = 0, hung = 0;
  const meter = { sides: { ai: { talking: false, last: 0 }, caller: { talking: false, last: 0 } } };
  const control = createControl({
    meter, now: () => time, wait: async (ms) => { time += ms; }, fallbackMs: 10,
    phone: { hangup: () => hung++, active: () => false, press: async () => {} },
  });
  const g = gated(control, undefined, answering && createClosing());
  return { g, control, hung: async () => { await new Promise((r) => setTimeout(r, 40)); control.stop(); return hung; } };
}
const bye = async (heard, answering = true) => {
  const c = call({ answering });
  for (const h of heard) c.g.heard(h);
  c.g.said('네, 들어가세요.');
  await c.g.tool('hang_up', {});
  return c.hung();
};

test('받는 전화: "됐고", "아니야", "그만"에는 AI가 인사해도 끊지 않는다', async () => {
  for (const s of ['아니 됐고', '아니야', '그 얘기는 그만해요', '없어진 물건 때문에요']) assert.equal(await bye([s]), 0, s);
});

test('받는 전화: 끊겠다는 말이나 더 없다는 대답에는 끊는다', async () => {
  for (const s of ['그럼 끊을게요', '네 들어가세요', '수고하세요', '아니요 더 없어요']) assert.equal(await bye([s]), 1, s);
});

test('받는 전화: "끊지 마" 뒤에는 감사 인사로는 끊지 않고 끊는다는 말에만 끊는다', async () => {
  assert.equal(await bye(['끊지 말아 봐요', '아 감사합니다']), 0);
  assert.equal(await bye(['끊지 말', '아 봐요', '이제 끊을', '게요']), 1);
});

test('거는 전화는 그대로: AI의 끝인사와 hang_up으로 끊는다', async () => {
  assert.equal(await bye(['아니 됐고'], false), 1);
});
