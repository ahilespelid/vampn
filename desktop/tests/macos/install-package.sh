#!/bin/bash
# Запускать на чистой тестовой macOS. Устанавливает переданный пакет обычным системным установщиком.
set -euo pipefail

pkg=${1:?Укажите путь к собранному .pkg}
version=${2:?Укажите версию сборки}
data="/Library/Application Support/vampn"
socket=/var/run/vampn.sock

if [[ -e "$data" || -e /Applications/vampn.app || -e /Library/LaunchDaemons/com.vampn.service.plist || -e "$socket" ]]; then
    echo "Для проверки первой установки нужна macOS без предыдущей установки Vampn." >&2
    exit 1
fi

install_and_check() {
    sudo -n /usr/sbin/installer -pkg "$pkg" -target /
    test -s /Applications/vampn.app/Contents/MacOS/Ui/index.html
    # Тот же запрос и те же права, что у окна приложения после установки.
    printf '%s\n' '{"op":"status"}' | /usr/bin/nc -w 5 -U "$socket" |
        jq -e --arg version "$(cut -d. -f1-3 <<< "$version")" \
            '.ok == true and .status.state == "stopped" and .status.service_version == $version'
    test "$(stat -f '%u:%Lp' "$data")" = '0:700'
}

case ${3:-clean} in
    clean) ;;
    recover-0.2.11)
        bash "$(dirname "$0")/reproduce-first-start-0.2.11.sh"
        # Клиент открывает исправленный обычный пакет поверх неработающей установки.
        install_and_check
        exit 0
        ;;
    *) echo "Неизвестный сценарий: $3" >&2; exit 2 ;;
esac

install_and_check

# Прежние пакеты оставляли boot.json; остальные данные службы должны пережить обновление.
sudo -n touch "$data/boot.json" "$data/keep-on-update"
install_and_check
sudo -n test ! -e "$data/boot.json"
sudo -n test -f "$data/keep-on-update"

bash "$(dirname "$0")/vpn-needs-window.sh"
