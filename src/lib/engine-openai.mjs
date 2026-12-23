// gpt-live(풀 듀플렉스) 연결. 끊기·버튼은 Responses 위임의 함수 호출로 온다.
import { liveInstructions } from './prompt.mjs';

const RATE = 24000;
const BACKEND = `당신은 전화 통화 중인 음성 AI의 도구 실행기입니다. 방금 대화를 보고 필요한 도구만 부릅니다.
통화를 끝내야 하면 hang_up을 부르세요. 상대가 끊지 말라고 했으면 부르지 않습니다.
상대가 눌러 달라고 한 번호나 ARS 버튼은 press_key로 한 번에 하나만 누릅니다. 거절되면 다시 시도하지 말고 이유를 짧게 전하세요.
답은 한국어 한 문장입니다.`;

const TOOLS = [
  { type: 'function', name: 'hang_up', description: '지금 전화를 끊는다', parameters: { type: 'object', properties: {}, required: [], additionalProperties: false } },
  { type: 'function', name: 'press_key', description: '통화 중 전화 버튼 하나를 누른다', parameters: { type: 'object', properties: { key: { type: 'string', enum: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '#'] } }, required: ['key'], additionalProperties: false } },
];

// ARS 모드: 뒤쪽 모델도 목적을 알아야 번호를 고른다. 99 같은 이어 누르기를 한 번에 받는다.
const ARS_TOOLS = [TOOLS[0], { type: 'function', name: 'press_key', description: '전화 버튼을 누른다. 99나 02#처럼 이어 눌러야 하면 한 번에 넘긴다', parameters: { type: 'object', properties: { key: { type: 'string', description: '0~9, *, # 로 된 1~4자' } }, required: ['key'], additionalProperties: false } }];
const arsBackend = (goal) => `당신은 ARS에 전화한 음성 AI의 도구 실행기입니다. 목적: ${goal}
방금 들은 안내를 보고 목적에 맞는 번호를 press_key로 누릅니다. 안내에 없는 번호는 만들지 않습니다. 잘못 들어갔으면 안내가 알려 준 이전 메뉴 번호로 돌아갑니다.
상담원 연결 번호는 누르지 않습니다. 목적한 정보를 다 들었거나 사람이 받았거나 개인정보를 요구하면 hang_up을 부릅니다. 도구가 거절하면 같은 입력을 되풀이하지 않습니다.
답은 한국어 한 문장입니다.`;

export function openSession({ instructions, first, voice = 'noeul', eagerness = 'high', task, ars, control, record, log = () => {}, onStarted = () => {}, onAudio, onClosed = () => {}, onUsage }) {
  const ws = new WebSocket('wss://api.openai.com/v1/live/sessions', {
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
  });
  const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  let usage = null;
  let started = false;
  ws.addEventListener('open', () => send({
    type: 'session.start',
    session: {
      model: 'gpt-live-1.2',
      instructions: instructions ?? liveInstructions({ task }),
      speech_eagerness: eagerness,
      audio: { format: { type: 'audio/pcm', rate: RATE }, output: { voice } },
      delegation: { type: 'responses', responses: { model: 'gpt-6-luna', instructions: ars ? arsBackend(ars) : BACKEND, tools: ars ? ARS_TOOLS : TOOLS, tool_choice: 'auto', parallel_tool_calls: false, reasoning: { effort: 'low' } } },
    },
  }));
  ws.addEventListener('message', (m) => {
    const e = JSON.parse(m.data);
    if (e.type === 'session.started') { started = true; log('AI 세션 시작'); onStarted(); }
    else if (e.type === 'session.output_audio.delta') onAudio(Buffer.from(e.delta, 'base64'));
    else if (e.type === 'session.usage.updated') usage = e.usage;
    else if (e.type === 'session.closed') { usage = e.usage ?? usage; ws.close(); }
    else if (e.type === 'session.input_transcript.delta') { record?.add('상대', e.delta); control?.heard(e.delta ?? ''); }
    else if (e.type === 'session.output_transcript.delta') { record?.add('AI', e.delta); control?.said(e.delta ?? ''); }
    else if (e.type === 'response.event') backend(e.event);
    else if (e.type === 'error') log('AI 오류', e.error?.code ?? '', e.error?.message ?? '');
  });
  // 뒤쪽 모델의 함수 호출: 모아서 실행하고 결과를 돌려준 뒤 response.create로 이어 간다.
  const calls = [];
  function backend(ev) {
    if (ev?.type === 'response.output_item.done' && ev.item?.type === 'function_call') calls.push(ev.item);
    else if (ev?.type === 'response.completed') {
      if (ev.response?.usage) onUsage?.(ev.response.usage);
      if (!calls.length) return;
      const batch = calls.splice(0);
      (async () => {
        let speak = false; // 끊기만 했으면 말을 이어 만들지 않는다(끝인사 뒤 군말 방지).
        for (const c of batch) {
          let args = {};
          try { args = JSON.parse(c.arguments || '{}'); } catch {}
          log('도구 호출', c.name, args.key ?? '');
          const result = control ? await control.tool(c.name, args) : { ok: false };
          send({ type: 'response.item.create', item: { type: 'function_call_output', call_id: c.call_id, output: JSON.stringify(result) } });
          if (c.name !== 'hang_up' || !result.ok) speak = true;
        }
        if (speak) send({ type: 'response.create' });
      })();
    } else if (ev?.type === 'response.failed' || ev?.type === 'error') log('뒤쪽 모델 오류', ev.response?.error?.message ?? ev.message ?? '');

  }
  ws.addEventListener('error', (e) => log('AI 연결 오류', e.message ?? ''));
  ws.addEventListener('close', () => { log('AI 세션 닫힘', usage ? `사용량 ${JSON.stringify(usage)}` : '사용량 미수신'); onClosed(); });
  const closed = new Promise((r) => ws.addEventListener('close', r));
  return {
    audio: (buf) => started && send({ type: 'session.input_audio.append', audio: buf.toString('base64') }),
    greet: () => send({ type: 'session.instructions.append', content: first ? `지금 이 말만 하세요: ${first}` : '지금 바로 용건 첫 문장을 말하세요.', delegation_id: null }),
    // 끼어들기 때문에 못 낸 답이 있으면 다시 말하게 한다.
    nudge: () => send({ type: 'session.instructions.append', content: '방금 한 말은 상대에게 들리지 않았습니다. 상대의 마지막 말에 한 문장으로 답하세요.', delegation_id: null }),
    get ready() { return started; },
    close: () => {
      if (ws.readyState !== 1) { ws.close(); return closed; }
      send({ type: 'session.close' });
      setTimeout(() => ws.close(), 8000).unref();
      return closed;
    },
  };
}

