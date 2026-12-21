// ElevenLabs 에이전트 연결(받아쓰기 → LLM → 음성을 이어 붙인 방식). 끊기·버튼은 client tool.
// 에이전트는 src/eleven-setup.mjs가 만들고 id를 ~/.local/state/spare-phone-agent/eleven.json에 둔다.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const STATE = process.env.ELEVEN_STATE || join(homedir(), '.local/state/spare-phone-agent/eleven.json');

export function openSession({ control, record, log = () => {}, onStarted = () => {}, onAudio, onInterrupt = () => {}, onClosed = () => {} }) {
  const { agentId } = JSON.parse(readFileSync(STATE, 'utf8'));
  const ws = new WebSocket(`wss://api.elevenlabs.io/v1/convai/conversation?agent_id=${agentId}`, {
    headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY },
  });
  const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  let open = false, begun = false, live = false, startedAt = 0, conversationId = '', skipUntil = 0;
  ws.addEventListener('open', () => { open = true; log('AI 연결'); onStarted(); });
  ws.addEventListener('message', (m) => {
    const e = JSON.parse(m.data);
    if (e.type === 'conversation_initiation_metadata') {
      live = true;
      const meta = e.conversation_initiation_metadata_event;
      conversationId = meta.conversation_id;
      log('AI 대화 시작', meta.user_input_audio_format, meta.agent_output_audio_format);
    } else if (e.type === 'audio') {
      // 끼어들기 전 말의 늦은 조각은 버린다.
      if (e.audio_event.event_id > skipUntil) onAudio(Buffer.from(e.audio_event.audio_base_64, 'base64'));
    } else if (e.type === 'interruption') { skipUntil = e.interruption_event?.event_id ?? skipUntil; onInterrupt(); log('끼어들기 감지'); }
    else if (e.type === 'user_transcript') { const t = e.user_transcription_event.user_transcript; record?.add('상대', t); control?.heard(`${t} `); }
    else if (e.type === 'agent_response') { const t = e.agent_response_event.agent_response; record?.add('AI', t); control?.said(t); }
    else if (e.type === 'agent_response_correction') record?.correct(e.agent_response_correction_event.corrected_agent_response);
    else if (e.type === 'ping') send({ type: 'pong', event_id: e.ping_event.event_id });
    else if (e.type === 'client_tool_call') {
      const { tool_name: name, tool_call_id: id, parameters } = e.client_tool_call;
      log('도구 호출', name, parameters?.key ?? '');
      Promise.resolve(control?.tool(name, parameters) ?? { ok: false }).then((r) => send({ type: 'client_tool_result', tool_call_id: id, result: JSON.stringify(r), is_error: !r.ok }));
    }
  });
  ws.addEventListener('error', (e) => log('AI 연결 오류', e.message ?? ''));
  const closed = new Promise((r) => ws.addEventListener('close', (e) => {
    log('AI 연결 닫힘', e.code, e.reason ?? '', startedAt ? `대화 ${Math.round((Date.now() - startedAt) / 1000)}초 ${conversationId}` : '');
    r(); onClosed();
  }));
  return {
    audio: (buf) => live && send({ user_audio_chunk: buf.toString('base64') }),
    // 첫마디(first_message)는 연결하면 바로 나온다. 말을 시작할 때에 맞춰 연결해야 한다.
    greet: () => { if (!begun) { begun = true; startedAt = Date.now(); send({ type: 'conversation_initiation_client_data' }); } },
    get ready() { return open; },
    // 닫은 뒤 ElevenLabs에 남는 대화(전사)를 지운다. 기록은 로컬에만 둔다.
    close: async () => {
      if (ws.readyState < 2) ws.close(1000);
      await closed;
      if (!conversationId) return;
      // 처리가 끝나기 전에 지우면 204가 와도 다시 남는다. done이 된 뒤에 지운다(최대 20초).
      const url = `https://api.elevenlabs.io/v1/convai/conversations/${conversationId}`;
      const opt = { headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY } };
      let g = {};
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        g = await fetch(url, { ...opt, signal: AbortSignal.timeout(5000) }).then((x) => x.json()).catch(() => ({}));
        if (g.status === 'done' || g.status === 'failed') break;
      }
      // 크레딧 사용량은 지우기 전에만 볼 수 있다.
      if (g.metadata) log('통화 비용', g.metadata.cost, '크레딧 /', g.metadata.call_duration_secs, '초');
      // ELEVEN_KEEP=1: 지연 원인을 볼 때만 남긴다. 본 뒤 반드시 손으로 지운다.
      if (process.env.ELEVEN_KEEP) return log('서버 대화 남김', conversationId);
      const r = await fetch(url, { ...opt, method: 'DELETE', signal: AbortSignal.timeout(5000) }).catch(() => null);
      log('서버 대화 삭제', r?.status ?? '실패');
    },
  };
}
