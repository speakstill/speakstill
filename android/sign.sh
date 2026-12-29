#!/bin/bash
# Signs the final Android app. Run: KEY=file PASS=password android/sign.sh unsigned.apk signed.apk
# Android only updates an app when the new version has the same key, so this never lets another key through
set -euo pipefail
tools=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
"$tools/zipalign" -c -P 16 4 "$1"
"$tools/apksigner" sign --ks "$KEY" --ks-type PKCS12 --ks-key-alias speakstill --ks-pass env:PASS --out "$2" "$1"
print() { "$tools/apksigner" verify --print-certs "$1" | grep -m1 'SHA-256 digest'; }
print "$2"
if [ -n "${OLD:-}" ] && [ -f "$OLD" ] && [ "$(print "$OLD")" != "$(print "$2")" ]; then
  echo "::error::This key is not the one of the published app. People could not update. Nothing was published"; rm -f "$2"; exit 1
fi
