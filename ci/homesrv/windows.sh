#!/bin/sh
set -eu
umask 077
bin=$(cd "$(dirname "$0")" && pwd -P)
base=$(dirname "$bin")
tools="$base/desktop-tools"
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
export PATH=/usr/bin:/bin
mkdir -p "$base/windows-cache"
# NuGet needs a resolvable username for its per-user scratch directory.
identity=$(mktemp "$base/builder.XXXXXXXX")
trap 'rm -f "$identity"' EXIT
printf 'builder:x:%s:%s::/tmp/home:/bin/sh\n' "$(id -u)" "$(id -g)" >"$identity"
systemd-run --user --quiet --pipe --wait --collect \
    -p CPUQuota=200% -p MemoryMax=8G -p MemorySwapMax=512M -p TasksMax=400 \
    -p Nice=15 -p RuntimeMaxSec=7000 -p NoNewPrivileges=yes \
    /usr/bin/bwrap --unshare-all --share-net --die-with-parent --new-session \
    --clearenv --ro-bind "$identity" /etc/passwd \
    --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
    --symlink usr/bin /bin --proc /proc --dev /dev --tmpfs /tmp \
    --ro-bind /etc/ssl/certs /etc/ssl/certs --ro-bind /etc/resolv.conf /etc/resolv.conf \
    --ro-bind /etc/hosts /etc/hosts --ro-bind /etc/nsswitch.conf /etc/nsswitch.conf \
    --ro-bind /etc/fonts /etc/fonts --tmpfs /usr/share \
    --ro-bind /usr/share/X11 /usr/share/X11 --ro-bind /usr/share/fonts /usr/share/fonts \
    --ro-bind /usr/share/fontconfig /usr/share/fontconfig --ro-bind /usr/share/git-core /usr/share/git-core \
    --ro-bind /usr/share/zoneinfo /usr/share/zoneinfo --ro-bind /usr/share/ca-certificates /usr/share/ca-certificates \
    --ro-bind "$tools/wine/usr/share/wine" /usr/share/wine \
    --ro-bind "$tools" /tools --ro-bind "$tools/wine/usr/lib/wine/wineserver64" /tools/wine/usr/lib/wine/wineserver \
    --ro-bind "$base/android-tools/node" /node --ro-bind "$bin" /ci \
    --bind "$base/windows-cache" /cache --dir /tmp/home --chdir /tmp \
    --setenv HOME /tmp/home --setenv USER builder --setenv LANG C.UTF-8 \
    --setenv PATH /node/bin:/tools/go/bin:/tools/dotnet:/usr/bin:/bin \
    --setenv GOMAXPROCS 2 --setenv GOPATH /cache/go --setenv GOCACHE /cache/go-build \
    --setenv DOTNET_CLI_TELEMETRY_OPTOUT 1 --setenv DOTNET_GENERATE_ASPNET_CERTIFICATE false \
    --setenv DOTNET_PROCESSOR_COUNT 2 --setenv NUGET_PACKAGES /cache/nuget \
    --setenv npm_config_cache /cache/npm \
    /usr/bin/python3 -B /ci/worker.py windows "$1"
