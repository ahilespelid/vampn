#!/bin/sh
set -eu
case "$1" in
    *v_easy_lo@195.170.195.92*password*) ;;
    *) exit 1 ;;
esac
exec /usr/bin/osascript -e 'return text returned of (display dialog "Пароль SSH v_easy_lo@195.170.195.92:777 для получения командной сборки vampn. Пароль не сохраняется." default answer "" with hidden answer buttons {"Отмена","Подключиться"} cancel button "Отмена" default button "Подключиться" with title "vampn")'
