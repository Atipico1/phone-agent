// 끝인사가 소리로 다 나가면 그 뒤 AI 소리를 막고 바로 끊는다("잠깐." 같은 군말이 붙거나 몇 초 뒤에 끊기는 것을 막는다).
// 끝이라고 보는 것은 작별 인사 또는 hang_up 도구다. "감사합니다"만으로는 끝이라고 보지 않는다.
import { AI_BYE, KEEP, onlyAck } from './guard.mjs';
import { rms } from './meter.mjs';

const WISH = /좋은\s*(하루|저녁|밤|주말)\s*(보내|되)/;

export function createEndGate({ hang, log = () => {}, playing = () => false, now = Date.now,
  holdMs = 700, tailMs = 180, noAudioMs = 2500, afterMs = 900, tickMs = 20 }) {
  let said = '', since = '', seen = 0, lastLoud = 0, muted = false, closing = null, done = false;
  const open = () => { seen = 0; since = ''; said = ''; muted = false; clearTimeout(closing); closing = null; };
  const arm = () => { if (!seen) { seen = now(); since = ''; } };
  // 인사 뒤에 상대가 새 말을 꺼냈으면 여기서 끊지 않고 control의 판단에 맡긴다.
  const newTopic = () => since.trim() !== '' && !onlyAck(since);
  const tick = () => {
    if (done || !seen || muted) return;
    const t = now();
    // 글이 소리보다 먼저 오므로 holdMs를 두고, 소리가 나간 뒤 잠깐 조용해지면 끝이다.
    if (t - seen < holdMs || t - lastLoud < tailMs) return;
    // 인사 소리가 이미 나갔으면 뒤에 쌓인 소리("네." 같은 덧말)는 기다리지 않는다.
    // 아직 한 소리도 안 나갔으면 쌓인 것이 없어질 때까지, 길게는 noAudioMs까지 기다린다.
    if (lastLoud <= seen && (t - seen < noAudioMs || playing())) return;
    if (newTopic()) return open();
    muted = true;
    log('끝인사 끝, 이후 소리 막음');
    closing = setTimeout(() => {
      if (newTopic()) return open();
      done = true;
      hang();
    }, afterMs);
  };
  const timer = setInterval(tick, tickMs);
  return {
    get muted() { return muted; },
    said(delta) {
      said = (said + delta).slice(-40);
      if (AI_BYE.test(said) || WISH.test(said)) { said = ''; arm(); }
    },
    heard(delta) {
      since += delta;
      if (KEEP.test(since.slice(-40)) && !done) open();
    },
    bye: arm,
    out(buf) {
      if (muted) return Buffer.alloc(buf.length);
      if (rms(buf) >= 100) lastLoud = now();
      return buf;
    },
    tick,
    stop() { done = true; clearInterval(timer); clearTimeout(closing); },
  };
}
