#!/usr/bin/env node
// 안드로이드폰으로 전화를 걸거나 받아 음성 AI와 잇는다. 번호는 한 번에 하나만 받는다.
//
//   node src/call.mjs call <010번호> [--errand "민수 씨" --question "용건"] [--task "상황과 용건"]
//        [--engine openai|eleven] [--voice 이름] [--wait-hello] [--record] [--max 초] [--ring 초] [--dtmf key|tone|both|auto]
//   node src/call.mjs call 02131 --ars "알아올 것"                         (기상청 ARS, openai만)
//   [ANSWER_NUMBER=<010번호>] node src/call.mjs answer [--owner 이름] [--task "받을 때의 지시"] [--record]
//        (전화 한 통만 받고 끝난다. ANSWER_NUMBER를 주면 그 번호만. openai만)
//   node src/call.mjs doctor                                              (세팅 점검. 전화를 걸지 않는다)
//   node src/call.mjs sim <24kHz PCM 폴더> [--clips q1,bye] [--task "…"] [--answer]  (전화 없이 모의 대화)
//
// 통화 소리는 저장하지 않고 화면 로그에 말한 내용을 찍지 않는다. 글 기록은 --record를 줄 때만 남긴다.
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Meter } from './lib/meter.mjs';
import { createControl, gated } from './lib/control.mjs';
import { VOICEMAIL, createClosing } from './lib/guard.mjs';
import { createBarge } from './lib/barge.mjs';
import { tone, KEYCODE, createDtmfSwitch } from './lib/dtmf.mjs';
import { createRecord, summarize } from './lib/record.mjs';
import { createPacer, apologyGate } from './lib/pacer.mjs';
import * as openai from './lib/engine-openai.mjs';
import * as eleven from './lib/engine-eleven.mjs';
import { errandLive, errandFirst, arsLive, answerLive, answerFirst } from './lib/prompt.mjs';
import { waitAndAnswer, checkAllowed, STATE_CMD, ANSWER_CMD, HANGUP_CMD } from './lib/answer.mjs';
import { createEndGate } from './lib/endgate.mjs';
import { diagnose, report } from './lib/doctor.mjs';

const RATE = 24000;
const CHUNK = RATE / 50 * 2; // 20ms
// 걸 수 있는 시간(한국 시간). 옵션으로 늘릴 수 없다.
const FROM_HOUR = 9, TO_HOUR = 21;
const [mode, arg] = process.argv.slice(2);
const option = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const flag = (name) => process.argv.includes(`--${name}`);
const ENGINE = option('engine') ?? 'openai';
const engine = { openai, eleven }[ENGINE];
const errand = option('errand') && { who: option('errand'), question: option('question') };
const talk = {
  voice: option('voice'),
  ...(errand && { instructions: errandLive(errand), first: errandFirst(errand.who) }),
};
// --ars "목적": 24시간 ARS에서 버튼으로 알아 온다. 아래 공공 안내 번호에만 걸고, 사람이 받는 번호가 아니라 시간 제한이 없다.
// 안내는 날짜로 말한다. 오늘·내일이 며칠인지 알려 줘야 맞는 날의 예보를 끝까지 듣는다.
const day = (n) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' }).format(Date.now() + n * 86_400_000);
const ARS = option('ars') && `${option('ars')} (지금은 ${day(0)}이고 내일은 ${day(1)}입니다.)`;
const ARS_NUMBERS = ['131', '02131']; // 기상청 기상콜센터(지역번호를 붙이면 그 지역 안내)
if (ARS) Object.assign(talk, { ars: ARS, instructions: arsLive(ARS), first: undefined });
// 받기: 허용 번호(선택)는 환경변수로만 받는다(옵션·코드·로그에 남기지 않는다).
const ANSWERING = mode === 'answer' || flag('answer');
if (ANSWERING) Object.assign(talk, { instructions: answerLive(option('owner'), option('task')), first: answerFirst(option('owner')), eagerness: 'medium' });
const recording = flag('record');
const MAX_CALL_MS = Math.min(Number(option('max') ?? 180), 180) * 1000;
const DEX = '/data/local/tmp/phone-agent-bridge.dex';

