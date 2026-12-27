#!/bin/sh
set -eu
umask 077
bin=$(cd "$(dirname "$0")" && pwd -P)
base=$(dirname "$bin")
export PATH=/usr/bin:/bin
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
for f in bin/rcodesign bin/mkbom bin/lsbom usr/bin/xar; do
    test -x "$base/macos-tools/$f"
done
test -r "$base/macos-tools/box.git/HEAD"
test -d "$base/mac-check-cache/nuget"
identity=$(mktemp "$base/builder.XXXXXXXX")
cache=$(mktemp -d "$base/mac-job.XXXXXXXX")
trap 'rm -f "$identity"; find "$cache" -type d -exec chmod u+rwx {} +; rm -rf "$cache"' EXIT
cp -a --reflink=auto "$base/mac-check-cache/." "$cache/"
printf 'builder:x:%s:%s::/tmp/home:/bin/sh\n' "$(id -u)" "$(id -g)" >"$identity"
systemd-run --user --quiet --pipe --wait --collect \
    -p CPUQuota=200% -p MemoryMax=8G -p MemorySwapMax=512M -p TasksMax=400 \
    -p Nice=15 -p RuntimeMaxSec=7000 -p NoNewPrivileges=yes \
    /usr/bin/bwrap --unshare-all --die-with-parent --new-session \
    --clearenv --ro-bind "$identity" /etc/passwd \
    --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
    --symlink usr/bin /bin --proc /proc --dev /dev --tmpfs /tmp \
    --ro-bind /etc/ssl/certs /etc/ssl/certs \
    --ro-bind "$base/desktop-tools/go" /tools/go --ro-bind "$base/desktop-tools/dotnet" /tools/dotnet \
    --ro-bind "$base/macos-tools" /mac --ro-bind "$base/android-tools/node" /node \
    --ro-bind "$bin/worker.py" /ci/worker.py --ro-bind "$bin/transfer.py" /ci/transfer.py \
    --ro-bind "$bin/seal_mac.py" /ci/seal_mac.py \
    --bind "$cache" /cache --dir /tmp/home --chdir /tmp \
    --dir /in --dir /out --dir /w \
    --setenv HOME /tmp/home --setenv USER builder --setenv LANG C.UTF-8 \
    --setenv PATH /mac/bin:/mac/usr/bin:/node/bin:/tools/go/bin:/tools/dotnet:/usr/bin:/bin \
    --setenv LD_LIBRARY_PATH /mac/usr/lib/x86_64-linux-gnu \
    --setenv GOMAXPROCS 2 --setenv GOPATH /cache/go --setenv GOCACHE /cache/go-build \
    --setenv DOTNET_CLI_TELEMETRY_OPTOUT 1 --setenv DOTNET_GENERATE_ASPNET_CERTIFICATE false \
    --setenv DOTNET_PROCESSOR_COUNT 2 --setenv NUGET_PACKAGES /cache/nuget \
    --setenv GOPROXY off --setenv NuGetAudit false --setenv npm_config_offline true \
    --setenv npm_config_cache /cache/npm --setenv VAMPN_MAC_SANDBOX 1 \
    /usr/bin/python3 -B /ci/worker.py macos "$1"
