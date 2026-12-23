import test from 'node:test';
import assert from 'node:assert/strict';
import { createEndGate } from '../src/lib/endgate.mjs';

const loud = Buffer.alloc(960);
for (let i = 0; i < 960; i += 2) loud.writeInt16LE(i % 96 < 48 ? 3000 : -3000, i);
const quiet = Buffer.alloc(960);

// 가짜 시계로 끝인사 문을 돌린다. 글이 먼저 오고 소리가 뒤따른다.
function setup(t0, opt = {}) {
  let t = 1000, hung = 0;
  const gate = createEndGate({ hang: () => hung++, now: () => t, tickMs: 1_000_000, afterMs: 0, ...opt });
  t0.after(() => gate.stop()); // 단언이 실패해도 타이머가 남지 않게
  return {
    gate,
    run(ms, sound) { for (let i = 0; i < ms; i += 20) { t += 20; gate.out(sound ? loud : quiet); gate.tick(); } },
    hung: async () => { await new Promise((r) => setTimeout(r, 10)); return hung; },
  };
}

test('끝인사 문: 작별 인사 소리가 끝나면 뒤의 소리를 막고 끊는다', async (t) => {
  const g = setup(t);
  g.gate.said('네, 전해 드릴게요. 들어'); g.gate.said('가세요.');
  g.run(1000, true);
  assert.equal(g.gate.muted, false); // 아직 말하는 중
  g.run(300, false);
  assert.equal(g.gate.muted, true);
  assert.ok(g.gate.out(loud).every((x) => x === 0));
  assert.equal(await g.hung(), 1);
});

test('끝인사 문: "감사합니다"만으로는 안 끊고, hang_up 도구가 오면 끊는다', async (t) => {
  const g = setup(t);
  g.gate.said('아 네, 감사합니다.');
  g.run(5000, false);
  assert.equal(await g.hung(), 0);
  g.gate.bye();
  g.run(3000, false);
  assert.equal(await g.hung(), 1);
});

test('끝인사 문: 상대가 새 말을 꺼내거나 "끊지 마"라고 하면 안 끊는다', async (t) => {
  for (const [said, hangs] of [['아 근데 하나 더 있는데요', 0], ['잠깐 끊지 마세요', 0], ['네 들어가세요', 1]]) {
    const g = setup(t);
    g.gate.said('네, 들어가세요.');
    g.run(200, true);
    g.gate.heard(said);
    g.run(1500, false);
    assert.equal(await g.hung(), hangs, said);
  }
});

test('끝인사 문: 인사 뒤에 덧말이 쌓여 있어도 잠깐 조용해진 때 막는다', async (t) => {
  const g = setup(t, { playing: () => true });
  g.gate.said('네, 들어가세요.');
  g.run(1000, true);
  g.run(200, false);
  assert.equal(g.gate.muted, true);
  assert.equal(await g.hung(), 1);
});
