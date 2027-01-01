#!/usr/bin/env bash
set -euo pipefail
# Public geographic reference download once at build, not a live geocoder.
cd "$(dirname "$0")/.."
test -d .map-places && exit 0
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
curl -fsSL --max-time 45 --retry 1 'https://download.geonames.org/export/dump/IN.zip' -o "$tmp"
unzip -p "$tmp" IN.txt | node scripts/prepare-map-places.js
