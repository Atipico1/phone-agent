// 받는 전화에서 상대가 말하면 AI 소리를 바로 멈춘다. gpt-live는 끼어들기 신호를 주지 않고
// 스스로 멈추는 데 1~2초가 걸리며 상대가 말하는 중에 다시 이어 말해서, 상대 소리 크기로 직접 판단한다.
import { rms } from './meter.mjs';

const ON = 500;      // 이보다 작은 소리(잡음, 내 목소리의 울림)는 말로 보지 않는다
const HOLD_MS = 300; // 이만큼 말하면 AI 소리를 잠시 멈춘다
const DROP_MS = 600; // 이만큼 이어지면 진짜 끼어든 것으로 보고 하던 답을 버린다
const END_MS = 300;  // 이만큼 조용하면 상대 말이 끊긴 것
const GAP_MS = 300;  // AI 소리가 이만큼 비었다가 다시 나면 새 말
const LOST_MS = 2000; // 버린 새 말 뒤로 이만큼 둘 다 조용하면 다시 말하게 한다

export function createBarge({ pacer, nudge = () => {}, log = () => {} }) {
  let state = 'pass'; // pass: 그대로, hold: 멈추고 모아 둠, drop: 버림
  let voiced = 0, quiet = 0, aiQuiet = GAP_MS, lost = false;
  const recent = [];
  function check() {
    if (state === 'pass' && voiced >= HOLD_MS && pacer.speaking) { state = 'hold'; pacer.hold(true); }
    if (state === 'hold' && voiced >= DROP_MS) {
      state = 'drop';
      pacer.clear();
      pacer.hold(false);
      log('상대가 끼어들어 AI 말을 끊음');
    }
  }
  return {
    caller(buf) {
      const ms = buf.length / 48;
      const level = rms(buf);
      recent.push(level);
      if (recent.length > 150) recent.shift();
      const floor = recent.length >= 25 ? [...recent].sort((a, b) => a - b)[Math.floor(recent.length / 10)] : 0;
      if (level >= Math.max(ON, Math.min(floor * 2.5, 1500))) {
        voiced += ms;
        quiet = 0;
        check();
        return;
      }
      quiet += ms;
      if (quiet < END_MS) return;
      voiced = 0;
      // "네", 기침처럼 짧게 끝난 소리면 멈춘 자리부터 이어 낸다.
      if (state === 'hold') { state = 'pass'; pacer.hold(false); }
      if (lost && quiet >= LOST_MS) { lost = false; nudge(); }
    },
    push(buf) {
      const loud = rms(buf) >= 100;
      const fresh = loud && aiQuiet >= GAP_MS;
      aiQuiet = loud ? 0 : aiQuiet + buf.length / 48;
      if (state === 'drop') {
        // 하던 답은 상대가 말을 마쳐도 잇지 않는다. 상대가 조용해진 뒤 새로 시작한 말부터 낸다.
        if (fresh && quiet >= END_MS) { state = 'pass'; lost = false; }
        else { if (fresh) lost = true; return; }
      }
      pacer.push(buf);
      check();
    },
  };
}
