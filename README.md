# phone-agent

안 쓰는 안드로이드 폰에 유심을 꽂고 Mac에 USB(`adb`)로 연결해, 루팅과 앱 설치 없이 AI가 대신 전화를 걸고 대화하며 ARS 버튼까지 누르는 전화 에이전트입니다. 상세 가이드는 [블로그 글](https://seongil.me/posts/android-phone-ai-call/)에 정리되어 있습니다.

## 설치하고 에이전트에게 맡기기

터미널에서 스킬을 설치하고(Node.js 22.20 이상),

```bash
npx skills add Atipico1/phone-agent -g
```

Claude Code, Codex 같은 코딩 에이전트에게 이렇게 말합니다.

```text
전화 에이전트 세팅해 줘
```

에이전트가 저장소를 `~/.local/share/phone-agent`에 받아 세팅합니다. 폰에서 누를 것과 키 입력은 직접 해야 하고, 실제 전화는 확인을 받은 뒤에만 겁니다. 플러그인으로 설치하려면 `npx plugins add Atipico1/phone-agent`를 씁니다.

설치 명령 없이 하려면 아래 한 문장을 에이전트에 붙여 넣어도 됩니다. 설치부터 첫 통화 준비까지 설치부터 첫 통화 준비까지 안내를 따라 진행합니다.

```text
https://raw.githubusercontent.com/Atipico1/phone-agent/main/docs/agent-setup.md 를 읽고 그대로 따라 해서 내 안드로이드폰에 AI 전화 에이전트를 세팅해 줘.
```

직접 설치하려면 아래 [설치](#설치)를 따르세요. 운영체제별 명령과 문제 해결은 [설치 안내 문서](docs/agent-setup.md)에 있습니다.

```text
실시간 음성 모델 (OpenAI gpt-live-1.2 / ElevenLabs)
   ▲
   │  WebSocket (24kHz PCM16)
   ▼
Mac (node src/call.mjs)
   ▲
   │  USB · adb (stdin / stdout)
   ▼
안드로이드 폰 (app_process · CallBridge)
   ▲
   │  AudioManager 통화 오디오 추출·주입
   ▼
통신망 ──► 상대방 / ARS
```

상대 목소리는 폰의 `CallBridge`와 Mac을 거쳐 실시간 음성 모델로 전달되고, AI 음성은 같은 경로를 역으로 통과해 통화 송신 스트림에 들어갑니다. Mac의 스피커와 마이크는 사용하지 않으며, 통화 오디오 파일은 저장하지 않습니다.

## 준비물

- Android 13 이상 안드로이드 폰과 통화 가능한 유심
- macOS 또는 Linux 컴퓨터와 데이터 전송용 USB 케이블 (Windows는 미확인)
- Node.js 22 이상, `adb`, JDK 17 이상, `curl` (macOS의 `say`로 모의 음성을 만들 때는 `ffmpeg`)
- OpenAI API 키와 API 결제 크레딧 (ChatGPT 구독과 별개. ElevenLabs 엔진 사용 시 `ELEVENLABS_API_KEY` 추가)

## 확인된 기기

| 기기 | 통신망 | 결과 |
| --- | --- | --- |
| 갤럭시 S21 (SM-G991N), Android 15 | SKT | **동작** (발신, 수신음 추출, AI 음성 주입) |
| iPlay 태블릿, Android 13 | KT | 권한 확인 통과, 통신사 발신 차단 (`OPERATOR_DETERMINED_BARRING`) |

## 확인한 환경

| 컴퓨터 | 설치·테스트·빌드 | 폰 연결·브릿지 확인 | 모의 대화 | 실제 통화 |
| --- | --- | --- | --- | --- |
| macOS (Apple silicon) | 테스트·빌드 확인 (도구는 이미 설치돼 있었음) | 확인 (갤럭시 S21) | 확인 | 확인 (갤럭시 S21) |
| Linux (Ubuntu 24.04 컨테이너, arm64) | 확인 | 미확인 | 확인 | 미확인 |
| Windows | 미확인 | 미확인 | 미확인 | 미확인 |

## 비용

- **AI 음성 (`gpt-live-1.2`):** [OpenAI 요금표](https://developers.openai.com/api/docs/pricing) 기준 분당 $0.05. 벨 15초를 포함하면 1분 통화 약 $0.063, 3분 통화 약 $0.163입니다. 종료 판단과 3줄 요약용 텍스트 모델 비용이 소액 추가됩니다.
- **통신 요금:** 월 400원 알뜰폰 요금제(통화 100분) 기준이며, 2026-12-22 기준 동일 요금제 신규 가입가는 월 1,430원입니다(유심 비용 별도).

## 설치

외부 npm 런타임 의존성이 없으므로 `npm install`은 필요 없습니다.

```bash
git clone https://github.com/Atipico1/phone-agent
cd phone-agent
npm test                      # 전화 발신 없이 실행하는 단위 테스트
node src/call.mjs doctor      # 도구·폰·API 키 점검과 다음 할 일(전화를 걸지 않음)
```

폰의 개발자 옵션에서 **USB 디버깅**을 켜고 Mac에 연결한 뒤 호환성을 확인합니다.

```bash
adb devices
export PHONE_SERIAL=<시리얼>   # 기기가 여러 대 연결된 경우에만 지정
scripts/build-bridge.sh       # 출력에 BRIDGE interceptable=true 확인
export OPENAI_API_KEY=<키>
```

`scripts/build-bridge.sh`는 Maven 저장소에서 컴파일용 `android-all.jar`와 `r8.jar`를 `build/`에 내려받아 `classes.dex`를 빌드하고 폰의 `/data/local/tmp/phone-agent-bridge.dex`로 올립니다. 필요한 환경변수 목록은 `.env.example`에 있으며, 코드가 `.env`를 자동으로 읽지 않으므로 셸에서 직접 `export` 합니다.

## 전화 없이 모의 대화

```bash
scripts/make-clips.sh                  # 가짜 상대 음성 생성 (macOS는 say, 그 밖은 OpenAI 음성 합성)
node src/call.mjs sim build/clips      # 전화 발신 없이 30초 안팎 모의 대화(OpenAI 소액 과금)
```

## 실제 전화 걸기

처음 실행할 때는 **본인 번호**로 동작을 확인합니다.

```bash
node src/call.mjs call 010XXXXXXXX \
  --errand "민수 씨" \
  --question "내일 저녁 메뉴를 물어봅니다." \
  --wait-hello
```

| 옵션 | 설명 |
| --- | --- |
| `--errand "이름" --question "용건"` | 심부름 대상과 질문할 용건을 지정합니다 |
| `--task "상황과 용건"` | 심부름 대신 통화 상황과 용건을 자유 형식으로 적습니다 |
| `--wait-hello` | 상대의 첫마디가 끝난 뒤에 AI가 말을 시작합니다 |
| `--engine openai\|eleven` | 음성 엔진 선택 (기본 `openai`) |
| `--voice 이름` | `gpt-live-1.2` 목소리 지정 (기본 `noeul`) |
| `--max 초` | 최대 통화 시간 (기본 및 상한 `180`초) |
| `--ring 초` | 벨 대기 시간 (기본 `45`초) |
| `--record` | 통화 텍스트와 3줄 요약을 `~/.local/state/phone-agent/calls/`에 저장합니다 |
| `--dtmf key\|tone\|both\|auto` | 통화 중 키패드 입력 방식을 지정합니다 |
| `--ars "목적"` | ARS 자동 탐색 모드를 켭니다 |

ElevenLabs 엔진을 쓸 때는 먼저 에이전트를 만든 뒤 `--engine eleven`으로 발신합니다.

```bash
export ELEVENLABS_API_KEY=<키>
node src/eleven-setup.mjs \
  --voice <voice_id> \
  --errand "민수 씨" \
  --question "내일 저녁 메뉴를 물어봅니다."
node src/call.mjs call 010XXXXXXXX --engine eleven --wait-hello
```

## 전화 받기 (시험판, 실통화 미확인)

정해 둔 번호 하나에서 온 전화만 AI가 받아 용건을 듣고 끊습니다. 명령을 켜 둔 동안에만 기다리며, 한 통을 받으면 끝납니다. 끄면(Ctrl-C) 아무 전화도 받지 않습니다. 상시 실행 기능은 없습니다.

```bash
export OPENAI_API_KEY=<키>
ANSWER_NUMBER=010XXXXXXXX node src/call.mjs answer --owner "민수" --record
```

| 옵션 | 설명 |
| --- | --- |
| `ANSWER_NUMBER` (환경변수) | 받을 번호 하나. 발신 번호가 정확히 같을 때만 받습니다(`+82 10`은 `010`으로 봅니다) |
| `--owner 이름` | 첫마디가 "네, 민수 님의 AI 비서입니다. 무슨 일로 전화 주셨어요?"가 됩니다. 없으면 이름 없이 말합니다 |
| `--task "지시"` | 말투, 무엇을 물을지, 무엇을 안내할지를 적습니다. 없으면 용건을 듣고 전해 드리겠다고 합니다 |
| `--record` | 통화 텍스트와 요약(누가 / 용건 / 할 일)을 저장합니다. 파일 이름에 번호를 남기지 않습니다 |

```bash
ANSWER_NUMBER=010XXXXXXXX node src/call.mjs answer \
  --task "택배 기사면 문 앞에 두어 달라고 하고, 그 밖에는 이름과 용건을 물어봅니다."
```

- 코드가 지키는 것: 허용 번호가 비었거나, 발신 번호를 못 읽거나, 다른 번호거나, 이미 통화 중이면 받지도 끊지도 않습니다. 통화는 최대 180초이고 Mac이 멈춰도 폰의 타이머가 끊습니다.
- `--task`를 줘도 약속·일정 확정·결제를 하지 않고, 개인정보를 알려 주지 않고, AI냐고 물으면 AI라고 답하도록 지시합니다(모델에 대한 지시이며 코드로 막는 것은 아닙니다).
- 통화가 끝난 뒤 할 일(알림, 문자 등)은 넣지 않았습니다. `--record` 파일을 읽어 원하는 방식으로 이어 붙이면 됩니다.
- 전화 없는 확인: `scripts/make-clips.sh` 뒤 `node src/call.mjs sim build/clips --answer --clips msg,done`(용건 말하기) 또는 `--clips wrong`(바로 끊기).

## ARS 자동 누르기

`--ars "알아올 것"`을 주면 AI가 자동 안내를 듣고 필요한 번호를 DTMF로 눌러 정보를 확인한 뒤 통화를 종료합니다. 허용 번호는 기상청 기상콜센터(`131`, `02131`)이며 `--engine openai`로 동작합니다.

```bash
node src/call.mjs call 02131 \
  --ars "서울의 내일 날씨(하늘 상태, 최저·최고 기온)를 알아옵니다." \
  --record
node src/sim-ars.mjs build/ars   # 전화 발신 없이 가짜 ARS 6종 시나리오 테스트
```

- **자동 전환 (`--dtmf auto`, ARS 기본값):** 먼저 24kHz 송신 오디오에 DTMF 듀얼 톤을 합성해 보내고(`tone`), 같은 안내가 반복되면 안드로이드 키 입력(`key`, `input keyevent`)으로 자동 전환해 다시 누릅니다. `99`, `02#`처럼 1~4자리 연속 입력을 지원합니다.
- **확인 결과:** 기상청 ARS(`02-131`) 실통화에서 AI가 송신음으로 `1`을 두 번 눌러 서울 단기예보에 진입해 내일 날씨(하늘 상태, 최저·최고 기온)를 확인하고 2분 16초 만에 종료했습니다(2026-12-21 23시 발표 서울 중구 동네예보와 일치).

## 안전장치

- **단일 번호 제한:** 1회 실행에 010 11자리 번호 하나 또는 기상청 ARS(`131`, `02131`)만 허용하며 대량 발신 기능이 없습니다.
- **통화 시간대:** 일반 통화는 한국 시간 09:00~21:00 사이에만 발신됩니다(24시간 기상청 ARS 예외).
- **강제 종료:** 통화는 최대 180초로 제한되며, Mac 프로세스가 끊겨도 폰의 가드 타이머가 통화를 종료합니다.
- **ARS·키패드 차단:** 상담원 연결 번호, 개인정보·카드번호·비밀번호 입력, 결제·해지 확정 버튼은 `src/lib/guard.mjs`에서 차단합니다. ARS 모드에서는 사람이 받은 경우에만 사과 음성을 내보내고 종료합니다.
- **AI 고지·음성사서함 감지:** 첫 문장에서 AI 전화임을 밝히고 질문 시 AI라고 답하도록 지시하며, 음성사서함·안내 방송이 감지되면 종료합니다.

## 제한 사항

- **확인 기기:** 갤럭시 S21(SM-G991N, Android 15, SKT) 기준 동작 확인.
- **ARS 범위:** 허용·실통화 확인 대상은 기상청 ARS(`131`, `02131`, 송신음 방식)이며, 키 입력(`key`) 자동 전환은 모의 ARS로 검증.
- **받기는 시험판:** 정한 번호 하나만 받으며, 실제 폰의 실통화로는 아직 확인하지 않았습니다.
- **언어:** 시스템 지시문은 한국어만 포함되어 있습니다.
- **종료 로그:** 세션 종료 시 `AI 연결 오류` 1줄이 출력될 수 있으나 통화 결과에는 영향이 없습니다.

## 법과 약관

법률 자문이 아니므로 사용 전 직접 확인하세요.

- 영리 목적 광고 전화는 명시적 사전 동의가 필요하며, 21:00~08:00 발신에는 별도 동의가 필요합니다([정보통신망법 제50조](https://www.law.go.kr/법령/정보통신망이용촉진및정보보호등에관한법률/제50조)).
- 통신사는 무제한 요금제의 상업적·대량 이용을 제한할 수 있습니다([SK텔레콤 안내](https://m.tworld.co.kr/customer/faq/view?faq_Id=1000059295)).
- 외부 서비스로 제공할 경우 AI 고지 의무([인공지능기본법 제31조](https://www.law.go.kr/법령/인공지능발전과신뢰기반조성등에관한기본법/제31조))를 확인하세요.
- `--record` 기록은 개인정보를 포함할 수 있으며, 실시간 처리를 위해 음성과 텍스트가 OpenAI 또는 ElevenLabs로 전송됩니다.

## 비슷한 프로젝트

- [android-call-agent](https://github.com/Chris-Chai-Minjae/android-call-agent): 루팅한 삼성폰 기반 한국어 통화·문자 에이전트
- [claude-tele-connect](https://github.com/CyberTron957/claude-tele-connect): 코딩 에이전트가 내 폰으로 전화를 걸게 하는 도구
- [openline](https://github.com/Manohar-k-Reddy/openline): 폰 앱 설치 기반 음성 API 서버
- [Give your AI agent a real phone](https://deoxy.net/blog/give-your-ai-agent-a-real-phone/): 저가 요금제와 ADB로 문자·통화를 연결한 구현기

## 라이선스

MIT. 실행에 필요한 외부 npm 패키지와 동봉 음원은 없습니다. 빌드 시 내려받는 `android-all`(AOSP, Apache 2.0)과 `r8`(BSD)은 저장소에 포함하지 않습니다.

---

## English summary

Place outbound AI phone calls and navigate IVR menus using a spare Android phone and SIM over USB (`adb`), with no root and no APK installation. A lightweight Java bridge (`CallBridge`) launched via `app_process` extracts call downlink audio and injects AI uplink audio (24kHz mono PCM16) directly through Android's `AudioManager`, while `src/call.mjs` streams it to OpenAI `gpt-live-1.2` (or ElevenLabs) over WebSocket.

- **Verified setup:** Galaxy S21 (SM-G991N, Android 15, SKT in Korea); macOS host with Node.js 22+, `adb`, JDK 17+, and `ffmpeg`.
- **Safety guards:** Single number per run (`010` or KMA weather IVR `131`/`02131`), KST 09:00–21:00 calling window (excluding KMA IVR), 180s hard cap with on-device fallback hangup timer, voicemail detection, and keypad blocks for sensitive/commitment prompts.
- **Limitations:** Inbound answering is experimental (one allow-listed number, not yet verified on a live call), Korean prompts only, live IVR navigation verified on KMA `02-131` (DTMF tone) with `tone`→`key` fallback verified via simulated IVR (`src/sim-ars.mjs`). MIT licensed.
