#!/bin/sh
set -eu
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin
export GIT_TERMINAL_PROMPT=0
cd "$HOME/.local/share/vampn-build"
exec 9>cron.lock
flock -n 9 || exit 0
log=$(mktemp ./check.XXXXXX)
trap 'rm -f "$log"' EXIT
status=0
{
    date -u
    python3 -Bu bin/controller.py --state state "$@" || status=$?
    echo "exit=$status"
} >"$log" 2>&1
if [ "$status" -ne 0 ]; then
    cp "$log" last-error.log
fi
mv "$log" last-check.log
exit "$status"
