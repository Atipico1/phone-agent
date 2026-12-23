import test from 'node:test';
import assert from 'node:assert/strict';
import { parseState, decide, waitAndAnswer, normalize } from '../src/lib/answer.mjs';
import { answerFirst, answerLive } from '../src/lib/prompt.mjs';
import { HANGUP_CMD, ANSWER_CMD } from '../src/lib/answer.mjs';

// 가짜 번호(실제로 쓰이지 않는 값)
const OK = '01000000000', OTHER = '01000000001';
const state = ({ ring = 0, fg = 0, bg = 0, number = '' } = {}) =>
  `  Phone Id=0\n    mCallState=${ring ? 1 : 0}\n    mRingingCallState=${ring}\n    mForegroundCallState=${fg}\n    mBackgroundCallState=${bg}\n    mCallIncomingNumber=${number}\n`;

async function run(states, ...rest) {
  const allowed = rest.length ? rest[0] : OK; // run(s, undefined)는 ANSWER_NUMBER 없음
  let i = 0, pressed = 0;
  const logs = [];
  const answered = await waitAndAnswer({
    allowed, read: () => states[i++], press: () => pressed++, log: (m) => logs.push(m),
    sleep: async () => {}, stopped: () => i >= states.length,
  });
  return { answered, pressed, logs };
}

test('받기: ANSWER_NUMBER가 없으면 아무 번호나, 번호가 없어도 받는다', async () => {
  for (const number of [OK, OTHER, '+12025550100', '']) {
    const r = await run([state(), state({ ring: 5, number })], undefined);
    assert.deepEqual([r.answered, r.pressed], [true, 1], number);
    assert.ok(!/\d{4}/.test(r.logs.join()), r.logs.join());
  }
});

test('받기: 번호가 일치하면 받는다(+82 표기 포함)', async () => {
  for (const number of [OK, '+821000000000', '010-0000-0000']) {
    const r = await run([state(), state({ ring: 5, number })]);
    assert.deepEqual([r.answered, r.pressed], [true, 1], number);
  }
});

test('받기: 다른 번호·번호 없음은 그대로 두고 번호를 로그에 남기지 않는다', async () => {
  for (const number of [OTHER, `9${OK}`, OK.slice(1), '']) {
    const r = await run([state({ ring: 5, number }), state({ ring: 5, number })]);
    assert.equal(r.pressed, 0, number);
    assert.equal(r.logs.length, 1);
    assert.ok(!/\d{4}/.test(r.logs.join()), r.logs.join());
  }
});

test('받기: 허용 번호를 비우거나 틀리게 주면 폰을 읽지도 않고 멈춘다', async () => {
  for (const allowed of ['', '0100000', 'all']) {
    await assert.rejects(waitAndAnswer({ allowed, read: () => assert.fail('읽음'), press: () => assert.fail('누름') }), /ANSWER_NUMBER/);
  }
  assert.equal(decide(parseState(state({ ring: 5, number: '' })), ''), 'unknown');
  assert.equal(decide(parseState(state({ ring: 5, number: OK })), ''), 'other');
});

test('받기: 벨이 울리다 끊기면 계속 기다린다', async () => {
  const r = await run([state({ ring: 5, number: OTHER }), state(), state({ ring: 5, number: OK })]);
  assert.equal(r.pressed, 1);
  assert.ok(r.logs.includes('벨 끝남, 계속 기다림'));
});

test('받기: 통화 중에 온 다른 전화는 건드리지 않는다', async () => {
  for (const s of [state({ ring: 6, fg: 1, number: OK }), state({ ring: 5, fg: 1, number: OK }), state({ ring: 5, bg: 1, number: OK })]) {
    assert.equal((await run([s])).pressed, 0, s);
    assert.equal((await run([s], undefined)).pressed, 0, s);
  }
  // 앞 통화가 끊긴 흔적(7)은 통화 중이 아니다.
  assert.equal(decide(parseState(state({ ring: 5, fg: 7, number: OK })), OK), 'answer');
});

test('받기: 첫마디는 AI임을 밝히고 기본 문구에 이름이 없다', () => {
  assert.equal(answerFirst(), '네, AI 비서입니다. 무슨 일로 전화 주셨어요?');
  assert.equal(answerFirst('민수'), '네, 민수 님의 AI 비서입니다. 무슨 일로 전화 주셨어요?');
  assert.ok(answerLive().includes(answerFirst()));
  assert.equal(normalize(' +82 10-0000-0000'), OK);
  assert.match(answerLive(undefined, '택배면 문 앞에 두라고 합니다'), /택배면[^]*약속·일정 확정·결제/); // --task를 줘도 선은 남는다
});

test('받기: 폰에 보내는 명령은 상태를 확인한 뒤에만 키를 누르고, sh -c 안에 넣을 수 있다', () => {
  assert.match(ANSWER_CMD, /mRingingCallState=5" && input keyevent KEYCODE_CALL/);
  assert.match(HANGUP_CMD, /mForegroundCallState=1\$" && input keyevent KEYCODE_ENDCALL/);
  for (const c of [ANSWER_CMD, HANGUP_CMD]) assert.ok(!c.includes("'"), c);
});

