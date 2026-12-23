// 전화 받기: 벨 울림과 발신 번호를 읽고 받는다. 허용 번호를 주면 그 번호만 받는다. 번호는 화면과 기록에 남기지 않는다.
// 폰 조작(read, press)은 밖에서 받는다.

/** 폰에서 상태 줄만 뽑는 명령. 번호가 든 다른 로그는 가져오지 않는다. */
export const STATE_CMD = "dumpsys telephony.registry | grep -E '^ *(Phone Id=|mCallState=|mRingingCallState=|mForegroundCallState=|mBackgroundCallState=|mCallIncomingNumber=)'";

/** 벨이 울릴 때만 받는 키. 누르기 직전에 폰에서 한 번 더 확인한다. */
export const ANSWER_CMD = 'dumpsys telephony.registry | grep -qE "^ *mRingingCallState=5" && input keyevent KEYCODE_CALL || true';

/** 통화 중(ACTIVE)일 때만 끊는다. 울리고 있는 다른 전화를 거절하지 않는다. */
export const HANGUP_CMD = 'dumpsys telephony.registry | grep -qE "^ *mForegroundCallState=1$" && input keyevent KEYCODE_ENDCALL || true';

// PreciseCallState: 0 없음, 1 통화 중, 5 벨, 6 통화 중 대기, 7 끊김
const INCOMING = 5;

/** 하이픈·공백을 빼고 +82만 0으로 바꾼다. 그 밖에는 글자 그대로 비교한다. */
export const normalize = (n) => String(n ?? '').replace(/[\s-]/g, '').replace(/^\+82(?=10)/, '0');

export function parseState(out) {
  const blocks = String(out).split(/(?=Phone Id=)/);
  const num = (b, key) => Number(new RegExp(`${key}=(-?\\d+)`).exec(b)?.[1] ?? 0);
  let ringing = null, busy = false;
  for (const b of blocks) {
    const ring = num(b, 'mRingingCallState');
    if (ring === INCOMING && !ringing) ringing = { number: /mCallIncomingNumber=(.*)/.exec(b)?.[1]?.trim() ?? '' };
    else if (ring > 0 && ring !== 7) busy = true;
    if (![0, 7].includes(num(b, 'mForegroundCallState')) || ![0, 7].includes(num(b, 'mBackgroundCallState'))) busy = true;
  }
  return { ringing, busy };
}

/** 'answer'만 받는다. allowed가 undefined면 모든 번호(번호 없음 포함). 그 밖의 결과는 폰을 그대로 둔다. */
export function decide({ ringing, busy }, allowed) {
  if (!ringing) return 'idle';
  if (busy) return 'busy';
  if (allowed === undefined) return 'answer';
  const from = normalize(ringing.number), want = normalize(allowed);
  if (!from) return 'unknown';
  return want && from === want ? 'answer' : 'other';
}

/** 번호를 주지 않은 것(undefined)만 전체 허용이다. 빈 값이나 틀린 값은 멈춘다. */
export function checkAllowed(allowed) {
  if (allowed !== undefined && !/^010\d{8}$/.test(normalize(allowed))) throw new Error('ANSWER_NUMBER가 010 11자리가 아닙니다(모든 번호를 받으려면 변수를 지웁니다)');
}

const WHY = { busy: '이미 통화 중이라 그대로 둠', unknown: '발신 번호를 못 읽어 그대로 둠', other: '허용한 번호가 아니라 그대로 둠' };

/** 받을 벨이 울릴 때까지 기다렸다가 받는다. 벨이 끊기면 계속 기다린다. */
export async function waitAndAnswer({ allowed, read, press, log = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), stopped = () => false, pollMs = 500 }) {
  checkAllowed(allowed);
  let last = 'idle';
  while (!stopped()) {
    const what = decide(parseState(await read()), allowed);
    if (what === 'answer') {
      log('전화 옴');
      await press();
      return true;
    }
    if (what !== last && WHY[what]) log(WHY[what]);
    if (what === 'idle' && last !== 'idle') log('벨 끝남, 계속 기다림');
    last = what;
    await sleep(pollMs);
  }
  return false;
}
