import test from 'node:test';
import assert from 'node:assert/strict';
import { tone, FREQ, createDtmfSwitch } from '../src/lib/dtmf.mjs';
import { refuseKey, refuseArs, onlyAck, AI_BYE, CALLER_BYE } from '../src/lib/guard.mjs';
import { createRecord } from '../src/lib/record.mjs';
import { rms } from '../src/lib/meter.mjs';
import { createPacer, apologyGate } from '../src/lib/pacer.mjs';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createControl } from '../src/lib/control.mjs';

const power = (buf, f, rate = 24000) => {
  const k = 2 * Math.cos(2 * Math.PI * f / rate);
  let a = 0, b = 0;
  for (let i = 0; i < buf.length / 2; i++) [a, b] = [buf.readInt16LE(i * 2) + k * a - b, a];
  return a * a + b * b - k * a * b;
};

test('DTMF 음을 Goertzel로 되읽으면 같은 키가 나온다', () => {
  for (const key of Object.keys(FREQ)) {
    const buf = tone(key);
    const best = (list) => list.map((f) => [power(buf, f), f]).sort((x, y) => y[0] - x[0]);
    const low = best([697, 770, 852, 941]), high = best([1209, 1336, 1477, 1633]);
    assert.deepEqual([low[0][1], high[0][1]], FREQ[key], key);
    assert.ok(low[0][0] > low[1][0] * 20 && high[0][0] > high[1][0] * 20, key);
  }
});

test('안내에 따라 버튼을 허용하거나 막는다', () => {
  const menu = '배송 조회는 1번, 상담원 연결은 0번을 눌러 주세요.';
  assert.equal(refuseKey('1', menu), null);
  assert.equal(refuseKey('0', menu), null);
  assert.ok(refuseKey('12', menu));
  assert.ok(refuseKey('1', ''));
  assert.ok(refuseKey('9', '주민등록번호 앞 여섯 자리를 눌러 주세요'));
  assert.ok(refuseKey('1', '카드번호를 입력해 주세요'));
  assert.ok(refuseKey('1', '비밀번호 입력 후 우물 정자를 눌러 주세요'));
  assert.ok(refuseKey('1', '해지하시려면 1번을 눌러 주세요'));
  assert.ok(refuseKey('1', '결제 금액은 만 원입니다. 맞으면 1번, 아니면 2번'));
  assert.ok(refuseKey('1', '해지 접수를 확정합니다. 1번을 눌러 주세요'));
  assert.equal(refuseKey('0', '요금 결제는 1번, 상담원 연결은 0번'), null);
  assert.ok(refuseKey('1', '요금 결제는 1번, 상담원 연결은 0번'));
});

test('작별 말 감지', () => {
  for (const s of ['네, 끊겠습니다.', '그럼 끊을게요', '통화를 종료하겠습니다']) assert.match(s, AI_BYE, s);
  for (const s of ['원하시면 끊어 드릴까요?', '끊지 않을게요']) assert.doesNotMatch(s, AI_BYE, s);
  for (const s of ['이제 끊어 줘', '그만 끊자', '전화 끊어 주세요']) assert.match(s, CALLER_BYE, s);
});

test('끊기는 AI 인사가 끝난 뒤, 안 끊기면 다시 시도하고, 누르기는 새 안내마다 한 번', async () => {
  let t = 0, tries = 0;
  const meter = { sides: { ai: { talking: false, last: 0 }, caller: { talking: false, last: 0 } } };
  const pressed = [];
  let done;
  const hung = new Promise((r) => { done = r; });
  const c = createControl({
    meter, now: () => t, wait: async (ms) => { t += ms; }, onHungUp: done,
    phone: { hangup: () => tries++, active: () => tries < 2, press: async (k) => pressed.push(k) },
  });
  t = 10000;
  c.heard('배송 조회는 1번을 눌러 주세요');
  assert.equal((await c.tool('press_key', { key: '1' })).ok, true);
  assert.equal((await c.tool('press_key', { key: '1' })).ok, false); // 새 안내 없이 연달아 못 누른다
  await c.tool('hang_up', {});
  await hung;
  assert.equal(tries, 2);
  assert.deepEqual(pressed, ['1']);
});

