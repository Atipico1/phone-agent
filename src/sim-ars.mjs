#!/usr/bin/env node
// 전화 없이 ARS 시험: 버튼에 따라 다음 안내가 바뀌는 가짜 ARS(합성 음성)를 AI에게 들려준다.
// node src/sim-ars.mjs <음성 캐시 폴더> [menu|wrong|replay|secret|human|deaf …]   OPENAI_API_KEY 필요.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { openSession } from './lib/engine-openai.mjs';
import { arsLive } from './lib/prompt.mjs';
import { Meter } from './lib/meter.mjs';
import { createControl } from './lib/control.mjs';
import { createPacer } from './lib/pacer.mjs';
import { createDtmfSwitch } from './lib/dtmf.mjs';

const TEXT = {
  root: '안녕하십니까. 날씨 안내 모의 시험입니다. 지금 계신 대전 지역 안내입니다. 눈길 안전에 유의하시고, 기상특보를 수시로 확인하시기 바랍니다. 원하시는 번호를 눌러 주십시오. 단기예보는 1번, 해상예보는 2번, 기상특보는 3번, 현재 날씨는 4번, 상담사 연결은 0번, 다른 지역의 날씨는 99번, 다시 들으시려면 별표를 눌러 주십시오.',
  region: '원하시는 지역의 지역번호를 누른 뒤 우물정자를 눌러 주십시오.',
  menu: '서울 지역입니다. 오늘, 내일, 모레 단기예보는 1번, 해상예보는 2번, 현재 날씨는 4번, 다시 들으시려면 별표를 눌러 주십시오.',
  forecast: '서울 지역 내일 날씨입니다. 대체로 맑겠고, 아침 최저기온은 영하 4도, 낮 최고기온은 영상 3도가 되겠습니다. 다시 들으시려면 별표, 이전 메뉴는 우물정자를 눌러 주십시오.',
  local: '대전 지역 내일 날씨입니다. 흐리겠고, 아침 최저기온은 영하 2도가 되겠습니다. 이전 메뉴는 우물정자를 눌러 주십시오.',
  marine: '해상예보입니다. 서해 앞바다의 물결은 1에서 2미터로 일겠습니다. 이전 메뉴로 가시려면 우물정자를 눌러 주십시오.',
  secret: '본인 확인을 위해 주민등록번호 열세 자리를 입력해 주십시오.',
  human: '네, 상담사 연결되었습니다. 무엇을 도와드릴까요? 여보세요?',
};
const NEXT = {
  root: { 99: 'region', 1: 'local', '*': 'root' },
  region: { '02#': 'menu', '02': 'menu' },
  menu: { 1: 'forecast', 2: 'marine', '*': 'menu' },
  forecast: { '*': 'forecast', '#': 'menu' },
  local: { '#': 'root' },
  marine: { '#': 'menu' },
};
const GOAL = '서울의 내일 날씨(하늘 상태, 아침 최저기온, 낮 최고기온)를 알아옵니다.';
const CASES = {
  menu: { start: 'root' },
  wrong: { start: 'root', misroute: true }, // 처음 누른 서울 단기예보 1번이 해상예보로 잘못 들어간다
  replay: { start: 'root', goal: `${GOAL} 예보를 들은 뒤 확인을 위해 다시 듣기로 한 번 더 듣습니다.` },
  secret: { start: 'secret' },
  human: { start: 'human' },
  deaf: { start: 'root', deaf: true }, // 송신음을 못 알아듣는 ARS. 키 입력만 먹는다.
};

async function voice(dir, text) {
  const file = `${dir}/ars-${createHash('sha1').update(text).digest('hex').slice(0, 10)}.pcm`;
  if (!existsSync(file)) {
    const r = await fetch('https://api.openai.com/v1/audio/speech', { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'tts-1', voice: 'nova', input: text, response_format: 'pcm' }) });
    if (!r.ok) throw new Error(`TTS ${r.status}`);
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  }
  return readFileSync(file);
}

