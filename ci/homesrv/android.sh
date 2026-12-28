#!/bin/sh
# Run trusted master builds in a private filesystem with bounded CPU and RAM.
set -eu
umask 077
bin=$(cd "$(dirname "$0")" && pwd -P)
base=$(dirname "$bin")
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
export PATH=/usr/bin:/bin
test -x "$base/android-tools/java/bin/java"
test -x "$base/android-tools/node/bin/node"
test -x "$base/android-tools/go/bin/go"
command -v patch >/dev/null
command -v flock >/dev/null
test -x "$base/android-tools/sdk/build-tools/37.0.0/aapt"
test -r "$base/android-tools/sdk/platforms/android-34/android.jar"
test -r "$base/android-tools/sdk/platforms/android-35/android.jar"
mkdir -p "$base/android-cache"
exec systemd-run --user --quiet --pipe --wait --collect \
    -p CPUQuota=200% -p MemoryMax=8G -p MemorySwapMax=512M -p TasksMax=400 \
    -p Nice=15 -p RuntimeMaxSec=7000 -p NoNewPrivileges=yes -p LimitFSIZE=1073741824 \
    /usr/bin/bwrap --unshare-all --share-net --die-with-parent --new-session \
    --clearenv --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
    --symlink usr/bin /bin --proc /proc --dev /dev --tmpfs /tmp \
    --ro-bind /etc/ssl/certs /etc/ssl/certs --ro-bind /etc/resolv.conf /etc/resolv.conf \
    --ro-bind /etc/hosts /etc/hosts --ro-bind /etc/nsswitch.conf /etc/nsswitch.conf \
    --ro-bind "$base/android-tools" /tools \
    --ro-bind "$bin/worker.py" /ci/worker.py \
    --ro-bind "$bin/transfer.py" /ci/transfer.py \
    --bind "$base/android-cache" /cache --dir /tmp/home --chdir /tmp \
    --setenv HOME /tmp/home --setenv USER builder --setenv LANG C.UTF-8 \
    --setenv JAVA_HOME /tools/java --setenv ANDROID_HOME /tools/sdk \
    --setenv PATH /tools/go/bin:/tools/node/bin:/tools/java/bin:/usr/bin:/bin \
    --setenv GOMAXPROCS 2 --setenv GOPATH /cache/go --setenv GOCACHE /cache/go-build \
    --setenv GRADLE_USER_HOME /cache/gradle --setenv npm_config_cache /cache/npm \
    --setenv JAVA_TOOL_OPTIONS '-XX:ActiveProcessorCount=2 -Duser.home=/tmp/home' \
    --setenv CMAKE_BUILD_PARALLEL_LEVEL 2 \
    /usr/bin/python3 -B /ci/worker.py android "$1"
