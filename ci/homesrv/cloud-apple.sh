#!/bin/bash
set -euo pipefail
test "$(git rev-parse HEAD)" = "$EXPECTED_SHA"
test "$CIRCLE_SHA1" = "$EXPECTED_SHA"
[[ "$RELEASE_VERSION" =~ ^[1-9][0-9]{0,3}\.0\.0$ ]]
[[ "$TARGET" == ios || "$TARGET" == macos ]]
PYTHONPATH=ci/homesrv python3 -B - <<'PY'
import os
from controller import parse_tag
tag = parse_tag(os.environ['CIRCLE_TAG'])
if not tag or tag[0] != os.environ['RELEASE_VERSION'] or os.environ['TARGET'] not in tag[1]:
    raise SystemExit('tag does not authorize this build')
PY
work=$(mktemp -d)
cache="$HOME/.cache/vampn-apple/$TARGET"
mkdir -p "$cache"
fetch_verified() {
    local url=$1 file=$2 bits=$3 digest=$4
    if [[ -f "$file" ]] && echo "$digest  $file" | shasum -a "$bits" -c - >/dev/null 2>&1; then
        return 0
    fi
    curl -qfsSL --retry 2 -o "$file.part" "$url"
    echo "$digest  $file.part" | shasum -a "$bits" -c -
    mv -f "$file.part" "$file"
}
export PATH="$work/go/bin:$work/dotnet:$PATH"
export LANG=en_US.UTF-8
if [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
    source "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
    nvm install 22
fi
node -e 'if (+process.versions.node.split(".")[0] < 22) process.exit(1)'
if [[ "$TARGET" == ios ]]; then
    go_version=1.26.12
    go_sha=8b4ad658d0e26c675a8ea1577dd19720e0abaa71d1b74745fb780e271889674d
else
    go_version=1.25.5
    go_sha=bed8ebe824e3d3b27e8471d1307f803fc6ab8e1d0eb7a4ae196979bd9b801dd3
fi
fetch_verified "https://dl.google.com/go/go${go_version}.darwin-arm64.tar.gz" "$cache/go.tar.gz" 256 "$go_sha"
tar -xzf "$cache/go.tar.gz" -C "$work"
if [[ "$TARGET" == macos ]]; then
    mkdir "$work/dotnet"
    fetch_verified https://builds.dotnet.microsoft.com/dotnet/Sdk/10.0.405/dotnet-sdk-10.0.405-osx-arm64.tar.gz \
        "$cache/sdk.tar.gz" 512 4930fde3d05c805ea811953d18fdad639dc5b06d865a24a5cbfa19552ec136b5cd30795d73c9cac5df4ec7e3f8c9236df154d2edb3ee3adbee0156f674cf4543
    tar -xzf "$cache/sdk.tar.gz" -C "$work/dotnet"
    export DOTNET_ROOT="$work/dotnet"
fi
mkdir /tmp/vampn-output
PYTHONPATH=ci/homesrv python3 -B - <<'PY'
import os, subprocess, sys, tempfile, zipfile
from pathlib import Path
from controller import source_paths
sha, platform, version = (os.environ[k] for k in ('EXPECTED_SHA', 'TARGET', 'RELEASE_VERSION'))
result = Path('/tmp/vampn-output/result.zip')
with tempfile.TemporaryFile() as src, result.open('wb') as dst:
    subprocess.run(['git', 'archive', '--format=zip', sha, *source_paths(Path.cwd(), sha, platform)],
                   stdout=src, check=True)
    src.seek(0)
    subprocess.run([sys.executable, '-B', 'ci/homesrv/worker.py', platform, version],
                   stdin=src, stdout=dst, check=True)
with zipfile.ZipFile(result, 'a') as z:
    z.writestr('commit.txt', sha + '\n')
PY
