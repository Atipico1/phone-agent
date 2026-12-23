// AI가 부르는 버튼·끊기를 코드에서 거르는 규칙. 안내 문장은 메모리에만 있고 저장하지 않는다.
const SECRET = /주민\s*(등록)?\s*번호|생년월일|카드\s*번호|유효\s*기간|cvc|비밀\s*번호|계좌\s*번호|인증\s*번호|여권|면허\s*번호|(여섯|일곱|열세|열여섯|네|\d+)\s*자리/i;
const COMMIT = /결제|납부|이체|송금|구매|주문|계약|가입|신청|해지|해약|탈퇴|취소|환불|변경|동의|확정|승인/;
const CONFIRM = /맞(으면|으시면|습니까)|진행하(려면|시려면|시겠)|원하시면|동의하시면|확정하(려면|시려면)/;
const WORD = { 0: '영|공', 1: '일', 2: '이', 3: '삼', 4: '사', 5: '오', 6: '육', 7: '칠', 8: '팔', 9: '구', '*': '별표', '#': '우물\\s*정|샵' };

const names = (key) => {
  const digit = key === '*' || key === '#' ? `\\${key}` : `(?<!\\d)${key}`;
  return new RegExp(`(${digit}|${WORD[key]})\\s*(번|자|표)?(을|를)?\\s*(번|눌|입력|선택)|(${digit})\\s*번|${key === '#' ? '우물\\s*정|샵' : key === '*' ? '별표' : '(?!)'}`);
};

// 사람(상담원)에게 넘어가는 번호는 ARS 시험에서 누르지 않는다.
const AGENT = /상담\s*(원|사|직원)|직원\s*연결/;

/** ARS 모드: 99, 02# 같은 이어 누르기(4자리까지)를 허용하되 상담원 번호는 막는다. */
export function refuseArs(keys, announcement) {
  if (typeof keys !== 'string' || !/^[0-9*#]{1,4}$/.test(keys)) return '0~9, *, #를 한 번에 4자리까지만 누를 수 있습니다';
  const text = announcement.trim();
  if (!text) return '들은 안내가 없습니다. 안내를 듣고 누르세요';
  if (SECRET.test(text)) return '개인정보·카드·비밀번호 입력은 AI가 누를 수 없습니다. 사람이 해야 합니다';
  const toAgent = text.split(/[,.!?。]|(?<=번)(?=\s)|그리고|또는/).some((c) => AGENT.test(c) && names(keys[0]).test(c));
  if (keys === '0' || toAgent) return '상담원 연결 번호는 누르지 않습니다';
  if (keys.length > 1) return COMMIT.test(text) ? '결제·계약·해지 안내가 섞여 있어 이어 누를 수 없습니다' : null;
  return refuseKey(keys, announcement);
}

/** 이 안내를 듣고 key를 눌러도 되는지. 모르면 누르지 않는다. 반환: null이면 허용, 아니면 거절 이유. */
export function refuseKey(key, announcement) {
  if (typeof key !== 'string' || !/^[0-9*#]$/.test(key)) return '한 번에 0~9, *, # 중 하나만 누를 수 있습니다';
  const text = announcement.trim();
  if (!text) return '들은 안내가 없습니다. 안내를 끝까지 들은 뒤 누르세요';
  if (SECRET.test(text)) return '개인정보·카드·비밀번호 입력은 AI가 누를 수 없습니다. 사람이 해야 합니다';
  if (!COMMIT.test(text)) return null;
  // 결제·해지 같은 말이 있는 안내는, 그 말이 없는 항목의 번호만 누른다.
  const clauses = text.split(/[,.!?。]|(?<=번)(?=\s)|(?<=눌러\s?주세요)|그리고|또는/);
  // "…확정합니다. 1번을 눌러 주세요"처럼 번호 문장에 내용이 없으면 앞 문장까지 본다.
  const bare = (c) => c.replace(/눌러\s?(주세요|주십시오)?|입력|선택|우물\s*정|별표|[0-9*#\s번자표을를은는]/g, '').length < 2;
  const mine = clauses.map((c, i) => (names(key).test(c) && bare(c) ? `${clauses[i - 1] ?? ''} ${c}` : c)).filter((c) => names(key).test(c));
  if (mine.length && mine.every((c) => !COMMIT.test(c) && !CONFIRM.test(c))) return null;
  return '결제·계약·해지 같은 확정에 해당할 수 있어 AI가 누를 수 없습니다. 사람이 해야 합니다';
}

// AI가 도구 없이 말로만 "끊겠습니다"라고 하거나, 상대가 끊어 달라고 한 경우를 잡는다.
export const AI_BYE = /들어가세요|안녕히\s*계세요|알겠습니다[~.!,\s]*네[~.!,\s]*네|(?<!면\s?)(끊겠습니다|끊을게요|끊을게|끊겠어요|끊습니다)|(통화|전화)(를|는)?\s*(종료|마치)(하)?(겠습니다|ㄹ게요|할게요)/;
export const CALLER_BYE = /끊어\s*(줘|주세요|주십|라|요)|(이만|그만|이제)\s*끊|끊자|끊을게|(전화|통화)\s*(종료해|끝내\s*(줘|주))/;
// 음성사서함·안내 방송. 들리면 말을 남기지 않고 끊는다.
export const VOICEMAIL = /음성\s*사서함|삐\s*(소리|하는)|메시지를?\s*(남겨|녹음)|전화를?\s*받을\s*수\s*없|연결(이)?\s*(되지|할 수)\s*(않|없)/;
// 인사에 대한 맞인사·맞장구뿐인지. 그 밖의 말이 섞이면 새 이야기로 본다.
const ACK = /^(네+|넵|예+|응+|어+|음+|아+|오케이|그래(요)?|그럼|그렇게|좋아(요)?|알겠.*|알았.*|들어가.*|끊(어|을게).*|안녕.*|수고.*|고마워.*|고맙.*|감사.*|좋은|하루|저녁|밤|되세요|보내(세요|요)?|바이|빠이|해(요)?|하세요|부탁(해(요)?|드려요)|ㅇㅇ)$/;
export function onlyAck(text) {
  return text.split(/[\s,.!?~…]+/).filter(Boolean).every((w) => ACK.test(w));
}
export const KEEP = /끊지\s*(마|말)/;

// 상대가 작별 인사를 했다. AI 인사가 늦어도 끊는다.
export const CALLER_FAREWELL = /들어가세요|안녕히\s*(계세요|가세요)|끊을게/;

// 받는 전화에서 AI가 끊어도 되는지. 상대가 끊겠다는 뜻을 분명히 말했을 때만이고,
// "끊지 마"라고 한 통화에서는 감사·"없어요"로는 부족하고 작별 말이 있어야 한다.
const FAREWELL = /끊(을게|을께|겠|어\s*요|자|어\s*(줘|주세요|라))|들어가(세요|요)|수고(하세요|하십|해요)|안녕히\s*(계세요|가세요)|(이만|그만|이제)\s*끊/;
const WRAP_UP = /감사(합니다|해요)|고맙(습니다|다)|고마워|그게\s*다|없(어요|습니다|어)(?![가-힣])/;
export function createClosing() {
  let text = '', keep = false;
  return {
    heard(delta) {
      text = (text + delta).slice(-30);
      // "끊지 마" 앞의 말은 끊자는 뜻으로 다시 세지 않는다.
      if (KEEP.test(text)) { keep = true; text = ''; }
    },
    get allowed() { return FAREWELL.test(text) || (!keep && WRAP_UP.test(text)); },
  };
}
