#!/usr/bin/env bash
set -euo pipefail
tools="$ANDROID_HOME/build-tools/36.0.0"
apk=android/release/app-release.apk
[[ "$CERT_SHA256" =~ ^[0-9a-f]{64}$ ]]
[[ "$CERT_SHA256" != fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c ]]
[[ "$("$tools/aapt" dump badging "$apk" | sed -n '1p')" == "package: name='com.vampn' versionCode='$((10000 + GITHUB_RUN_NUMBER))' versionName='0.1.${GITHUB_RUN_NUMBER}-veaselo'"* ]]
key=$(mktemp "$RUNNER_TEMP/vampn.XXXXXX")
trap 'rm -f "$key"' EXIT
printf '%s' "$KEYSTORE_B64" | base64 --decode > "$key"
mkdir -p signed
"$tools/apksigner" sign --ks "$key" --ks-key-alias "$KEY_ALIAS" \
  --ks-pass env:STORE_PASSWORD --key-pass env:KEY_PASSWORD --out signed/vampn.apk "$apk"
actual=$("$tools/apksigner" verify --print-certs signed/vampn.apk | awk '/^Signer #[0-9]+ certificate SHA-256 digest:/ {print $NF}')
[[ "$actual" == "$CERT_SHA256" ]]
