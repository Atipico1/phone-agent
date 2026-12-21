#!/bin/sh
# 모의 대화용 "상대 목소리"를 macOS의 say로 만든다(24kHz mono PCM16). 필요: macOS, ffmpeg.
# 사용: scripts/make-clips.sh [폴더]  (기본 build/clips, git에 올라가지 않는다)
set -eu
out="${1:-build/clips}"
mkdir -p "$out"
make() {
  say -v Yuna -o "$out/$1.aiff" "$2"
  ffmpeg -loglevel error -y -i "$out/$1.aiff" -ar 24000 -ac 1 -f s16le "$out/$1.pcm"
}
make q1 "네, 여보세요? 무슨 일이세요?"
make bye "네 알겠어요. 그만 끊을게요. 들어가세요."
echo "$out"