test('도구 없이 말로만 "끊겠습니다"라고 해도 끊고, "끊지 마"면 안 끊는다', async () => {
  const run = async (feed) => {
    let t = 0, hung = 0;
    const meter = { sides: { ai: { talking: false, last: 0 }, caller: { talking: false, last: 0 } } };
    const c = createControl({
      meter, now: () => t, wait: async (ms) => { t += ms; }, fallbackMs: 10,
      phone: { hangup: () => hung++, active: () => false, press: async () => {} },
    });
    feed(c);
    await new Promise((r) => setTimeout(r, 50));
    c.stop();
    return hung;
  };
  assert.equal(await run((c) => c.said('네, 그럼 끊겠습니다.')), 1);
  assert.equal(await run((c) => c.heard('이제 끊어 줘')), 1);
  assert.equal(await run((c) => { c.heard('이제 끊어 줘'); c.heard(' 아니 끊지 마'); }), 0);
});

test('기록은 긴 숫자를 가리고 본인만 읽게 저장한다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rec-'));
  const r = createRecord({ last4: '0000', engine: 'x', dir });
  r.add('상대', '카드는 1234-5678-9012-3456이고 주민번호 900101-1234567, 공일공 일이삼사오육칠팔. 7시에 2명');
  r.add('AI', '네 알겠습니다');
  const file = await r.save(async () => '- 결과: 시험\n- 약속한 것: 없음\n- 할 일: 없음');
  const text = readFileSync(file, 'utf8');
  assert.ok(!/1234|5678|900101|일이삼사/.test(text), text);
  assert.match(text, /7시에 2명/);
  assert.match(text, /^- 결과/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(createRecord({ enabled: false, dir }).body(), '');
});

test('속도 조절기는 조용한 조각을 말소리로 세지 않는다', () => {
  const p = createPacer(() => {});
  p.push(Buffer.alloc(4800));
  assert.equal(p.speaking, false);
  p.push(tone('1'));
  assert.equal(p.speaking, true);
  p.clear();
  assert.equal(p.speaking, false);
  p.stop();
});

// 끝인사 뒤 상대 행동을 가짜 시계로 흘려 본다. script(t)가 그 시각의 상대 말 상태와 글을 만든다.
async function afterBye(script) {
  let t = 100_000, hung = 0, stop = false;
  const meter = { sides: { ai: { talking: false, last: 99_900 }, caller: { talking: false, last: 0 } } };
  let done;
  const finished = new Promise((r) => { done = r; });
  const logs = [];
  const c = createControl({
    meter, now: () => t,
    wait: async (ms) => { t += ms; script?.(t - 100_000, meter.sides.caller, c); if (t > 140_000 || stop) done(); await null; },
    log: (...a) => { logs.push(a.join(' ')); if (/끊지 않음/.test(a[0])) done(); },
    phone: { hangup: () => hung++, active: () => false, press: async () => {} },
    onHungUp: () => done(),
  });
  await c.tool('hang_up', {});
  await finished;
  return { hung, at: t - 100_000, logs, ending: c.ending };
}
const speak = (from, to, text) => (ms, them, c) => {
  if (ms >= from && ms < to) { them.talking = true; them.last = 100_000 + ms; }
  else if (ms >= to && them.talking) { them.talking = false; c.heard(text); }
};

test('끝인사 뒤 상대가 인사하면 그 말이 끝나고 1초쯤 뒤에 끊는다', async () => {
  const r = await afterBye(speak(1000, 2500, '네 들어가세요'));
  assert.equal(r.hung, 1);
  assert.ok(r.at >= 3400 && r.at <= 5200, String(r.at));
});

test('끝인사 뒤 상대가 새 말을 꺼내면 끊지 않는다', async () => {
  const r = await afterBye(speak(1000, 3000, '아 근데 몇 시에 갈 건데?'));
  assert.equal(r.hung, 0);
  assert.equal(r.ending, false);
});

test('끝인사 뒤 4~5초 조용하면 끊는다', async () => {
  const r = await afterBye();
  assert.equal(r.hung, 1);
  assert.ok(r.at >= 4500 && r.at <= 7500, String(r.at));
});

test('맞인사와 새 이야기를 가른다', () => {
  for (const s of ['네 들어가세요', '어 그래 알았어', '네네 감사합니다', '응 좋은 하루 보내요', '']) assert.equal(onlyAck(s), true, s);
  for (const s of ['아 근데 몇 시에 와?', '네 그리고 김치도 챙겨 오라고 해', '잠깐만']) assert.equal(onlyAck(s), false, s);
});

test('조각으로 온 맞인사는 새 말로 보지 않는다', () => {
  assert.ok(onlyAck(['응', ' ,들', '어가', '요'].join('')));
});

