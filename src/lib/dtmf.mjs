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
