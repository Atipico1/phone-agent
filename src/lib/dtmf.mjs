// 통화 송신음에 넣는 DTMF(PCM16 mono). 앞뒤에 조용한 구간을 둔다.
export const FREQ = {
  1: [697, 1209], 2: [697, 1336], 3: [697, 1477],
  4: [770, 1209], 5: [770, 1336], 6: [770, 1477],
  7: [852, 1209], 8: [852, 1336], 9: [852, 1477],
  '*': [941, 1209], 0: [941, 1336], '#': [941, 1477],
};
// 전화 앱 키 입력용 안드로이드 키코드
export const KEYCODE = { 0: 7, 1: 8, 2: 9, 3: 10, 4: 11, 5: 12, 6: 13, 7: 14, 8: 15, 9: 16, '*': 17, '#': 18 };

export function tone(key, { rate = 24000, toneMs = 250, gapMs = 120, amp = 9000 } = {}) {
  const pair = FREQ[key];
  if (!pair) throw new Error(`누를 수 없는 키 ${key}`);
  const gap = Math.round(rate * gapMs / 1000);
  const n = Math.round(rate * toneMs / 1000);
  const fade = Math.round(rate * 0.005);
  const out = Buffer.alloc((gap * 2 + n) * 2);
  for (let i = 0; i < n; i++) {
    const g = Math.min(1, i / fade, (n - i) / fade);
    const v = pair.reduce((s, f) => s + Math.sin(2 * Math.PI * f * i / rate), 0) * amp * g;
    out.writeInt16LE(Math.round(v), (gap + i) * 2);
  }
  return out;
}

// 버튼 뒤 안내의 낱말이 대부분 그 전에도 있었으면 메뉴가 넘어가지 않은 것이다.
export function sameMenu(before, after) {
  const words = after.split(/[\s,.*]+/).filter((w) => w.length > 1);
  return words.length >= 8 && words.filter((w) => before.includes(w)).length / words.length > 0.7;
}

/** 누른 뒤에도 같은 안내가 되풀이되면 코드가 다른 방식(송신음↔키 입력)으로 한 번 더 누른다.
 * send(keys, method)가 실제로 누른다. heard(글)에는 들은 안내를 계속 넣는다. */
export function createDtmfSwitch({ send, start = 'tone', auto = true, log = () => {}, now = Date.now }) {
  let method = start, said = '', before = '', last = '', at = 0, retried = true;
  const run = (keys) => { before = said; said = ''; last = keys; at = now(); return send(keys, method); };
  return {
    get method() { return method; },
    async press(keys) {
      // 코드가 방금 다시 누른 번호를 AI가 또 부르면 넘긴다.
      if (keys === last && now() - at < 8000) return;
      retried = false;
      await run(keys);
    },
    heard(t) {
      // 누르기 직전 안내의 받아쓰기가 늦게 온다. 그 꼬리를 되풀이로 보면 넘어갔는데도 또 누른다.
      if (now() - at < 2500) { before = (before + t).slice(-800); return; }
      said = (said + t).slice(-500);
      if (!auto || retried || !sameMenu(before, said)) return;
      retried = true;
      method = method === 'tone' ? 'key' : 'tone';
      log('안내가 그대로라 버튼 방식을 바꿔 다시 누름:', method, last);
      return run(last);
    },
  };
}
