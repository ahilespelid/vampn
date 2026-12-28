#!/bin/bash
# Подготовить на чистом ARM runner реальную сломанную установку. Системную папку службы вручную не создаём.
set -euo pipefail

[[ $(uname -sm) == 'Darwin arm64' ]]
service_log=/Library/Logs/vampn-service.log
test ! -e "$service_log"
test ! -e /Applications/vampn.app
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

pkg="$work/vampn-0.2.11.pkg"
curl --fail --show-error --silent --retry 2 -o "$pkg" https://vampn.ru/download/vampn-0.2.11.pkg
printf '%s  %s\n' 6d80e0a1497b6808fda31ddd39bc2b2e72fe66793987997fcc9684f3dcf2eb89 "$pkg" | shasum -a 256 -c -
sudo -n /usr/sbin/installer -pkg "$pkg" -target /
test "$(plutil -extract CFBundleShortVersionString raw -o - /Applications/vampn.app/Contents/Info.plist)" = 0.2.11
launchctl print system/com.vampn.service >/dev/null

for attempt in {1..45}; do
    if sudo -n grep -Eq 'DirectoryNotFoundException:.*/Library/Application Support/vampn/boot\.json' "$service_log" 2>/dev/null; then
        test ! -e '/Library/Application Support/vampn'
        test ! -e /var/run/vampn.sock
        echo 'Подтверждён сбой 0.2.11: служба зарегистрирована, упала на boot.json, сокета нет.'
        exit 0
    fi
    sleep 1
done
echo 'Опубликованная версия 0.2.11 не воспроизвела ожидаемую ошибку первого запуска.' >&2
exit 1
