#!/usr/bin/env bash
# Install pinned official Android tools in the Render build directory; never
# download compiler dependencies during a user request.
set -euo pipefail
[[ -n "${RF_APK_SIGNING_MASTER_KEY:-}" && "${RENDER:-}" == true ]] || exit 0
cd "$(dirname "$0")"
sdk="$PWD/.builder-sdk"
mkdir -p "$sdk"; work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
rm -f "$sdk/ready"
fetch(){
 local url="$1" file="$2" sha="$3"
 echo "Preparing Android builder: $(basename "$file")"
 if ! curl -fsSL --retry 1 --connect-timeout 12 --max-time 90 "$url" -o "$file"; then
   if [[ "$url" == https://dl.google.com/android/repository/* ]]; then
     local artifact="${url##*/}"
     echo "Trying Google's alternate Android SDK endpoint"
     curl -fsSL --retry 1 --connect-timeout 12 --max-time 90 "https://dl.google.com/dl/android/repository/$artifact" -o "$file" ||
     curl -fsSL --retry 1 --connect-timeout 12 --max-time 90 "https://redirector.gvt1.com/edgedl/android/repository/$artifact" -o "$file"
   else return 1; fi
 fi
 echo "$sha  $file" | sha256sum -c -
}
fetch https://dl.google.com/android/repository/build-tools_r35_linux.zip "$work/build.zip" bd3a4966912eb8b30ed0d00b0cda6b6543b949d5ffe00bea54c04c81e1561d88
fetch https://dl.google.com/android/repository/platform-35_r02.zip "$work/platform.zip" 0988cacad01b38a18a47bac14a0695f246bc76c1b06c0eeb8eb0dc825ab0c8e0
# Maven Central can rate-limit shared build IPs. Use identical, checksum-
# verified bytes from its other official endpoints and keep a small cache.
ecjsha=01f5a92ac19bb2b3bf85e295a68f2c73c264369109158b566ce9b490af982948
ecjcache="$PWD/../node_modules/.cache/resultforge-android/ecj-3.39.0.jar"
if [[ -f "$ecjcache" ]] && echo "$ecjsha  $ecjcache" | sha256sum -c - >/dev/null 2>&1; then
 cp "$ecjcache" "$sdk/ecj.jar"
else
 fetch https://maven-central.storage-download.googleapis.com/maven2/org/eclipse/jdt/ecj/3.39.0/ecj-3.39.0.jar "$sdk/ecj.jar" "$ecjsha" ||
 fetch https://repo1.maven.org/maven2/org/eclipse/jdt/ecj/3.39.0/ecj-3.39.0.jar "$sdk/ecj.jar" "$ecjsha" ||
 fetch https://repo.maven.apache.org/maven2/org/eclipse/jdt/ecj/3.39.0/ecj-3.39.0.jar "$sdk/ecj.jar" "$ecjsha"
 mkdir -p "$(dirname "$ecjcache")"; cp "$sdk/ecj.jar" "$ecjcache"
fi
unzip -qo "$work/build.zip" -d "$sdk/tools"; unzip -qo "$work/platform.zip" -d "$sdk/platform"
# Render's installed Java may vary. Bundle a verified JRE if needed.
if ! command -v java >/dev/null || ! command -v keytool >/dev/null || ! java -version 2>&1 | grep -Eq 'version "(17|2[0-9])\.'; then
 fetch 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.9%2B10/OpenJDK21U-jre_x64_linux_hotspot_21.0.9_10.tar.gz' "$work/jre.tar.gz" aeab55d064a1a27a3744b0880b9b414077b4ed2b1790817eea3df60aec946431
 mkdir -p "$sdk/java"; tar -xzf "$work/jre.tar.gz" --strip-components=1 -C "$sdk/java"
 export PATH="$sdk/java/bin:$PATH"
fi
test -x "$sdk/tools/android-15/aapt2"; test -f "$sdk/platform/android-35/android.jar"; command -v keytool >/dev/null
"$sdk/tools/android-15/apksigner" version >/dev/null
touch "$sdk/ready"
echo 'ResultForge Android builder: verified toolchain ready'
