// 끊기와 버튼 누르기의 순서. 전화 조작(phone)은 밖에서 받는다.
import { refuseArs, refuseKey, onlyAck, AI_BYE, CALLER_BYE, CALLER_FAREWELL, KEEP } from './guard.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createControl({ meter, phone, log = () => {}, onHungUp, now = Date.now, wait = sleep,
  quietMs = 1200, byeQuietMs = 600, byeMaxMs = 7000, fallbackMs = 3000,
  playing = () => false, settleMs = 0, askMs = 2500, afterMs = 1000, silentMs = 4500, ars = false }) {
  let heard = '';        // 마지막으로 누른 뒤 상대(ARS)가 한 말
  let said = '';         // AI가 최근에 한 말
  let presses = 0;
  let pressing = false;
  let ending = false;
  let rounds = 0;
  let since = '';        // 끝인사 뒤에 상대가 한 말
  let heardAt = 0;       // 받아쓴 글 조각이 마지막으로 온 시각
  let fallback = null;

  async function quiet(side, ms, maxMs) {
    const until = now() + maxMs;
    while (now() < until) {
      const s = meter.sides[side];
      if (!s.talking && now() - s.last >= ms && !(side === 'ai' && playing())) return true;
      await wait(100);
    }
    return false;
  }

  // 인사한 뒤에는 상대의 대답을 기다린다. 맞인사면 말이 끝나고 afterMs 뒤에, 조용하면 silentMs 뒤에 끊고,
  // 새 이야기를 꺼내면 끊지 않는다.
  async function waitForThem() {
    const from = now();
    const them = meter.sides.caller;
    const ai = meter.sides.ai;
    let silentFrom = now();
    since = '';
    while (now() - from < 25000) {
      if (!ending) return false; // 새 이야기·"끊지 마"로 취소됨
      if (ai.talking || playing()) silentFrom = now();
      const spoke = them.last > from;
      if (spoke) {
        const gap = now() - them.last;
        // 받아쓴 글이 늦게 올 수 있어 글이 없으면 조금 더 기다린다.
        if (!them.talking && !ai.talking && !playing() && gap >= afterMs && (since.trim() ? now() - heardAt >= 1000 : gap >= afterMs + 1500)) return onlyAck(since);
      } else if (now() - silentFrom >= silentMs) return true;
      await wait(100);
    }
    return true;
  }

  async function end(why) {
    if (ending) return { ok: true, note: '이미 끊는 중' };
    ending = true;
    const round = ++rounds;
    clearTimeout(fallback); fallback = null;
    log('끊기 예약:', why);
    (async () => {
      // 글이 소리보다 먼저 오는 엔진은 인사 소리가 쌓일 시간을 둔다.
      if (settleMs) await wait(settleMs);
      // 방금 인사했으면 바로, 아니면 인사가 시작될 때까지 잠깐 기다린다.
      const from = now();
      const ai = meter.sides.ai;
      while (!ai.talking && from - ai.last > 2000 && now() - from < 1500) await wait(100);
      await quiet('ai', byeQuietMs, byeMaxMs); // 인사말 소리가 다 나간 뒤
      const bye = ars || await waitForThem(); // ARS는 대답을 기다리지 않는다(안내가 계속 말한다).
      if (!ending || round !== rounds) return;
      if (!bye) { ending = false; log('상대가 말을 이어 가서 끊지 않음'); return; }
      for (let i = 1; i <= 3; i++) {
        phone.hangup();
        await wait(1000);
        if (!phone.active()) { log('끊김 확인'); return onHungUp?.(why); }
        log(`아직 통화 중, 다시 끊기 ${i}`);
      }
      log('끊기 실패');
      ending = false;
    })();
    return { ok: true, note: '끊기는 자동으로 됩니다. 이미 끝인사를 했으면 아무 말도 하지 말고, 안 했으면 한 마디만 합니다. 상대가 새 말을 하면 이어서 대화하고 끝날 때 다시 hang_up을 부릅니다' };
  }

  async function press(key) {
    if (pressing) return { ok: false, note: '이미 누르는 중입니다. 한 번에 하나만' };
    pressing = true;
    try {
      // ARS는 안내 중에도 버튼을 받고, 메뉴를 쉬지 않고 되풀이하기도 한다. 조용해지길 기다리지 않는다.
      if (!ars && !await quiet('caller', quietMs, 8000)) return { ok: false, note: '안내가 끝나지 않았습니다' };
      const no = presses >= (ars ? 12 : 8) ? '이 통화에서 누를 수 있는 횟수를 넘었습니다' : (ars ? refuseArs : refuseKey)(key, heard);
      if (no) { log('버튼 거절:', /^[0-9*#]{1,4}$/.test(key) ? key : '?', no); return { ok: false, note: no }; }
      presses++;
      heard = ''; // 다음 버튼은 새 안내를 들은 뒤에만
      await phone.press(key);
      log('버튼 누름', key);
      return { ok: true, note: `${key} 눌렀습니다. 다음 안내를 끝까지 들으세요` };
    } finally {
      pressing = false;
    }
  }

  function arm(why, ms) {
    if (ending || (fallback && ms > 0)) return;
    clearTimeout(fallback);
    fallback = setTimeout(() => end(why), ms);
  }

  return {
    get pressing() { return pressing; },
    get ending() { return ending; },
    heard(delta) {
      heard = (heard + delta).slice(-600);
      heardAt = now();
      since += delta; // gpt-live는 낱말 중간에서 끊긴 조각으로 온다. 띄어 붙이지 않는다.
      if (ars) return; // 안내의 "끊으시려면" 같은 말로 끊지 않는다.
      const tail = heard.slice(-40);
      if (KEEP.test(tail)) { clearTimeout(fallback); fallback = null; ending = false; }
      else if (CALLER_BYE.test(tail)) arm('상대가 끊어 달라고 함', fallbackMs);
      else if (CALLER_FAREWELL.test(tail)) arm('상대가 작별 인사를 함', fallbackMs);
    },
    said(delta) {
      said = (said + delta).slice(-60);
      if (AI_BYE.test(said)) { said = ''; arm('AI가 작별 인사를 함', 0); }
    },
    async tool(name, args) {
      if (name === 'hang_up') return end('AI 도구');
      if (name === 'press_key') return press(args?.key);
      return { ok: false, note: '없는 도구' };
    },
    stop() { clearTimeout(fallback); },
  };
}

// 엔진이 control에 보내는 말과 도구 호출을 끝인사 판단(endgate)에도 알린다.
// closing이 있으면(받는 전화) 상대가 끊겠다고 하기 전의 AI 끝인사와 hang_up은 끊기로 치지 않는다.
export const gated = (control, gate, closing) => ({
  tool: (n, a) => {
    if (n !== 'hang_up') return control.tool(n, a);
    if (closing && !closing.allowed) return { ok: false, note: '상대가 끊겠다고 하지 않았습니다. 끊지 말고 끝인사 없이 상대의 말을 들으세요' };
    gate?.bye();
    return control.tool(n, a);
  },
  said: (t) => { if (closing && !closing.allowed) return; gate?.said(t); control.said(t); },
  heard: (t) => { if (closing) closing.heard(t); gate?.heard(t); control.heard(t); },
});
