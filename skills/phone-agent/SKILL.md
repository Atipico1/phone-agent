---
name: phone-agent
description: 안 쓰는 안드로이드 폰의 유심으로 AI가 전화를 걸고 받고 ARS 버튼을 누르는 phone-agent의 세팅과 사용법. "전화 에이전트 세팅해 줘", "전화 걸어 줘", "전화로 물어봐", "전화 받아 줘", "ARS로 알아봐 줘" 요청에 쓴다.
---

# phone-agent

이 스킬에는 코드가 없습니다. 코드와 안내 문서는 저장소 <https://github.com/Atipico1/phone-agent> 에 있습니다.

## 1. 저장소 찾기

저장소는 `~/.local/share/phone-agent`에 둡니다(`PHONE_AGENT_DIR` 환경 변수가 있으면 그 폴더). 있으면 그대로 쓰고, 없을 때만 클론합니다. 이후 명령은 모두 이 폴더에서 실행합니다.

```bash
DIR="${PHONE_AGENT_DIR:-$HOME/.local/share/phone-agent}"
[ -d "$DIR/.git" ] || git clone https://github.com/Atipico1/phone-agent "$DIR"
cd "$DIR"
```

`git`이나 `node`가 없으면 `docs/agent-setup.md`의 1번대로 설치합니다. 클론 전이면 <https://raw.githubusercontent.com/Atipico1/phone-agent/main/docs/agent-setup.md> 를 `curl -fsSL`로 읽습니다.

## 2. 안내 문서를 먼저 읽기

**`docs/agent-setup.md`가 기준 문서입니다. 무엇을 하든 먼저 읽고 "반드시 지킬 규칙"을 따릅니다.** 특히 실제 전화는 번호와 용건을 사용자에게 보여 주고 확인받은 뒤에만 겁니다.

## 3. 상태 확인

```bash
node src/call.mjs doctor   # 전화를 걸지 않습니다
```

`usage:`만 나오면 예전에 받은 사본입니다. `git pull --ff-only` 뒤 다시 실행하고, 그래도 없으면 문서를 1번부터 차례로 따릅니다.

## 4. 할 일 고르기

- **`✘`가 있으면 세팅:** `doctor`가 알려 주는 다음 할 일을 문서의 해당 단계대로 처리하고, 다시 `doctor`를 실행합니다. 처음이면 문서 0번부터 7번까지 차례로 진행합니다(손으로 한 통 걸어 보기와 모의 대화는 `doctor`가 확인하지 못합니다).
- **모두 `✔`면 사용:**
  - 전화 걸기: 문서 7번, 옵션은 9번
  - ARS: 문서 9번의 `--ars`
  - 전화 받기(시험판): `README.md`의 "전화 받기"