let t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);
const target = process.env.PHONE_SERIAL ? ['-s', process.env.PHONE_SERIAL] : [];
const adb = (...a) => execFileSync('adb', [...target, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// ---- 전화 없이: 음성 파일을 차례로 들려준다. AI가 말을 마치면 다음 것.
async function sim(dir) {
  const meter = new Meter(log);
  const record = createRecord({ last4: 'sim0', engine: ENGINE, enabled: recording, incoming: ANSWERING });
  const names = (option('clips') ?? 'q1,bye').split(',');
  // 이름 앞에 +를 붙인 클립은 AI가 말하는 도중에 끼어든다.
  const clips = names.map((n) => readFileSync(`${dir}/${n.replace('+', '')}.pcm`));
  let queue = null, pos = 0, step = 0, aiSince = 0, quietSince = 0, ended = 0, over = false, timer;
  const pressed = [];
  let session;
  const closing = ANSWERING && createClosing();
  const endGate = createEndGate({ log, playing: () => pacer.speaking, hang: () => { log('끊음(가짜)'); done(); } });
  const pacer = createPacer((b) => meter.ai(endGate.out(b)));
  const control = createControl({
    meter, log, playing: () => pacer.speaking, settleMs: ENGINE === 'eleven' ? 1200 : 0,
    onHungUp: () => done(),
    phone: { hangup() {}, active: () => false, press: async (k) => { pressed.push(k); log('누름(가짜)', k); } },
  });
  // 끼어들면 바로 멈추기는 받는 전화에서만(openai).
  const barge = ANSWERING && ENGINE === 'openai' && createBarge({ pacer, log, nudge: () => session.nudge() });
  async function done() {
    if (over) return;
    over = true;
    clearInterval(timer);
    endGate.stop();
    pacer.stop();
    control.stop();
    meter.report();
    log('결과', JSON.stringify({ pressed, played: names.slice(0, step) }));
    await Promise.race([session.close(), new Promise((r) => setTimeout(r, 9000))]);
    const file = await record.save((t) => summarize(t, undefined, { incoming: ANSWERING }));
    if (file) log('기록', file);
    process.exit(0);
  }
  session = engine.openSession({
    control: gated(control, endGate, closing), record, log, ...talk, task: option('task'),
    onAudio: (b) => (barge || pacer).push(b),
    onInterrupt: () => pacer.clear(),
    onClosed: () => done(),
  });
  const waited = Date.now();
  while (!session.ready) {
    if (Date.now() - waited > 15000) { log('AI 연결 실패: API 키와 네트워크를 확인하세요'); process.exit(1); }
    await new Promise((r) => setTimeout(r, 100));
  }
  session.greet();
  const begin = Date.now();
  let sent = 0;
  const silence = Buffer.alloc(CHUNK);
  timer = setInterval(() => {
    while (sent * 20 < Date.now() - begin) {
      let chunk = silence;
      if (queue) {
        chunk = Buffer.alloc(CHUNK); queue.copy(chunk, 0, pos, pos + CHUNK);
        pos += CHUNK;
        if (pos >= queue.length) { queue = null; ended = Date.now(); }
      }
      meter.caller(chunk);
      if (barge) barge.caller(chunk);
      session.audio(chunk);
      sent++;
    }
    const now = Date.now();
    if (meter.aiTalking || pacer.speaking) { aiSince ||= now; quietSince = 0; } else { quietSince ||= now; }
    const due = names[step]?.startsWith('+')
      ? aiSince && meter.aiTalking && now - aiSince > 1200
      : aiSince && quietSince && now - quietSince > 1200 && now - ended > 1200;
    if (!queue && step < clips.length && !control.ending && (due || now - (ended || begin) > 12000)) {
      log('재생', names[step]);
      queue = clips[step++]; pos = 0; aiSince = 0;
    }
    if (now - begin > 75_000 || (step === clips.length && !queue && now - ended > 12000 && !control.ending)) done();
  }, 10);
}

// ---- 실제 통화
const callState = () => {
  const out = adb('shell', 'dumpsys telephony.registry | grep -m1 mForegroundCallState');
  const n = Number(/mForegroundCallState=(-?\d+)/.exec(out)?.[1] ?? 0); // 1 ACTIVE, 3 DIALING, 4 ALERTING
  return n === 7 ? 0 : n; // 7 DISCONNECTED
};

async function call(number) {
  if (ANSWERING) {
    if (ENGINE !== 'openai' || ARS || errand) throw new Error('answer는 openai 엔진으로만, --ars·--errand 없이');
    checkAllowed(number);
  } else if (ARS) {
    if (!ARS_NUMBERS.includes(number) || ENGINE !== 'openai') throw new Error(`--ars는 ${ARS_NUMBERS.join('·')}에 openai 엔진으로만`);
  } else if (!/^010\d{8}$/.test(number ?? '')) throw new Error('번호는 010으로 시작하는 11자리 하나만');
  if (errand && !errand.question) throw new Error('--errand는 --question과 함께');
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  if (!ARS && !ANSWERING && (hour < FROM_HOUR || hour >= TO_HOUR)) throw new Error(`한국 시간 ${FROM_HOUR}~${TO_HOUR}시에만 겁니다`);
  if (callState() !== 0) throw new Error('이미 통화 중');
  if (ANSWERING) {
    if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY가 없습니다');
    log(`전화를 기다립니다(${number === undefined ? '모든 번호' : 'ANSWER_NUMBER 번호만'}). 끄면(Ctrl-C) 받지 않습니다`);
  }

  const meter = new Meter(log);
  const record = createRecord({ last4: ARS ? number : number?.slice(-4), engine: ENGINE, enabled: recording, incoming: ANSWERING });
  let bridge, session, control, pacer, endGate, barge, done = false, weHungUp = false;
  const closing = ANSWERING && createClosing();
  // 자동 끊기 표시 파일은 통화마다 따로 둔다(하나를 같이 쓰면 앞 통화의 타이머가 다음 통화를 끊는다).
  const guard = `/data/local/tmp/phone-agent-guard.${Date.now()}`;
  // 받는 통화는 통화 중일 때만 끊는다(울리고 있는 다른 전화를 거절하지 않게).
  const endCall = ANSWERING ? HANGUP_CMD : 'input keyevent KEYCODE_ENDCALL';
  const hangup = () => adb('shell', endCall);
  const vol = /volume is (\d+)/.exec(adb('shell', 'cmd media_session volume --stream 0 --get'))?.[1];
  let live = !ANSWERING; // 받기: 벨에 손대기 전에는 false
  const finish = async (why) => {
    if (done) return;
    done = true;
    if (!live) { log('종료:', why, '(폰은 그대로)'); process.exit(0); }
    const who = weHungUp ? 'AI가 끊음' : why;
    log('종료:', who);
    pacer?.stop();
    control?.stop();
    endGate?.stop();
    for (let i = 0; i < 3 && callState() !== 0; i++) { hangup(); await new Promise((r) => setTimeout(r, 800)); }
    adb('shell', `rm -f ${guard}`); // 남은 타이머가 아무것도 안 하게
    meter.report();
    bridge?.stdin.end();
    // 사용량 보고(session.closed)를 받고 나간다. 안 오면 9초.
    await Promise.race([session?.close(), new Promise((r) => setTimeout(r, ENGINE === 'eleven' ? 35000 : 9000))]);
    record.event(`통화 끝: ${who}`);
    const file = await record.save((t) => summarize(t, ARS, { incoming: ANSWERING })).catch((e) => `저장 실패 ${e.message}`);
    if (file) log('기록', file);
    bridge?.kill();
    if (vol) adb('shell', `cmd media_session volume --stream 0 --set ${vol}`);
    log('통화 상태', callState(), '(0=끊김)');
    process.exit(0);
  };
  process.on('SIGINT', () => finish('중단'));
  process.on('SIGTERM', () => finish('중단'));
  process.on('SIGHUP', () => finish('중단'));
  process.on('uncaughtException', (e) => { log('오류', number ? e.message.replaceAll(number, '***') : e.message); finish('오류'); });

  // 컴퓨터가 죽어도 폰이 스스로 끊는다.
  const arm = () => {
    adb('shell', `touch ${guard}; setsid nohup sh -c 'sleep ${MAX_CALL_MS / 1000 + 45}; [ -f ${guard} ] && ${endCall}' >/dev/null 2>&1 </dev/null &`);
    adb('shell', 'cmd media_session volume --stream 0 --set 1');
  };
  if (!ANSWERING) { adb('shell', 'input keyevent KEYCODE_WAKEUP'); arm(); }
  const dial = () => { adb('shell', `am start -a android.intent.action.CALL -d tel:${number} >/dev/null 2>&1`); log('전화 걸기 요청'); };
  if (!ARS && !ANSWERING) dial();

  let toneUntil = 0; // 버튼을 누르는 동안 AI 음성은 보내지 않는다
  // auto: 송신음으로 누르고, 안내가 그대로 되풀이되면 키 입력으로 바꿔 다시 누른다(lib/dtmf.mjs).
  const wanted = option('dtmf') ?? (ARS ? 'auto' : 'key');
  const buttons = createDtmfSwitch({
    start: wanted === 'auto' ? 'tone' : wanted, auto: wanted === 'auto', log,
    async send(keys, method) {
      record.event(`버튼 ${keys} 누름(${method})`);
      for (const key of keys) {
        if (method !== 'tone') {
          adb('shell', `input keyevent KEYCODE_WAKEUP; sleep 0.5; input keyevent ${KEYCODE[key]}`);
          await new Promise((r) => setTimeout(r, 700));
        }
        if (method !== 'key') {
          toneUntil = Date.now() + 900;
          bridge.stdin.write(tone(key));
          await new Promise((r) => setTimeout(r, 900));
        }
      }
    },
  });
  control = createControl({
    meter, log, ars: !!ARS, playing: () => pacer?.speaking ?? false, settleMs: ENGINE === 'eleven' ? 1200 : 0,
    onHungUp: (why) => finish(why),
    phone: {
      hangup: () => { weHungUp = true; hangup(); },
      active: () => callState() !== 0,
      press: (keys) => buttons.press(keys),
    },
  });
  if (!ARS) endGate = createEndGate({ log, playing: () => pacer?.speaking ?? false, hang: () => { weHungUp = true; hangup(); finish('AI가 끊음'); } });
  if (ANSWERING) barge = createBarge({ pacer, log: (m) => { log(m); record.event(m); }, nudge: () => session?.nudge() });
  const gate = ARS && apologyGate((x) => { if (bridge) pacer.push(x); });
  // 벨이 울릴 때 AI 연결을 미리 열어 두어 받자마자 말할 수 있게 한다.
  const open = () => {
    session ??= engine.openSession({
      task: option('task'), record, log, ...talk,
      control: {
        tool: (n, a) => gated(control, endGate, closing).tool(n, a), said: (t) => { if (gate) gate.said(t); gated(control, endGate, closing).said(t); },
        // 받는 전화에서는 "메시지 남겨 줘" 같은 말이 용건이라 음성사서함으로 보지 않는다.
        heard: (t) => { if (!ARS && !ANSWERING && VOICEMAIL.test(t)) return finish('음성사서함·안내 방송'); buttons.heard(t); gated(control, endGate, closing).heard(t); },
      },
      onAudio: (x) => { if (gate) gate.audio(x); else if (bridge) (barge ?? pacer).push(x); },
      onInterrupt: () => pacer.clear(),
      onClosed: () => finish('AI 세션 끝'),
    });
  };
  // AI 소리를 실제 속도로 폰에 흘린다. 끼어들면 남은 것을 버린다.
  pacer = createPacer((x) => {
    if (!bridge || control.pressing || Date.now() < toneUntil) return;
    if (endGate) x = endGate.out(x);
    meter.ai(x);
    bridge.stdin.write(x);
  });

  // ARS는 받자마자 안내가 나오므로 AI 연결을 먼저 열고 건다.
  if (ARS) {
    open();
    const waited = Date.now();
    while (!session.ready) {
      if (Date.now() - waited > 15000) return finish('AI 연결 실패');
      await new Promise((r) => setTimeout(r, 100));
    }
    dial();
  }
  if (ANSWERING) {
    await waitAndAnswer({
      allowed: number, log, stopped: () => done,
      read: () => adb('shell', STATE_CMD),
      press: () => { live = true; t0 = Date.now(); arm(); adb('shell', ANSWER_CMD); },
    });
    if (done) return;
  }
  const dialed = Date.now();
  let state = 0, last = -1;
  const ringMs = ANSWERING ? 8000 : Number(option('ring') ?? 45) * 1000;
  while (Date.now() - dialed < ringMs) {
    state = callState();
    if (state !== last) { log('통화 상태', state); last = state; }
    // ElevenLabs는 시작 신호 없이 오래 열어 두지 않는다(받은 뒤 연다).
    if (state === 4 && ENGINE !== 'eleven') open();
    if (state === 1) break;
    if (!ANSWERING && state === 0 && Date.now() - dialed > 8000) return finish('연결 안 됨(거절 또는 발신 실패)');
    await new Promise((r) => setTimeout(r, 300));
  }
  if (state !== 1) return finish(ANSWERING ? '받지 못함(그 사이 벨이 끊겼거나 폰이 받지 않음)' : `${ringMs / 1000}초 동안 안 받음`);
  log('받음');
  record.event(ANSWERING ? '통화 시작(걸려 온 전화를 받음)' : '통화 시작(상대가 받음)');
  setTimeout(() => finish(`${MAX_CALL_MS / 1000}초 제한`), MAX_CALL_MS);
  if (ENGINE !== 'eleven') open();
  if (ANSWERING) setTimeout(() => { if (!session.ready) finish('AI 연결 실패'); }, 10_000);

  bridge = spawn('adb', [...target, 'shell', '-T', `CLASSPATH=${DEX} app_process / CallBridge`]);
  bridge.stderr.on('data', (d) => log(String(d).trim()));
  bridge.stdin.on('error', () => {});
  bridge.on('exit', (code) => finish(`다리 종료 ${code}`));
  pacer.start();
  let pending = Buffer.alloc(0), readyAt = 0;
  bridge.stdout.on('data', (d) => {
    readyAt ||= Date.now();
    pending = Buffer.concat([pending, d]);
    while (pending.length >= CHUNK) {
      const chunk = pending.subarray(0, CHUNK);
      pending = pending.subarray(CHUNK);
      meter.caller(chunk);
      barge?.caller(chunk);
      session?.audio(chunk);
    }
  });
  // "여보세요"가 끝났는데 AI가 말이 없거나, 1초 넘게 조용하면 먼저 말을 꺼낸다.
  const opener = ARS ? null : setInterval(() => { // ARS에는 먼저 말하지 않는다.
    // ElevenLabs는 연결하는 순간 첫마디가 나가므로, 말할 때가 된 뒤에 연결한다.
    if (!readyAt || (ENGINE !== 'eleven' && !session.ready)) return;
    const them = meter.sides.caller;
    if (meter.sides.ai.turns) return clearInterval(opener);
    const hello = flag('wait-hello');
    // 쉬지 않고 4초 넘게 말하면 사람의 "여보세요"가 아니라 안내 방송이다.
    if (hello && them.voiced > 4000) { clearInterval(opener); return finish('음성사서함·안내 방송으로 보임'); }
    if (them.turns ? !them.talking && Date.now() - them.last > (hello ? 600 : 700) : Date.now() - readyAt > (hello ? 1800 : 1000)) {
      clearInterval(opener);
      if (ENGINE === 'eleven') open(); else session.greet();
    }
  }, 100);
  setInterval(() => { if (callState() === 0) finish('상대가 끊음'); }, 1000);
}

if (!engine) { console.error('--engine openai|eleven'); process.exit(2); }
else if (mode === 'doctor') process.exitCode = report(diagnose());
else if (mode === 'sim' && arg) sim(arg).catch((e) => { log('오류', e.message); process.exit(1); });
else if (mode === 'call' && !ANSWERING) call(arg).catch((e) => { log('오류', e.message.replaceAll(arg || '-', '***')); process.exit(1); });
else if (mode === 'answer') {
  const allowed = process.env.ANSWER_NUMBER;
  call(allowed).catch((e) => { log('오류', allowed ? e.message.replaceAll(allowed, '***') : e.message); process.exit(1); });
}
else { console.error('usage: call.mjs doctor | call <번호> | answer | sim <pcm 폴더> [--clips a,b] [--answer]'); process.exit(2); }
