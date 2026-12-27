#!/usr/bin/env bash
# Rebuild using the owner's private release key, which must never be committed.
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_PLATFORM_JAR:?Set ANDROID_PLATFORM_JAR to Android 35 android.jar}"
: "${ANDROID_BUILD_TOOLS:?Set ANDROID_BUILD_TOOLS to Android 35 build-tools directory}"
: "${RF_ANDROID_KEYSTORE:?Set path to private signing keystore}"
: "${RF_ANDROID_KEY_PASS:?Set private keystore password}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/classes" "$work/dex" releases
"$ANDROID_BUILD_TOOLS/aapt2" compile --dir res -o "$work/res.zip"
"$ANDROID_BUILD_TOOLS/aapt2" link -I "$ANDROID_PLATFORM_JAR" --manifest AndroidManifest.xml -o "$work/unsigned.apk" "$work/res.zip"
if [[ -n "${ECJ_JAR:-}" ]]; then
  java -jar "$ECJ_JAR" -source 8 -target 8 -proc:none -bootclasspath "$ANDROID_PLATFORM_JAR:$ANDROID_BUILD_TOOLS/core-lambda-stubs.jar" -d "$work/classes" src/com/resultforge/school/MainActivity.java
else
  javac -source 8 -target 8 -bootclasspath "$ANDROID_PLATFORM_JAR:$ANDROID_BUILD_TOOLS/core-lambda-stubs.jar" -d "$work/classes" src/com/resultforge/school/MainActivity.java
fi
mapfile -t classes < <(find "$work/classes" -type f -name '*.class')
"$ANDROID_BUILD_TOOLS/d8" --min-api 23 --lib "$ANDROID_PLATFORM_JAR" --output "$work/dex" "${classes[@]}"
(cd "$work/dex" && zip -q -j "$work/unsigned.apk" classes.dex)
"$ANDROID_BUILD_TOOLS/zipalign" -f -p 4 "$work/unsigned.apk" "$work/aligned.apk"
"$ANDROID_BUILD_TOOLS/apksigner" sign --ks "$RF_ANDROID_KEYSTORE" --ks-key-alias resultforge --ks-pass env:RF_ANDROID_KEY_PASS --key-pass env:RF_ANDROID_KEY_PASS --out releases/ResultForge.apk "$work/aligned.apk"
"$ANDROID_BUILD_TOOLS/apksigner" verify --verbose --print-certs releases/ResultForge.apk
rm -f releases/*.idsig
