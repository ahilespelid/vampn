#!/bin/bash
# Сборка пакета vampn на самом Mac, пока GitHub не собирает: программа и ядро уже готовы (сделаны на Windows), здесь - то, что умеет
# только macOS: значок, подпись, пакет, установка. Номер версии и суммы вместо __..__ подставляются перед выкладкой на сайт.
#   curl -fsSL https://vampn.ru/download/vampn-mac.sh | bash
set -euo pipefail

main() {
  local version='__VERSION__' site="${VAMPN_SITE:-https://vampn.ru/download}" rid sum pkg
  stop() { echo; echo "Не получилось: $1"; echo "Пришлите снимок этого окна."; exit 1; }
  trap 'stop "шаг прервался (строка ${LINENO})"' ERR

  [ "$(uname -s)" = Darwin ] || stop "это не Mac"
  [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 12 ] || stop "нужна macOS 12 или новее"
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then
    rid=osx-arm64; sum='__SUM_ARM64__'
  else
    rid=osx-x64; sum='__SUM_X64__'
  fi

  WORK=$(mktemp -d)
  trap 'rm -rf "${WORK}"' EXIT
  echo "1 из 3. Скачиваю vampn ${version}"
  curl -fL --retry 3 --progress-bar -o "${WORK}/v.tar.gz" "${site}/vampn-${version}-${rid}.tar.gz"
  [ "$(shasum -a 256 "${WORK}/v.tar.gz" | cut -c1-64)" = "${sum}" ] || stop "файл скачался с ошибкой, запустите ещё раз"

  echo "2 из 3. Собираю"
  tar -xzf "${WORK}/v.tar.gz" -C "${WORK}"
  bash "${WORK}/desktop/installer/macos/build-pkg.sh" "${rid}" "${version}" "${WORK}/publish" "${WORK}/amnezia-box" > "${WORK}/log" 2>&1 || {
    tail -15 "${WORK}/log"; stop "пакет не собрался"; }
  pkg="${HOME}/Downloads/vampn-${version}-${rid}.pkg"
  cp "${WORK}/desktop/out/vampn-${version}-${rid}.pkg" "${pkg}"

  echo "3 из 3. Устанавливаю. Введите пароль от этого Mac (буквы не видны, это нормально) и нажмите Enter"
  pkill -x -U "$(id -u)" vampn 2>/dev/null || true
  sudo installer -pkg "${pkg}" -target /
  open /Applications/vampn.app
  echo
  echo "Готово: vampn ${version} установлен и открыт."
}

main