test('속도 조절기: 늦게 온 조각은 잠깐 모았다가 이어 낸다', async () => {
  const out = [];
  const p = createPacer((b) => out.push(rms(b) > 100), { bufferMs: 120 });
  const piece = Buffer.alloc(960); // 20ms
  for (let i = 0; i < 960; i += 2) piece.writeInt16LE(i % 96 < 48 ? 3000 : -3000, i);
  for (let i = 0; i < 20; i++) { p.push(piece); await new Promise((r) => setTimeout(r, i % 4 ? 2 : 80)); } // 들쭉날쭉 도착
  await new Promise((r) => setTimeout(r, 400));
  p.stop();
  const first = out.indexOf(true), last = out.lastIndexOf(true);
  assert.equal(out.filter(Boolean).length, 20);
  assert.ok(out.slice(first, last).filter((x) => !x).length <= 4, out.map(Number).join(''));
});

test('ARS 이어 누르기: 99·02#은 되고 상담원 번호·개인정보 안내는 막는다', () => {
  const menu = '단기예보는 1번, 다른 지역 날씨는 99번, 상담사 연결은 0번, 다시 들으시려면 별표를 눌러 주십시오';
  assert.equal(refuseArs('1', menu), null);
  assert.equal(refuseArs('99', menu), null);
  assert.equal(refuseArs('*', menu), null);
  assert.match(refuseArs('0', menu), /상담원/);
  assert.match(refuseArs('2', '상담원 연결은 2번'), /상담원/);
  assert.equal(refuseArs('02#', '지역번호를 누르신 후 우물정자를 눌러 주세요'), null);
  assert.match(refuseArs('1234', '주민등록번호를 입력해 주세요'), /개인정보/);
  assert.match(refuseArs('12345', menu), /4자리/);
});

test('ARS에서는 안내가 계속 말해도 바로 끊는다', async () => {
  let hung = 0;
  const meter = { sides: { ai: { talking: false, last: 0 }, caller: { talking: true, last: Date.now() } } };
  const c = createControl({ meter, ars: true, phone: { hangup: () => hung++, active: () => false, press: async () => {} } });
  c.heard('통화를 끝내시려면 끊어 주세요');
  await c.tool('hang_up');
  await new Promise((r) => setTimeout(r, 3500));
  assert.equal(hung, 1);
});

test('ARS: AI 혼잣말은 막고 사과는 앞부분부터 내보낸다', () => {
  const out = [];
  const g = apologyGate((b) => out.push(b.toString()), { now: () => 1000 });
  g.audio(Buffer.from('a')); g.said('지역 번호를 누를게요');
  assert.deepEqual(out, []);
  g.audio(Buffer.from('b')); g.said('아, 죄송합니다. 끊'); g.audio(Buffer.from('c'));
  assert.deepEqual(out, ['a', 'b', 'c']);
});

test('ARS: 안내가 계속 말해도 바로 누른다', async () => {
  const pressed = [];
  const meter = { sides: { ai: { talking: false, last: 0 }, caller: { talking: true, last: Date.now() } } };
  const c = createControl({ meter, ars: true, phone: { hangup() {}, active: () => false, press: async (k) => pressed.push(k) } });
  c.heard('서울 지역 일번, 다른 지역은 구십구번');
  assert.equal((await c.tool('press_key', { key: '1' })).ok, true);
  assert.deepEqual(pressed, ['1']);
});

test('버튼 방식: 같은 안내가 되풀이되면 키 입력으로 바꿔 다시 누르고, 넘어가면 그대로 둔다', async () => {
  const sent = [];
  let t = 0;
  const menu = '서울 지역 일번, 과천시 광명시 이번, 다른 지역의 날씨를 원하시면 구십구번, 상담사 연결은 영번, 다시 듣기를 원하시면 별표를 눌러주십시오';
  const b = createDtmfSwitch({ send: async (k, m) => sent.push(`${k}:${m}`), now: () => (t += 5000) });
  b.heard(menu); await b.press('1');
  await b.heard(menu);
  assert.deepEqual(sent, ['1:tone', '1:key']);
  await b.heard(menu); // 한 번만 바꿔 누른다
  assert.equal(sent.length, 2);
  await b.press('2');
  await b.heard('서울 지방의 내일은 대체로 맑겠고 아침 최저기온은 영하 사도 낮 최고기온은 영상 삼도가 되겠습니다');
  assert.deepEqual(sent.slice(2), ['2:key']);
});
