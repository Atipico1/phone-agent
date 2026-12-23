// AI 소리를 20ms 조각으로 실제 속도에 맞춰 내보낸다. 빨리 도착한 소리는 쌓아 두고, 끼어들면 버린다.
import { rms } from './meter.mjs';

export function createPacer(write, { rate = 24000, leadMs = 60, bufferMs = 120 } = {}) {
  const size = rate / 50 * 2;
  const silence = Buffer.alloc(size);
  let queue = Buffer.alloc(0), sent = 0, begin = 0;
  const loud = (b) => rms(b) >= 100;
  const stats = { gaps: 0, gapMs: 0, droppedMs: 0 }; // 말 중간에 끼워 넣은 무음(끊김)과 버린 무음
  let held = false;
  let wasLoud = false, hole = 0, hush = 0; // hush: 지금까지 이어서 내보낸 무음
  // 소리가 늦게 오면 말 중간이 끊긴다. 바닥난 뒤에는 bufferMs만큼 모이거나 그만큼 기다린 뒤 다시 낸다.
  let primed = false, since = 0; // since: 빈 줄에 다시 소리가 들어온 시각
  const timer = setInterval(() => {
    if (!begin) return;
    while (sent * 20 < Date.now() - begin + leadMs) {
      // 밀린 게 200ms를 넘으면 긴 무음을 버려 지연이 쌓이지 않게 한다.
      // 말 사이의 쉼(0.4초까지)은 그대로 두고 그보다 긴 무음만 줄인다. 다 자르면 말이 붙어 어색해진다.
      while (hush >= 400 && queue.length > size * 10 && !loud(queue.subarray(0, size))) { queue = queue.subarray(size); stats.droppedMs += 20; }
      primed ||= queue.length >= bufferMs / 20 * size || (queue.length > 0 && Date.now() - since >= bufferMs);
      let chunk = silence;
      if (held) { /* 상대가 말하는 중. 모아 둔 소리는 그대로 */ }
      else if (primed && queue.length >= size) { chunk = queue.subarray(0, size); queue = queue.subarray(size); }
      else if (primed) { // 바닥남. 남은 토막은 무음을 채워 내보낸다.
        if (queue.length) { chunk = Buffer.alloc(size); queue.copy(chunk); queue = Buffer.alloc(0); }
        primed = false;
      }
      const l = loud(chunk);
      // 말하다가 소리가 모자라 끼운 무음이 0.3초 안에 말로 이어지면 끊김이다.
      if (chunk === silence && (wasLoud || hole)) hole += 20;
      else { if (l && hole && hole <= 300) { stats.gaps++; stats.gapMs += hole; } hole = 0; }
      wasLoud = l;
      hush = l ? 0 : hush + 20;
      write(chunk);
      sent++;
    }
  }, 5);
  return {
    start() { begin ||= Date.now(); },
    push(buf) { begin ||= Date.now(); if (!queue.length) since = Date.now(); queue = Buffer.concat([queue, buf]); },
    hold(on) { held = on; },
    clear() { queue = Buffer.alloc(0); primed = false; },
    /** 아직 내보내지 않은 말소리가 있는지(조용한 조각은 세지 않는다). */
    get speaking() {
      for (let i = 0; i + size <= queue.length; i += size) if (loud(queue.subarray(i, i + size))) return true;
      return false;
    },
    stats,
    stop() { clearInterval(timer); },
  };
}

/** ARS에는 AI 말을 내보내지 않는다(음성 인식 ARS가 혼잣말을 알아듣는다). 사람이 받아 사과할 때만,
 * 글에 "죄송"이 보이면 모아 둔 최근 소리부터 내보낸다. */
export function apologyGate(push, { keepBytes = 24000 * 2 * 3, openMs = 6000, now = Date.now } = {}) {
  let held = [], size = 0, text = '', until = 0;
  return {
    audio(b) {
      if (now() < until) return push(b);
      held.push(b); size += b.length;
      while (size > keepBytes) size -= held.shift().length;
    },
    said(delta) {
      text = (text + delta).slice(-20);
      if (!/죄송합니다\W*끊/.test(text)) return;
      text = ''; until = now() + openMs;
      for (const b of held.splice(0)) push(b);
      size = 0;
    },
  };
}
