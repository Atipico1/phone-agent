#!/bin/sh
# 모의 대화용 "상대 목소리"를 만든다(24kHz mono PCM16).
# macOS에 say의 Yuna 목소리와 ffmpeg가 있으면 그것으로 만들고(무료), 없으면 OpenAI TTS로 만든다
# (OPENAI_API_KEY와 curl 필요, 짧은 두 문장이라 소액 과금). CLIP_TTS=openai 로 뒤쪽을 고를 수 있다.
# 사용: scripts/make-clips.sh [폴더]  (기본 build/clips, git에 올라가지 않는다)
set -eu
out="${1:-build/clips}"
mkdir -p "$out"
if [ "${CLIP_TTS:-}" != openai ] && command -v ffmpeg >/dev/null 2>&1 && command -v say >/dev/null 2>&1 && say -v '?' | grep -q '^Yuna'; then
  make() {
    say -v Yuna -o "$out/$1.aiff" "$2"
    ffmpeg -loglevel error -y -i "$out/$1.aiff" -ar 24000 -ac 1 -f s16le "$out/$1.pcm"
  }
else
  : "${OPENAI_API_KEY:?OPENAI_API_KEY가 필요합니다}"
  make() {
    # 키는 명령 인자(ps에 보인다)가 아니라 표준 입력으로 넘긴다. response_format=pcm은 24kHz mono PCM16이다.
    printf 'Authorization: Bearer %s\n' "$OPENAI_API_KEY" | curl -fsS https://api.openai.com/v1/audio/speech \
      -H @- -H 'Content-Type: application/json' \
      -d "{\"model\":\"tts-1\",\"voice\":\"nova\",\"response_format\":\"pcm\",\"input\":\"$2\"}" -o "$out/$1.pcm"
  }
fi
make q1 "네, 여보세요? 무슨 일이세요?"
make bye "네 알겠어요. 그만 끊을게요. 들어가세요."
# 받기 모의 대화용: 용건을 말하는 사람, 바로 끊는 사람
make msg "아 네, 저 김철수인데요. 내일 회의 시간이 바뀌었는지 확인해 달라고 전해 주세요."
make done "네, 그게 다예요. 감사합니다."
make wrong "아, 잘못 걸었어요. 끊을게요."
# 끼어들기와 "됐고" 확인용(--clips 에서 +cut 처럼 +를 붙이면 AI가 말하는 도중에 나간다)
make cut "아 잠깐만요, 제가 말할게요. 토요일 모임 장소가 바뀌었는지만 알고 싶어요."
make drop "아니야 됐고, 그 얘기는 그만해요."
echo "$out"
