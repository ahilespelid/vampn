#!/bin/bash
# Запуск на macOS: bash desktop/installer/macos/tests/postinstall.sh
set -euo pipefail

postinstall="$(cd "$(dirname "$0")/../scripts" && pwd)/postinstall"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Каждый запуск установщика получает отдельный bash. Команды, которым нужен root, и сокет изолированы.
cat > "$work/mocks.sh" <<'MOCKS'
chown() { :; }
chmod() { :; }
xattr() { :; }
sleep() { :; }
launchctl() {
    echo "$*" >> "$TRACE"
    case "$1" in
        print) [[ "$SCENARIO" == upgrade ]] ;;
        bootout) [[ "$SCENARIO" == upgrade ]] ;;
        enable) : ;;
        bootstrap) [[ "$SCENARIO" != bootstrap_failed ]] ;;
        *) return 1 ;;
    esac
}
plutil() {
    if [[ "${!#}" == */Contents/Info.plist ]]; then
        echo 0.2.12
    else
        /usr/bin/plutil "$@"
    fi
}
nc() {
    local request
    IFS= read -r request
    [[ "$request" == '{"op":"status"}' && "$*" == '-w 2 -U /var/run/vampn.sock' ]] || return 1
    echo status >> "$TRACE"
    case "$SCENARIO" in
        upgrade) [[ -e "$RETRIED" ]] || { touch "$RETRIED"; return 1; } ;;
        unresponsive) return 1 ;;
        invalid) echo 'not JSON'; return ;;
        error) echo '{"ok":false,"status":{"service_version":"0.2.12"}}'; return ;;
        wrong_version) echo '{"ok":true,"status":{"service_version":"0.2.11"}}'; return ;;
    esac
    echo '{"ok":true,"status":{"state":"stopped","error":null,"service_version":"0.2.12"}}'
}
MOCKS

run_install() {
    : > "$work/trace"
    BASH_ENV="$work/mocks.sh" TRACE="$work/trace" RETRIED="$work/retried" SCENARIO="$1" /bin/bash "$postinstall"
}

run_install fresh
diff -u - "$work/trace" <<'EXPECTED'
print system/com.vampn.service
enable system/com.vampn.service
bootstrap system /Library/LaunchDaemons/com.vampn.service.plist
status
EXPECTED

run_install upgrade
diff -u - "$work/trace" <<'EXPECTED'
print system/com.vampn.service
bootout system/com.vampn.service
enable system/com.vampn.service
bootstrap system /Library/LaunchDaemons/com.vampn.service.plist
status
status
EXPECTED

for scenario in bootstrap_failed unresponsive invalid error wrong_version; do
    if run_install "$scenario" 2>"$work/error"; then
        echo "Установщик сообщил об успехе в сценарии $scenario" >&2
        exit 1
    fi
done
echo "Проверки postinstall прошли."
