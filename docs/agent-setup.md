# 코딩 에이전트용 설치 안내

이 문서는 코딩 에이전트(Claude Code, Codex, Gemini CLI 등)가 읽고 그대로 실행하는 문서입니다. 사용자의 컴퓨터에 USB로 연결한 안드로이드 폰에 [spare-phone-agent](https://github.com/Atipico1/spare-phone-agent)(폰의 유심으로 AI가 전화를 거는 도구)를 세팅하고, 첫 통화 준비까지 갑니다.

웹 페이지를 요약해 주는 도구로 이 문서를 읽었다면 원문이 빠졌을 수 있습니다. `curl -fsSL <이 문서의 주소>`로 다시 읽거나, 4단계에서 클론한 뒤 `docs/agent-setup.md`를 읽으세요.

## 반드시 지킬 규칙

1. **실제 전화(`node src/call.mjs call …`)는 걸 번호와 용건을 사용자에게 보여 주고 확인을 받은 뒤에만** 실행합니다. 전화 한 통마다 다시 확인받습니다. 설치를 부탁받은 것은 전화를 걸어도 된다는 뜻이 아닙니다.
2. **API 키 값을 출력하지 않습니다.** 채팅에 붙여 달라고 하지 않고, 키 파일이나 환경 변수의 내용을 화면에 찍지 않습니다(`cat`, `echo $OPENAI_API_KEY`, `env` 금지). 키는 5번의 환경 변수나 키 파일에서만 찾습니다. 없으면 다른 파일이나 비밀 저장소를 뒤지지 말고 사용자에게 부탁합니다.
3. **안전장치 코드는 바꾸지 않습니다.** 번호 제한, 시간대 제한, 통화 시간 제한, 버튼 차단, 자동 끊기(`src/call.mjs`, `src/lib/`)를 풀거나 우회하지 않습니다.
4. 환경이 이 문서와 다르면 원인을 확인해 맞춥니다. **무엇을 설치하고 바꿨는지 사용자에게 알립니다.**
5. 비밀번호가 필요한 명령(`sudo` 등), 폰 화면에서 눌러야 하는 것, 결제는 사용자에게 부탁합니다. 폰 잠금을 풀려고 하지 않습니다.
6. 전화번호와 폰 시리얼을 파일이나 커밋에 적지 않습니다.

## 0. 먼저 사용자에게 확인할 것

- **폰:** Android 13 이상. 루팅과 앱 설치는 필요 없습니다. 안드로이드라고 다 되는 것은 아니며 4단계에서 확인합니다.
- **유심:** 음성 통화가 되는 유심. 폰에 꽂혀 있어야 합니다.
- **USB 케이블:** 충전 전용이 아닌 데이터 전송용.
- **OpenAI API 키와 API 결제:** ChatGPT 구독과 별개입니다. <https://platform.openai.com> 에서 키를 만들고 API 크레딧을 결제해야 합니다. 모의 대화와 실제 통화에 요금이 나갑니다(음성 모델 분당 $0.05 안팎, [요금표](https://developers.openai.com/api/docs/pricing)). 통신 요금은 유심 요금제를 따릅니다.
- **한국 번호:** 지금은 `010`으로 시작하는 11자리 번호에만 걸리고, 대화 지시문은 한국어이며, 한국 시간 09:00~21:00에만 걸립니다.

## 1. 운영체제 확인과 도구 설치

```bash
uname -s     # Darwin = macOS, Linux = Linux, MINGW/MSYS = Windows의 Git Bash
node -v      # 22 이상
adb version
javac -version   # 17 이상
git --version; curl --version
```

있는 것은 다시 설치하지 않고 없거나 버전이 낮은 것만 설치합니다.

### macOS

```bash
brew install node android-platform-tools openjdk@17 ffmpeg
export PATH="$(brew --prefix openjdk@17)/bin:$PATH"   # javac를 못 찾을 때. 새 셸마다 다시 지정
```

Homebrew가 없으면 사용자에게 <https://brew.sh> 설치를 부탁합니다. `ffmpeg`는 `say`로 모의 음성을 만들 때만 씁니다.

### Linux (Debian, Ubuntu)

`sudo`가 비밀번호를 물으면 사용자에게 직접 실행해 달라고 합니다.

```bash
sudo apt-get update
sudo apt-get install -y adb openjdk-17-jdk-headless git curl ca-certificates
# Node.js 22 (배포판 기본 nodejs는 버전이 낮은 경우가 많습니다)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
```

`openjdk-17`이 없는 배포판이면 `default-jdk-headless`(17 이상인지 확인)를 씁니다. 다른 배포판은 같은 도구를 그 배포판의 패키지 관리자로 설치합니다.

폰이 `no permissions`로 보이면 사용자에게 아래를 부탁한 뒤 케이블을 다시 꽂게 합니다(그룹 변경은 다시 로그인해야 적용됩니다).

```bash
sudo apt-get install -y android-sdk-platform-tools-common   # udev 규칙
sudo usermod -aG plugdev "$USER"
```

### Windows (미확인)

이 저장소는 Windows에서 시험하지 않았습니다. 사용자에게 그 사실을 먼저 알립니다. PowerShell에서 설치한 뒤, 이후 명령은 **Git Bash**에서 실행합니다(`scripts/*.sh`가 셸 스크립트입니다). WSL은 USB 연결에 추가 설정이 필요해 권하지 않습니다.

```powershell
winget install Git.Git OpenJS.NodeJS.LTS Google.PlatformTools EclipseAdoptium.Temurin.17.JDK
```

새 Git Bash를 열고 `export MSYS_NO_PATHCONV=1`을 먼저 실행합니다. 없으면 Git Bash가 폰 안의 경로(`/data/local/tmp/…`)를 Windows 경로로 바꿔 버립니다. `adb devices`에 폰이 안 보이면 제조사 USB 드라이버(삼성 폰은 Samsung Android USB Driver)를 설치합니다.

## 2. 폰에서 USB 디버깅 켜기 (사용자가 합니다)

사용자에게 이렇게 안내합니다. 메뉴 이름은 폰마다 조금 다릅니다.

1. 설정 → 휴대전화 정보 → 소프트웨어 정보 → **빌드번호를 7번** 누릅니다.
2. 설정 → 개발자 옵션 → **USB 디버깅**을 켭니다.
3. USB 케이블로 컴퓨터에 연결합니다.
4. 폰에 뜨는 **"USB 디버깅을 허용하시겠습니까?"** 창에서 "이 컴퓨터에서 항상 허용"을 체크하고 **허용**을 누릅니다. 창은 폰 잠금을 풀어야 보입니다.

그다음 확인합니다.

```bash
adb devices                                        # 상태가 device 여야 합니다
adb shell getprop ro.build.version.release         # 13 이상
```

기기가 여러 대면 목록을 보여 주고 어느 것인지 묻습니다. 고른 기기는 `export PHONE_SERIAL=<시리얼>`로 지정합니다(`adb` 명령에도 `-s "$PHONE_SERIAL"`).

## 3. 손으로 걸어 통화되는지 확인 (사용자가 합니다)

사용자에게 **폰의 전화 앱으로 직접 한 통 걸어** 상대와 말소리가 오가는지 확인해 달라고 합니다. 자기 다른 전화번호면 됩니다. 손으로 걸어서 안 되면 유심, 개통, 요금제, 통신사 발신 제한 문제이며 이 도구로는 해결되지 않습니다. 해결될 때까지 실제 통화 단계로 가지 않습니다(설치와 모의 대화는 계속해도 됩니다).

## 4. 클론, 테스트, 브릿지 빌드

```bash
git clone https://github.com/Atipico1/spare-phone-agent
cd spare-phone-agent
npm test                   # 전화를 걸지 않습니다. 전부 통과해야 합니다. npm install은 필요 없습니다.
scripts/build-bridge.sh    # 전화를 걸지 않습니다.
```

`build-bridge.sh`는 컴파일용 파일 두 개를 `build/`에 내려받아(처음 한 번, 약 190MB) 폰의 `/data/local/tmp`에 작은 프로그램을 올립니다. 출력에 **`BRIDGE interceptable=true`** 가 있어야 합니다. `false`나 오류면 8번 표를 봅니다.

## 5. OpenAI 키 준비

먼저 값을 찍지 않고 있는지만 봅니다.

```bash
[ -n "${OPENAI_API_KEY:-}" ] && echo "키 있음" || echo "키 없음"
[ -f ~/.config/spare-phone-agent/env ] && echo "키 파일 있음"
```

없으면 사용자에게 **자기 터미널에서** 아래를 직접 실행해 달라고 합니다. 입력한 키는 화면에 보이지 않고 본인만 읽는 파일에 저장됩니다.

```bash
mkdir -p ~/.config/spare-phone-agent && printf '키 붙여 넣고 Enter: ' && read -r -s K && (umask 077; printf 'OPENAI_API_KEY=%s\n' "$K" > ~/.config/spare-phone-agent/env) && unset K && echo 저장함
```

에이전트는 키가 필요한 명령 앞에서만 불러옵니다. 파일 내용은 읽어 보지 않습니다.

```bash
set -a; . ~/.config/spare-phone-agent/env; set +a
```

## 6. 모의 대화 (전화 없음, 소액 과금)

전화를 걸지 않으므로 키가 준비됐으면 요금이 조금 나간다고 알리고 바로 실행합니다. 따로 승인을 기다리지 않습니다.

```bash
scripts/make-clips.sh                 # 가짜 상대 음성 두 개
node src/call.mjs sim build/clips     # 30초 안팎
```

`make-clips.sh`는 macOS에서는 `say`를 쓰고, 그 밖의 환경에서는 OpenAI 음성 합성으로 만듭니다(키 필요). 성공하면 마지막 부근에 `결과 {"pressed":[],"played":["q1","bye"]}`처럼 **`played`에 `q1`과 `bye`가 있습니다.** 실패해도 종료 코드가 0일 수 있으니 `played`를 보고 판단합니다. `played`가 `[]`이면 8번 표를 봅니다.

## 7. 본인 번호로 첫 통화

3~6단계가 끝난 뒤에만 합니다.

1. 사용자에게 **본인 번호**를 묻습니다(폰에 꽂은 유심의 번호가 아닌, 사용자가 받을 수 있는 번호).
2. 실행할 명령 전체와 번호, 용건을 보여 주고 "지금 걸까요?"라고 확인받습니다. 요금이 나가고 AI가 실제로 말한다는 것도 알립니다.
3. 확인받으면 실행합니다.

```bash
node src/call.mjs call 010XXXXXXXX --task "설치가 잘됐는지 보는 시험 전화입니다. 잘 들리는지 묻고, 대답을 들으면 인사하고 끊습니다." --wait-hello
```

4. 끝나면 사용자에게 잘 들렸는지 묻고, 출력의 `종료:` 줄을 알려 줍니다.

통화 내용을 글로 남기려면 `--record`를 붙입니다(`~/.local/state/spare-phone-agent/calls/`). 개인정보가 담길 수 있으니 사용자가 원할 때만 씁니다.

## 8. 증상별 해결

| 증상 | 확인하고 할 일 |
| --- | --- |
| `adb devices` 목록이 비어 있음 | 데이터 전송용 케이블인지, USB 디버깅이 켜졌는지 확인. 다른 포트와 케이블, `adb kill-server` 뒤 다시 |
| `unauthorized` | 폰 잠금을 풀고 USB 디버깅 허용 창에서 허용. 창이 없으면 케이블을 다시 꽂기 |
| `offline` | 케이블을 다시 꽂고 `adb kill-server` |
| `no permissions` (Linux) | 1번의 Linux udev 규칙 |
| `more than one device` | `export PHONE_SERIAL=<시리얼>` |
| `javac` 없음, 버전 낮음 | JDK 17 이상 설치, `PATH` 확인 |
| `interceptable=false` | 그 폰 또는 안드로이드 빌드가 통화 음성 접근을 허용하지 않음. 루팅이나 코드 수정으로 우회하지 않고, 다른 폰이 필요하다고 알림 |
| `BRIDGE error …` | 안드로이드 버전이 13 이상인지 확인. 오류 줄을 사용자에게 그대로 알림 |
| `연결 안 됨(거절 또는 발신 실패)`, 벨이 안 울림 | 3번처럼 손으로 걸어 보기. `adb shell dumpsys telecom \| grep -i -E 'barring\|DisconnectCause' \| tail -5`에 `OPERATOR_DETERMINED_BARRING`이 있으면 통신사가 발신을 막은 것이므로 통신사에 문의 |
| `한국 시간 9~21시에만 겁니다` | 안전장치. 시간 안에 다시 |
| `번호는 010으로 시작하는 11자리 하나만` | 하이픈 없이 010 번호 하나 |
| `AI 연결 오류` 뒤 `"played":[]` | 키가 틀렸거나 API 크레딧이 없거나 네트워크 문제. 아래 명령이 `200`이 아니면 키 문제(`401`). `200`인데도 실패하면 <https://platform.openai.com> 의 결제 잔액과 사용 한도 확인 |
| `make-clips.sh`에서 `curl: (22) … 401` 또는 `429` | 키 또는 API 결제 문제(위와 같음) |

키가 유효한지 요금 없이 확인(값은 출력되지 않습니다):

```bash
printf 'Authorization: Bearer %s\n' "$OPENAI_API_KEY" | curl -s -o /dev/null -w '%{http_code}\n' -H @- https://api.openai.com/v1/models
```

## 9. 용도 바꾸기

모두 `node src/call.mjs call <번호>` 뒤에 붙입니다. 1번 규칙(번호와 용건 확인)은 그대로입니다.

| 옵션 | 쓰임 |
| --- | --- |
| `--task "상황과 용건"` | 통화 상황과 할 말을 자유롭게 적습니다 |
| `--errand "민수 씨" --question "내일 몇 시에 오는지 묻습니다."` | 누구 부탁인지 밝히고 질문 하나를 묻는 심부름 전화 |
| `--ars "서울의 내일 날씨"` | 자동 안내를 듣고 버튼을 눌러 알아 옵니다. 번호는 기상청 `131`, `02131`만 가능 |
| `--wait-hello` | 상대 첫마디를 듣고 말을 시작합니다(사람에게 걸 때 권장) |
| `--record` | 통화 글과 3줄 요약 저장 |

광고 전화에는 쓰지 않습니다. 법과 제한 사항은 저장소의 `README.md`를 봅니다.

## 10. 다음에도 쓰게 저장하기 (사용자가 원할 때만)

사용자에게 "다음에 한마디로 전화를 걸 수 있게 저장해 둘까요?"라고 묻고, 원하면 지금 쓰는 도구에 맞게 만듭니다.

- **Claude Code:** `~/.claude/skills/spare-phone/SKILL.md`
- **Codex:** `~/.codex/skills/spare-phone/SKILL.md`
- **그 밖:** 그 도구가 읽는 전역 규칙 파일(`AGENTS.md`, `GEMINI.md` 등)에 같은 내용을 덧붙입니다. 있는 파일은 덮어쓰지 않습니다.

```markdown
---
name: spare-phone
description: 안드로이드폰 유심으로 AI 전화를 거는 spare-phone-agent 사용법. "전화 걸어 줘", "전화로 물어봐" 요청에 쓴다.
---

- 저장소: <클론한 폴더의 절대경로>. 사용법은 그 안의 docs/agent-setup.md.
- 걸기 전에 번호와 용건을 사용자에게 보여 주고 확인을 받는다.
- API 키는 ~/.config/spare-phone-agent/env 에서 `set -a; . <파일>; set +a`로만 불러온다. 출력하지 않는다.
- 안전장치 코드는 바꾸지 않는다.
```

## 마지막에 사용자에게 알릴 것

사람이 해야 해서 멈출 때도 같은 형식으로 알립니다.

- 끝난 단계와 설치하거나 바꾼 것
- **사용자가 지금 할 일.** 아직 안 끝난 것을 빠뜨리지 않습니다: 폰에서 USB 디버깅 허용(2번), 손으로 한 통 걸어 보기(3번), API 결제와 키 저장(5번)
- 남은 단계(모의 대화, 첫 통화)
- 다음에 그대로 실행할 명령 한 줄

확인하지 못한 것은 확인하지 못했다고 씁니다.
