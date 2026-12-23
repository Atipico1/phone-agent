#!/bin/sh
# android/CallBridge.java를 빌드해 폰의 /data/local/tmp에 올리고, 통화 음성에 접근할 수 있는 기기인지 확인한다.
# 필요: JDK 17 이상, adb, curl. 앱은 설치하지 않는다. 전화도 걸지 않는다.
set -eu
cd "$(dirname "$0")/.."
mkdir -p build/classes build/dex
[ -f build/android-all.jar ] || curl -fL -o build/android-all.jar https://repo1.maven.org/maven2/org/robolectric/android-all/13-robolectric-9030017/android-all-13-robolectric-9030017.jar
[ -f build/r8.jar ] || curl -fL -o build/r8.jar https://dl.google.com/android/maven2/com/android/tools/r8/8.13.19/r8-8.13.19.jar
javac -encoding UTF-8 --release 8 -cp build/android-all.jar -d build/classes android/CallBridge.java
java -cp build/r8.jar com.android.tools.r8.D8 --min-api 33 --lib build/android-all.jar --output build/dex build/classes/*.class
adb ${PHONE_SERIAL:+-s "$PHONE_SERIAL"} push build/dex/classes.dex /data/local/tmp/spare-phone-bridge.dex
adb ${PHONE_SERIAL:+-s "$PHONE_SERIAL"} shell "CLASSPATH=/data/local/tmp/spare-phone-bridge.dex app_process / CallBridge probe"
