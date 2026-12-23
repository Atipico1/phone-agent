// 세팅 상태를 읽기만 하고 다음 할 일을 알려 준다. 전화를 걸지 않고 폰에 아무것도 올리거나 누르지 않는다.
// 키 값, 전화번호, 폰 시리얼은 출력하지 않는다(명령의 원래 출력도 그대로 찍지 않는다).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const DEX = '/data/local/tmp/phone-agent-bridge.dex';

const exec = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20_000 });
  return { ok: !r.error && r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
const read = (path) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };

export function diagnose({
  run = exec, env = process.env, node = process.versions.node,
  keyFile = read(join(homedir(), '.config/phone-agent/env')),
} = {}) {
  const checks = [];
  const add = (ok, name, state, next) => checks.push({ ok, name, state, next });

  add(Number(node.split('.')[0]) >= 22, 'Node.js', node, 'Node.js 22 이상을 설치합니다(문서 1번)');
  const adbOk = run('adb', ['version']).ok;
  add(adbOk, 'adb', adbOk ? '있음' : '없음', 'adb를 설치합니다(문서 1번)');
  const javac = run('javac', ['-version']);
  const java = javac.ok ? Number(/javac (\d+)/.exec(javac.out)?.[1] ?? 0) : 0;
  add(java >= 17, 'javac', java ? String(java) : '없음', 'JDK 17 이상을 설치하고 PATH를 확인합니다(문서 1번)');
  const curl = run('curl', ['--version']).ok;
  add(curl, 'curl', curl ? '있음' : '없음', 'curl을 설치합니다(문서 1번)');

  phone();
  function phone() {
    if (!adbOk) return add(false, '폰 연결', '확인 못 함', 'adb를 설치한 뒤 다시 확인합니다');
    const devices = run('adb', ['devices']).out.split('\n').slice(1)
      .map((l) => /^(\S+)\s+(device|unauthorized|offline|no permissions)/.exec(l))
      .filter(Boolean).map(([, serial, state]) => ({ serial, state }));
    const serial = env.PHONE_SERIAL;
    const picked = serial ? devices.find((d) => d.serial === serial) : devices[0];
    if (!devices.length) return add(false, '폰 연결', '연결된 기기 없음', '데이터용 케이블로 연결하고 USB 디버깅을 켭니다(문서 2번)');
    if (!serial && devices.length > 1) return add(false, '폰 연결', `기기 ${devices.length}대`, '쓸 폰을 PHONE_SERIAL로 지정합니다(문서 2번)');
    if (!picked) return add(false, '폰 연결', 'PHONE_SERIAL의 기기가 없음', 'PHONE_SERIAL을 확인합니다');
    const fix = {
      unauthorized: '폰 잠금을 풀고 USB 디버깅 허용을 누릅니다(사용자)',
      offline: '케이블을 다시 꽂고 adb kill-server를 실행합니다',
      'no permissions': 'Linux udev 규칙을 설정합니다(문서 1번)',
    }[picked.state];
    if (fix) return add(false, '폰 연결', picked.state, fix);
    add(true, '폰 연결', '연결됨', '');

    const shell = (command) => run('adb', ['-s', picked.serial, 'shell', command]);
    const sdk = Number(shell('getprop ro.build.version.sdk').out.trim()) || 0;
    add(sdk >= 33, '안드로이드', sdk ? `API ${sdk}` : '확인 못 함', 'Android 13(API 33) 이상인 폰이 필요합니다');
    if (sdk < 33) return;
    if (!shell(`ls ${DEX}`).ok) return add(false, '브릿지', '폰에 없음', 'scripts/build-bridge.sh를 실행합니다(문서 4번)');
    const probe = shell(`CLASSPATH=${DEX} app_process / CallBridge probe`).out;
    const can = /BRIDGE interceptable=(true|false)/.exec(probe)?.[1];
    add(can === 'true', '브릿지', can ? `interceptable=${can}` : '실행 실패',
      can === 'false' ? '이 폰은 통화 음성 접근이 안 됩니다. 다른 폰이 필요합니다(문서 8번)' : 'scripts/build-bridge.sh를 다시 실행해 오류를 봅니다(문서 8번)');
  }

  const inEnv = !!env.OPENAI_API_KEY;
  const inFile = /^\s*(export\s+)?OPENAI_API_KEY=["']?[^\s"']/m.test(keyFile);
  add(inEnv || inFile, 'OpenAI API 키', inEnv ? '환경 변수에 있음' : inFile ? '키 파일에 있음' : '없음',
    '사용자가 자기 터미널에서 키를 저장합니다(문서 5번)');
  return checks;
}

export function report(checks, print = console.log) {
  for (const c of checks) print(c.ok ? `✔ ${c.name}: ${c.state}` : `✘ ${c.name}: ${c.state} → ${c.next}`);
  const failed = checks.filter((c) => !c.ok).length;
  print(failed
    ? `남은 항목 ${failed}개. 위에서부터 처리한 뒤 다시 실행하세요.`
    : '점검 통과. 키가 유효한지와 통화가 되는지는 확인하지 않았습니다(문서 3·6번).');
  return failed ? 1 : 0;
}
