// 소리 크기만으로 말 시작·끝을 재서 응답 지연과 끼어들기를 센다. 소리는 저장하지 않는다.
// RMS(16bit) 말소리로 보는 크기. 통화 수신은 조용한 구간이 거의 0이라 작은 목소리도 잡게 낮춘다.
const ON = { caller: 250, ai: 500 };
const END_MS = 600;  // 이만큼 조용하면 말이 끝난 것

export function rms(buf) {
  let sum = 0;
  const n = buf.length >> 1;
  for (let i = 0; i < n; i++) sum += buf.readInt16LE(i * 2) ** 2;
  return n ? Math.sqrt(sum / n) : 0;
}

export class Meter {
  constructor(log = () => {}, now = Date.now) {
    this.log = log;
    this.now = now;
    this.sides = { caller: side(), ai: side() };
    this.replies = [];
    this.bargeIns = [];
    this.repliedTo = 0;     // 이미 응답을 센 상대 말
    this.bargeAt = 0;       // AI가 말하는 중 상대가 말을 시작한 시각
  }

  get aiTalking() { return this.sides.ai.talking; }

  caller(buf) { this.#feed('caller', buf); }
  ai(buf) { this.#feed('ai', buf); }

  #feed(who, buf) {
    const s = this.sides[who];
    const t = this.now();
    const level = rms(buf);
    s.peak = Math.max(s.peak, level);
    // 최근 3초에서 조용한 편(하위 10%)을 주변 잡음으로 보고, 말소리 기준을 그 위로 올린다.
    s.recent.push(level);
    if (s.recent.length > 150) s.recent.shift();
    const floor = s.recent.length >= 25 ? [...s.recent].sort((a, b) => a - b)[Math.floor(s.recent.length / 10)] : 0;
    const on = Math.max(ON[who], Math.min(floor * 2.5, 1500));
    s.ms += buf.length / 48;
    if (level >= on) {
      if (!s.talking) {
        s.talking = true;
        s.turns++;
        this.log(who === 'ai' ? 'AI 말 시작' : '상대 말 시작');
        if (who === 'caller' && this.sides.ai.talking) this.bargeAt = t;
        // 상대가 조용해진 뒤 AI가 시작하면 그 사이가 응답 지연이다(한 말에 한 번).
        const c = this.sides.caller;
        if (who === 'ai' && c.last && c.last !== this.repliedTo && t - c.last >= 100) {
          this.replies.push(t - c.last);
          this.repliedTo = c.last;
        }
      }
      s.last = t;
      s.voiced += buf.length / 48;
    }
    // 조용한 구간 판정은 어느 쪽 조각이 오든 두 쪽 다 본다.
    for (const [name, x] of Object.entries(this.sides)) {
      if (!x.talking || t - x.last < END_MS) continue;
      x.talking = false;
      this.log(name === 'ai' ? 'AI 말 끝' : '상대 말 끝');
      if (name === 'ai' && this.bargeAt) {
        this.bargeIns.push(Math.max(0, x.last - this.bargeAt));
        this.bargeAt = 0;
      }
    }
  }

  summary() {
    const pick = (s) => ({ turns: s.turns, voicedSec: +(s.voiced / 1000).toFixed(1), audioSec: +(s.ms / 1000).toFixed(1), peakRms: Math.round(s.peak) });
    return { caller: pick(this.sides.caller), ai: pick(this.sides.ai), replyMs: this.replies, bargeInStopMs: this.bargeIns };
  }

  report() { this.log('측정', JSON.stringify(this.summary())); }
}

function side() { return { recent: [], talking: false, last: 0, turns: 0, voiced: 0, ms: 0, peak: 0 }; }
