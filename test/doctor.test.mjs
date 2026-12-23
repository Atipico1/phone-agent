import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnose, report } from '../src/lib/doctor.mjs';

// 가짜 도구와 폰. 부른 명령을 모아 읽기 전용인지 본다.
function fake({ devices = 'SERIAL123\tdevice', sdk = '35', dex = true, can = 'true' } = {}) {
  const calls = [];
  const run = (cmd, args) => {
    const line = [cmd, ...args].join(' ');
    calls.push(line);
    if (line === 'adb devices') return { ok: true, out: `List of devices attached\n${devices}\n` };
    if (cmd === 'javac') return { ok: true, out: 'javac 21.0.1\n' };
    if (line.includes('getprop')) return { ok: true, out: `${sdk}\n` };
    if (args.at(-1).startsWith('ls ')) return { ok: dex, out: '' };
    if (line.includes('probe')) return { ok: true, out: `BRIDGE interceptable=${can} mode=0` };
    return { ok: true, out: '' };
  };
  return { run, calls };
}
const text = (checks) => { const out = []; const code = report(checks, (l) => out.push(l)); return { code, out: out.join('\n') }; };

test('doctor: 다 갖추면 0, 키 값과 시리얼은 찍지 않고 폰은 읽기만 한다', () => {
  const { run, calls } = fake();
  const r = text(diagnose({ run, env: { OPENAI_API_KEY: 'sk-secret' }, node: '22.1.0', keyFile: '' }));
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /sk-secret|SERIAL123/);
  for (const c of calls.filter((c) => c.includes(' shell '))) assert.match(c, /shell (getprop |ls |CLASSPATH=.* CallBridge probe$)/);
});

test('doctor: 막힌 곳마다 다음 할 일을 알려 준다', () => {
  const check = (opts, name, env = {}, keyFile = '') => {
    const c = diagnose({ run: fake(opts).run, env, node: '22.1.0', keyFile }).find((x) => x.name === name);
    assert.equal(c.ok, false, name);
    return c.next;
  };
  assert.match(check({ devices: '' }, '폰 연결'), /USB 디버깅/);
  assert.match(check({ devices: 'A1\tunauthorized' }, '폰 연결'), /허용/);
  assert.match(check({ devices: 'A1\tdevice\nB2\tdevice' }, '폰 연결'), /PHONE_SERIAL/);
  assert.match(check({ sdk: '31' }, '안드로이드'), /13/);
  assert.match(check({ dex: false }, '브릿지'), /build-bridge/);
  assert.match(check({ can: 'false' }, '브릿지'), /다른 폰/);
  assert.match(check({}, 'OpenAI API 키', {}, 'OPENAI_API_KEY=\n'), /문서 5번/);
});

test('doctor: 키 파일만 있어도 통과한다', () => {
  const checks = diagnose({ run: fake().run, env: {}, node: '22.1.0', keyFile: 'OPENAI_API_KEY=sk-file\n' });
  assert.equal(text(checks).code, 0);
  assert.doesNotMatch(text(checks).out, /sk-file/);
});
