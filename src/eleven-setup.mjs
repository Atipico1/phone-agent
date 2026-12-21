#!/usr/bin/env node
// ElevenLabs 에이전트와 도구를 만들거나 고친다(ELEVENLABS_API_KEY 필요).
// node src/eleven-setup.mjs --voice <voice_id> [--task "용건"] [--errand "누구" --question "용건"] [--llm gemini-3.5-flash-lite]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
// --prompt-file <파일>과 --first "첫마디"를 주면 기본 지시 대신 쓴다(심부름 통화).
import { dirname } from 'node:path';
import { STATE } from './lib/engine-eleven.mjs';
import { agentPrompt, firstLine, errandPrompt, errandFirst } from './lib/prompt.mjs';

const option = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const state = (() => { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return {}; } })();
const save = () => { mkdirSync(dirname(STATE), { recursive: true, mode: 0o700 }); writeFileSync(STATE, JSON.stringify(state), { mode: 0o600 }); };
const api = async (method, path, body) => {
  const r = await fetch(`https://api.elevenlabs.io${path}`, { method, headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${t.slice(0, 600)}`);
  return t ? JSON.parse(t) : {};
};
const TOOLS = [
  { name: 'hang_up', description: '지금 전화를 끊는다. 작별 인사를 말한 뒤 부른다.' },
  { name: 'press_key', description: '통화 중 전화 버튼 하나를 누른다', parameters: { type: 'object', required: ['key'], properties: { key: { type: 'string', description: '누를 버튼 하나', enum: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '#'] } } } },
];
state.toolIds ??= [];
if (!state.toolIds.length) {
  for (const t of TOOLS) {
    const made = await api('POST', '/v1/convai/tools', { tool_config: { type: 'client', expects_response: true, response_timeout_secs: 30, ...t } });
    state.toolIds.push(made.id);
    save();
  }
}
// --errand "민수 씨" --question "…": 심부름 통화. --realtime: ElevenLabs Realtime 모델(LLM·TTS·ASR 설정은 ElevenLabs가 정한다).
const errand = option('errand') && { who: option('errand'), question: option('question') };
// 기본은 Realtime. 예전 이어 붙인 방식으로 되돌릴 때는 ELEVEN_STATE를 따로 주고 --realtime off.
const realtime = option('realtime', 'eleven_realtime_v1_max');
const voice = option('voice', state.voice);
const config = {
  name: 'spare-phone-agent',
  conversation_config: {
    agent: { language: 'ko', first_message: option('first', errand ? errandFirst(errand.who) : firstLine()), prompt: { prompt: errand ? errandPrompt(errand) : option('prompt-file') ? readFileSync(option('prompt-file'), 'utf8') : agentPrompt({ task: option('task') }), llm: option('llm', 'gemini-3.5-flash-lite'), temperature: 0.3, tool_ids: state.toolIds } },
    tts: { model_id: option('tts', 'eleven_v4_turbo'), voice_id: voice, agent_output_audio_format: 'pcm_24000', stability: Number(option('stability', 0.35)), similarity_boost: 0.7 },
    asr: { user_input_audio_format: 'pcm_24000' },
    turn: { turn_eagerness: 'eager' },
    conversation: { max_duration_seconds: 150, client_events: ['audio', 'interruption', 'user_transcript', 'agent_response', 'agent_response_correction', 'client_tool_call', 'ping'] },
  },
  // 대화 음성은 남기지 않고 전사는 바로 지우게 한다.
  platform_settings: { privacy: { record_voice: false, retention_days: 0, delete_audio: true, delete_transcript_and_pii: true } },
};
if (realtime !== 'off') config.conversation_config.realtime_model = realtime;
if (state.agentId) await api('PATCH', `/v1/convai/agents/${state.agentId}`, config);
else state.agentId = (await api('POST', '/v1/convai/agents/create', config)).agent_id;
state.voice = voice;
save();
const got = await api('GET', `/v1/convai/agents/${state.agentId}`);
const c = got.conversation_config, p = got.platform_settings.privacy;
console.log(JSON.stringify({ agentId: state.agentId, realtime: c.realtime_model ?? null, tts: c.tts.model_id, voice: c.tts.voice_id, stability: c.tts.stability, llm: c.agent.prompt.llm, asr: c.asr.provider, turn: [c.turn.turn_model, c.turn.turn_eagerness], tools: c.agent.prompt.tool_ids?.length, privacy: { record_voice: p.record_voice, retention_days: p.retention_days, delete_audio: p.delete_audio, delete_transcript_and_pii: p.delete_transcript_and_pii } }));