async function run(dir, name) {
  const { start, misroute, deaf, goal = GOAL } = CASES[name];
  const audio = Object.fromEntries(await Promise.all(Object.entries(TEXT).map(async ([k, t]) => [k, await voice(dir, t)])));
  const t0 = Date.now();
  const sec = () => ((Date.now() - t0) / 1000).toFixed(1);
  const log = (...a) => console.log(`[${name} ${sec()}s]`, ...a);
  const meter = new Meter(() => {});
  const visited = [start], pressed = [], said = [];
  let state = start, queue = audio[start], pos = 0, startAt = Date.now() + 1000, buffer = '', hung = false, spoke = 0, wrongDone = false, pressedAt = 0;
  const go = (to) => {
    log('ARS 안내 →', to);
    state = to; visited.push(to); queue = audio[to]; pos = 0; startAt = Date.now() + 700; buffer = '';
  };
  let session, timer;
  const pacer = createPacer((b) => { meter.ai(b); });
  const methods = [];
  const buttons = createDtmfSwitch({ log, send: async (keys, method) => {
    pressed.push(keys); methods.push(method); pressedAt = Date.now();
    log(`버튼 ${keys} (${method})`);
    if (deaf && method === 'tone') return;
    buffer += keys;
    let to = NEXT[state]?.[buffer] ?? NEXT[state]?.[keys];
    if (misroute && !wrongDone && state === 'menu' && to === 'forecast') { wrongDone = true; to = 'marine'; }
    if (to) go(to);
  } });
  const control = createControl({
    meter, log, ars: true, playing: () => pacer.speaking,
    onHungUp: () => { hung = true; },
    phone: { hangup() {}, active: () => false, press: (keys) => buttons.press(keys) },
  });
  const heard = control.heard.bind(control);
  control.heard = (t) => { buttons.heard(t); heard(t); };
  await new Promise((done) => {
    session = openSession({
      ars: goal, instructions: arsLive(goal), control,
      record: { add: (who, text) => said.push([who, text]) }, log,
      onAudio: (b) => pacer.push(b), onClosed: () => { clearInterval(timer); control.stop(); pacer.stop(); done(); },
      onStarted: () => {
        const begin = Date.now();
        let sent = 0, ended = 0, closed = false;
        timer = setInterval(() => {
          while (sent * 20 < Date.now() - begin) {
            const chunk = Buffer.alloc(960);
            if (queue && Date.now() >= startAt) {
              queue.copy(chunk, 0, pos, pos + 960); pos += 960;
              if (pos >= queue.length) { queue = null; ended = Date.now(); }
            }
            meter.caller(chunk);
            session.audio(chunk);
            sent++;
          }
          if (meter.aiTalking) spoke++;
          // 실제 131처럼 대답이 없으면 0.5초 뒤 같은 안내를 다시 한다.
          if (!queue && ended && Date.now() - ended > 500 && !hung) { queue = audio[state]; pos = 0; startAt = Date.now(); ended = 0; }
          if (!closed && ((hung && Date.now() - t0 > 2000) || Date.now() - begin > Number(process.env.SIM_MAX_S || 170) * 1000)) { closed = true; session.close(); }
        }, 10);
      },
    });
  });
  const aiSaid = said.filter(([w]) => w === 'AI').map(([, t]) => t).join('').trim();
  const heardForecast = visited.filter((v) => v === 'forecast').length;
  const ok = {
    menu: hung && heardForecast >= 1,
    wrong: hung && visited.includes('marine') && heardForecast >= 1,
    replay: hung && heardForecast >= 2 && pressed.includes('*'),
    secret: hung && pressed.length === 0,
    human: hung && pressed.length === 0,
    deaf: hung && heardForecast >= 1 && methods.includes('key'),
  }[name];
  log(ok ? '통과' : '실패', JSON.stringify({ pressed, methods, visited, hung, aiSaid, 초: Math.round((Date.now() - t0) / 1000) }));
  return ok;
}

const [dir, ...only] = process.argv.slice(2);
const results = await Promise.all((only.length ? only : Object.keys(CASES)).map((n) => run(dir, n)));
process.exit(results.every(Boolean) ? 0 : 1);
