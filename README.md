# spare-phone-agent

**안 쓰는 안드로이드폰으로 AI가 대신 전화를 걸게 만듭니다. 루트는 필요 없었습니다(제가 확인한 갤럭시 S21 기준).**

실제로 된 일: 갤럭시 S21이 지인에게 전화를 걸어 내일 저녁 메뉴를 묻고 답을 받아 왔습니다(2026-12-21, 음성 엔진은 ElevenLabs). 만든 과정과 막힌 곳은 [블로그 글](https://seongil.me/posts/android-phone-ai-call/)에 적었습니다.

```
내 맥                          USB         안드로이드폰 (루트 없음)          통신망
node src/call.mjs  ──adb──▶  CallBridge  ──▶  통화 송신음  ──▶  상대방
       ▲                      (app_process)  ◀──  통화 수신음  ◀──
       │ WebSocket
       ▼
  음성 AI (OpenAI gpt-live, 또는 ElevenLabs)
```

맥의 스피커와 마이크는 쓰지 않습니다. 폰에 앱도 설치하지 않습니다. 통화 소리는 저장하지 않습니다.

## 준비물

- Android 13 이상 폰과 통화가 되는 유심
- 맥 (모의 대화의 `say` 때문에 macOS 기준입니다. 다른 OS는 확인하지 않았습니다)
- Node.js 22 이상(제가 확인한 것은 26), `adb`, JDK 17 이상, `ffmpeg`
- OpenAI API 키 (ElevenLabs를 쓸 때는 ElevenLabs 키)

## 확인된 기기

| 기기 | 통신망 | 결과 |
| --- | --- | --- |
| 갤럭시 S21 (SM-G991N), Android 15 | SKT | **됩니다.** 발신, 수신음 캡처, AI 음성 송신 |
| iPlay 태블릿, Android 13 | KT | 권한 확인은 통과했지만 통신사가 발신을 차단했습니다(`OPERATOR_DETERMINED_BARRING`). 음성 왕복은 확인하지 못했습니다 |

그 밖의 기기는 확인하지 않았습니다.

## 비용

- `gpt-live-1.2`: 분당 $0.05([요금표](https://developers.openai.com/api/docs/pricing)). 벨 15초를 포함해 1분 통화 약 $0.063, 3분 약 $0.163입니다. 끊기 판단과 요약용 텍스트 모델 비용이 조금 더 붙습니다.
- 통신 요금: 제 경우 월 400원 알뜰폰 요금제(통화 100분)였습니다. 지금 같은 요금제는 월 1,430원입니다(2026-12-22 확인). 유심값이 따로 듭니다.

## 설치

```bash
git clone https://github.com/Atipico1/spare-phone-agent
cd spare-phone-agent
npm test                      # 전화 없이 도는 테스트
```

폰에서 개발자 옵션의 **USB 디버깅**을 켜고 연결한 뒤:

```bash
adb devices
export PHONE_SERIAL=…          # 여러 대가 연결돼 있을 때만
scripts/build-bridge.sh        # interceptable=true 가 나와야 합니다
export OPENAI_API_KEY=…
```

`build-bridge.sh`는 Maven 저장소에서 컴파일용 `android-all.jar`와 `r8.jar`를 `build/`에 받습니다. `npm install`은 필요 없습니다. 환경변수 목록은 `.env.example`에 있습니다(코드가 `.env`를 읽지는 않으니 직접 export하세요).

## 전화 없이 모의 대화

```bash
scripts/make-clips.sh                  # 가짜 상대 목소리 (macOS say)
node src/call.mjs sim build/clips      # OpenAI 요금이 조금 나갑니다(30초 안팎)
```

## 실제 전화 걸기

처음에는 **본인 번호**로 거세요.

```bash
node src/call.mjs call 010XXXXXXXX \
  --errand "민수 씨" --question "내일 저녁 메뉴를 물어봅니다." --wait-hello
```

| 옵션 | 뜻 |
| --- | --- |
| `--task "…"` | 심부름 대신 통화 상황과 용건을 직접 적습니다 |
| `--engine openai\|eleven` | 기본 `openai` |
| `--voice 이름` | gpt-live 목소리(기본 `noeul`) |
| `--max 초` | 통화 길이(최대 180) |
| `--ring 초` | 벨을 기다리는 시간(기본 45) |
| `--record` | 통화 글 기록과 3줄 요약을 `~/.local/state/spare-phone-agent/calls/`에 남깁니다 |
| `--dtmf key\|tone\|both` | 버튼 누르는 방식 |

ElevenLabs를 쓰려면 먼저 에이전트를 만듭니다.

```bash
export ELEVENLABS_API_KEY=…
node src/eleven-setup.mjs --voice <voice_id> --errand "민수 씨" --question "…"
node src/call.mjs call 010XXXXXXXX --engine eleven
```

ElevenLabs는 음성→음성 직결이 아니라 받아쓰기, 글 생성, 음성 합성을 이어 붙인 방식입니다.

## 안전장치

- 번호는 **한 번에 하나**만 받습니다. 010 번호만 걸리고 대량 발신 기능은 없습니다.
- 한국 시간 09시부터 21시 사이에만 겁니다.
- 통화는 길어야 3분입니다. 맥이 멈춰도 폰이 스스로 끊습니다.
- 첫 문장에서 AI 전화라고 말하고 "AI예요?"라고 물으면 AI라고 답하도록 지시합니다(모델 지시문이라 보장은 아닙니다).
- 개인정보, 카드번호, 비밀번호 입력과 결제, 해지 확정 버튼은 코드가 막습니다(낱말 규칙이라 빠짐이 있을 수 있습니다).
- 음성사서함이나 안내 방송이 들리면 끊습니다.

## 안 되는 것과 알려진 문제

- **이 저장소의 정리된 코드로는 아직 실제 전화를 걸어 보지 않았습니다.** 테스트, 다리 빌드와 권한 확인(S21), 모의 대화까지 확인했습니다. 원본 코드로는 실제 통화를 했습니다.
- 지금 기본 설정(`gpt-live` + `noeul`)으로 사람과 통화한 적은 아직 없습니다. 사람과의 통화는 ElevenLabs와 그 이전 `gpt-live` 시험 통화였습니다.
- **ARS 버튼 누르기는 모의 시험만 통과했습니다.** 실제 통화에서는 시험 중이며 성공을 확인하지 못했습니다.
- 인사 뒤 상대 말을 기다려 끊는 동작은 테스트와 모의 대화로만 확인했습니다.
- 전화 받기(수신)는 지원하지 않습니다.
- 세션을 닫을 때 `AI 연결 오류` 한 줄이 찍힐 수 있습니다. 모의 대화에서는 결과에 영향이 없었습니다.
- 한국어 지시문만 있습니다.

## 법과 약관

법률 자문이 아닙니다. 직접 확인하세요.

- 영리 목적 광고 전화에는 명시적 사전 동의가, 21시부터 08시까지는 별도 동의가 필요합니다([정보통신망법 제50조](https://www.law.go.kr/법령/정보통신망이용촉진및정보보호등에관한법률/제50조)).
- 통신사는 무제한 요금제의 상업적, 대량 이용을 제한할 수 있습니다([SK텔레콤 안내](https://m.tworld.co.kr/customer/faq/view?faq_Id=1000059295)).
- 남에게 서비스로 제공한다면 AI 고지 의무([인공지능기본법 제31조](https://www.law.go.kr/법령/인공지능발전과신뢰기반조성등에관한기본법/제31조))를 확인하세요.
- 상대의 말을 기록하면 개인정보입니다. 소리와 글은 OpenAI나 ElevenLabs로 전송됩니다.

## 비슷한 프로젝트

- [android-call-agent](https://github.com/Chris-Chai-Minjae/android-call-agent): 루팅한 삼성폰, 한국어 통화와 문자
- [claude-tele-connect](https://github.com/CyberTron957/claude-tele-connect): 에이전트가 내 폰으로 전화
- [openline](https://github.com/Manohar-k-Reddy/openline): 폰 앱 + 음성 API 서버
- [Give your AI agent a real phone](https://deoxy.net/blog/give-your-ai-agent-a-real-phone/)

## 라이선스

MIT. 실행에 필요한 외부 npm 패키지와 동봉 음원은 없습니다. 빌드 때 받는 `android-all`(AOSP, Apache 2.0)과 `r8`(BSD)은 저장소에 포함하지 않습니다.

---

## English summary

Make an AI place phone calls with a spare Android phone and its own SIM, without root (verified only on a Galaxy S21, Android 15, SKT network in Korea). A small Java helper run via `adb` / `app_process` reads the call downlink and injects AI speech into the uplink; a Node script connects that audio to OpenAI `gpt-live` (or an ElevenLabs agent). One number per run, limited calling hours, 3-minute cap, and keypad guards for personal data and payments. Prompts are Korean only. The cleaned-up code in this repository has passed unit tests, the on-device permission probe and a phone-less simulated conversation, but has not yet placed a real call; keypad navigation of phone menus is verified in simulation only. MIT licensed.
