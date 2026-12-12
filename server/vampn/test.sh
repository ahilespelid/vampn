#!/bin/bash
# Тесты сторожа vampn на заглушках: ничего настоящего не трогает (ни Timeweb, ни туннель, ни почту).
# Запуск: bash test.sh [путь к скрипту vampn]; нужны bash, curl, jq, python3. Порт 22 на 127.0.0.1 должен быть свободен (нужен root).
set -uo pipefail
FILE=${1:-vampn}
T=$(mktemp -d); export T
STATE=$T/state; mkdir -p "$STATE"
now() { echo "${FAKE_NOW:-1000000}"; }
eval "$(sed -n '/^get() {/,/^}/p;/^wan_if() {/,/^}/p;/^os_supported() {/,/^}/p' "$FILE")"   # настоящие get(), wan_if(), os_supported() из проверяемого скрипта (ниже они проверяются)
put() { echo "$2" > "$STATE/$1"; }
die() { echo "die: $*" >&2; exit 1; }

# кусок скрипта сторожа: от IFACE= до home_main()
a=$(grep -n '^IFACE=' "$FILE" | cut -d: -f1); b=$(grep -n '^home_main()' "$FILE" | cut -d: -f1)
sed -n "${a},$((b-1))p" "$FILE" > "$T/seg.sh"
CELL=1 TUN_IFACE=vampn SRV_TIP=10.77.0.1 HOME_TIP=10.77.0.3
SELF=/bin/false; MIRROR=$STATE/mirror; TUN_CONF=$T/vampn.conf
echo "Endpoint = 1.1.1.1:49029" > "$TUN_CONF"
# shellcheck disable=SC1090
source "$T/seg.sh"
MIRROR=$STATE/mirror; TUN_CONF=$T/vampn.conf; IFACE=lo; EM_ENV=$T/em.env

pass=0; failn=0
ok() { if eval "$2"; then pass=$((pass+1)); printf '  OK   %s\n' "$1"; else failn=$((failn+1)); printf '  FAIL %s\n' "$1"; fi; }

# ---- заглушки
CALLS=$T/calls; : > "$CALLS"
sleep() { :; }
tg() { echo "tg $*" >> "$CALLS"; }
mailpy() { echo "mailpy $*" >> "$CALLS"; cat > /dev/null; }
tw_init() { :; }
TIMEWEB_SERVER_ID=1
# два сервера Timeweb: TARGETS="1 2" включает запасной; файлы ips/cands/next получают суффикс _2 (это $TSUF)
tw_targets() { echo "${TARGETS:-1}"; }
tw_use() { TARGET=${1:-1}; TSUF=""; [[ $TARGET == 2 ]] && TSUF=_2; TIMEWEB_SERVER_ID=$TARGET; return 0; }
reset() { : > "$CALLS"; rm -rf "$STATE" "$T/twn"; rm -f "$T"/ips "$T"/ips_2 "$T"/cands "$T"/cands_2 "$T"/next "$T"/next_2; mkdir -p "$STATE/mirror"; touch "$STATE/mirror/server.env"
  FAKE_NOW=1000000; TW_NOW=on; TW_NOW2=on; TW_LATE=on; TARGETS=1; TARGET=1; TSUF=""; LIMIT_JSON=""; IPS_BROKEN=""; unset PHS; echo 9.9.9.9 > "$T/ep"; }
log() { echo "LOG $*" >> "$CALLS"; }
do_reboot() { echo "reboot ${1:-soft}" >> "$CALLS"; return 0; }
all_ipv4() { cat "$T/ips$TSUF" 2>/dev/null; }
main_ipv4() { head -1 "$T/ips$TSUF" 2>/dev/null; }
tun_set_endpoint() { [[ $(cat "$T/ep" 2>/dev/null) == "$1" ]] && return 0   # как настоящая: тот же адрес - ничего не делает
  echo "endpoint $1" >> "$CALLS"; echo "$1" > "$T/ep"; }
tun_endpoint() { cat "$T/ep" 2>/dev/null || echo 1.1.1.1; }
mail_from_mirror() { echo "keys-mail $1" >> "$CALLS"; return "${MAIL_RC:-0}"; }
pull_mirror() { :; }
push_users() { :; }
em_active() { return 1; }
inet_ok() { return 0; }
TW_LATE=on
tw_status() { local n v=${TW_NOW:-on}; [[ ${TARGET:-1} == 2 ]] && v=${TW_NOW2:-on}
  n=$(cat "$T/twn" 2>/dev/null || echo 0); echo $((n+1)) > "$T/twn"; if (( n >= 1 )) && [[ $TW_LATE != on ]]; then echo "$TW_LATE"; else echo "$v"; fi; }
emergency_on() { echo emergency-on >> "$CALLS"; }
# Timeweb: POST отдаёт адреса по очереди, DELETE пишет в журнал
NEXT=0
ips_json() { # список IP, как отдаёт Timeweb (первый - основной); IPS_BROKEN=1 - API отдаёт ошибку без списка
  [[ -n ${IPS_BROKEN:-} ]] && { echo '{"status_code":502,"message":"Bad gateway"}'; return; }
  local l; l=$(jq -R -s 'split("\n") | map(select(length>0)) | map({type:"ipv4", ip:., is_main:false})' "$T/ips$TSUF" 2>/dev/null) || l='[]'
  echo "{\"server_ips\":${l:-[]}}"
}
LIMIT_JSON=""   # непустой - POST создания IP отвечает ошибкой daily_limit_exceeded (у любого сервера)
api() {
  if [[ $1 == POST && $2 == */action ]]; then echo "POST-action$TSUF $3" >> "$CALLS"; echo '{}'
  elif [[ $1 == POST && -n $LIMIT_JSON ]]; then echo "POST-limit$TSUF" >> "$CALLS"; echo "$LIMIT_JSON"
  elif [[ $1 == POST ]]; then local c n; n=$(cat "$T/next$TSUF" 2>/dev/null || echo 0); c=$(sed -n "$((n+1))p" "$T/cands$TSUF"); echo $((n+1)) > "$T/next$TSUF"; echo "POST-ip $c" >> "$CALLS"; echo "$c" >> "$T/ips$TSUF"
    echo "{\"server_ip\":{\"ip\":\"$c\"}}"
  elif [[ $1 == DELETE ]]; then local d; d=$(jq -r .ip <<<"$3"); echo "DELETE-ip $d" >> "$CALLS"; sed -i "/^$d\$/d" "$T/ips$TSUF"; echo '{}'
  else echo '{}'; fi
}
routed_list() { printf '%s\n' "$@" > "$T/routed"; }
ip_routed() { grep -qx "$1" "$T/routed"; }
HS=0   # когда появится "новое рукопожатие" (0 = никогда)
wait_new_handshake() { echo "wait-hs since=$1 secs=$2" >> "$CALLS"; (( HS )); }
# проверка нового адреса неактивного сервера на временном интерфейсе: по умолчанию отвечает как HS, PHS задаёт отдельно
probe_handshake() { echo "probe $1 $2" >> "$CALLS"; (( ${PHS:-$HS} )); }
notify() { echo "NOTIFY $1" >> "$CALLS"; }
eval "$(declare -f announce_ip | sed '1s/^announce_ip/real_announce_ip/')"
announce_ip() { echo "announce $1 $2" >> "$CALLS"; return "${ANN_RC:-0}"; }
remote() { echo "remote $1" >> "$CALLS"; return "${REMOTE_RC:-0}"; }
# раскатка скрипта: настоящая функция сохраняется как real_deploy_scripts (её проверяет раздел 8),
# а check() в остальных тестах не ходит ни на аварийный сервер, ни на сервер
eval "$(declare -f deploy_scripts | sed '1s/^deploy_scripts/real_deploy_scripts/')"
deploy_scripts() { :; }

echo "== 1. попытка: один новый IP, проходит, туннель поднялся"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'A1\nA2\n' > "$T/cands"; HS=1; routed_list A1; rm -f "$T/ep"
attempt 1 >/dev/null 2>&1; rc=$?
ok "attempt вернул 0" "[[ $rc == 0 ]]"
ok "создан ровно один IP" "[[ \$(grep -c POST-ip $CALLS) == 1 ]]"
ok "старый адрес удалён только после создания нового" "[[ \$(grep -n -E 'DELETE-ip 9.9.9.9' $CALLS | cut -d: -f1) -gt \$(grep -n 'POST-ip A1' $CALLS | cut -d: -f1) ]]"
ok "остался только A1" "[[ \$(cat $T/ips | tr '\n' ' ') == 'A1 ' ]]"
ok "ключи разосланы ровно один раз и с новым адресом" "[[ \$(grep -c 'keys-mail' $CALLS) == 1 ]] && grep -q 'keys-mail A1' $CALLS"
ok "ключи после ожидания нового рукопожатия" "[[ \$(grep -n 'wait-hs' $CALLS | cut -d: -f1) -lt \$(grep -n 'keys-mail' $CALLS | cut -d: -f1) ]]"
ok "метка ожидания = момент переключения, ждёт 150 с" "grep -q 'wait-hs since=1000000 secs=150' $CALLS && [[ \$(grep -c wait-hs $CALLS) == 1 ]]"
ok "смена записана тремя полями" "grep -q '^1000000 9.9.9.9 A1\$' $STATE/rotations"
ok "активный сервер = 1, список пользователей и копию обновим заново" "[[ \$(get active_target) == 1 && \$(get users_pushed) == none && \$(get last_mirror) == 0 ]]"
ok "отложенной рассылки не осталось" "[[ ! -e $STATE/keys_pending ]]"
ok "сообщение об успехе" "grep -q 'NOTIFY туннель поднялся через основной сервер: IP 9.9.9.9 → A1' $CALLS"
ok "создание записано в счётчик суток" "[[ \$(ip_used_24h) == 1 ]]"

echo "== 2. попытка: новый адрес не проходит (трасса обрывается) - убираем, попытка потрачена"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'B1\nB2\n' > "$T/cands"; HS=1; routed_list none
attempt 1 >/dev/null 2>&1; rc=$?
ok "attempt вернул 1 (попытка потрачена)" "[[ $rc == 1 ]]"
ok "сделан ровно один IP, он убран, старый цел" "[[ \$(grep -c POST-ip $CALLS) == 1 ]] && grep -q 'DELETE-ip B1' $CALLS && ! grep -q 'DELETE-ip 9.9.9.9' $CALLS && [[ \$(cat $T/ips | tr '\n' ' ') == '9.9.9.9 ' ]]"
ok "ключи не рассылались, перезагрузки VPS не было, туннель не трогали" "! grep -q keys-mail $CALLS && ! grep -q reboot $CALLS && ! grep -q '^endpoint' $CALLS"
ok "в rotations ничего не записано" "[[ ! -s $STATE/rotations ]]"
ok "одно сообщение о неудаче" "[[ \$(grep -c 'NOTIFY попытка 1 из 20' $CALLS) == 1 ]]"

echo "== 3. адрес проходит, но туннель не поднялся"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'C1\n' > "$T/cands"; HS=0; routed_list C1
attempt 1 >/dev/null 2>&1; rc=$?
ok "attempt вернул 1" "[[ $rc == 1 ]]"
ok "ключи НЕ разосланы, рассылка отложена на C1" "! grep -q keys-mail $CALLS && [[ \$(get keys_pending) == C1 ]]"
ok "жёсткая перезагрузка" "grep -q 'reboot hard' $CALLS"
ok "неудача помечена fail и в суточный лимит удачных смен не идёт" "grep -q '9.9.9.9 C1 fail' $STATE/rotations && [[ \$(awk 'NF==3' $STATE/rotations | wc -l) == 0 ]]"
ok "один проход ожидания (сервер on)" "[[ \$(grep -c wait-hs $CALLS) == 1 ]]"
echo "== 3б. сервер в Timeweb ещё грузится: ожидание продлевается один раз"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'C2\n' > "$T/cands"; HS=0; routed_list C2; TW_LATE=rebooting
attempt 1 >/dev/null 2>&1
ok "два ожидания: 150 и 120 с" "[[ \$(grep -c wait-hs $CALLS) == 2 ]] && grep -q 'secs=120' $CALLS"
echo "== 3в. сервер не on: попытка не начинается (ничего не тратится), выключенный включается"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'D1\n' > "$T/cands"; HS=1; routed_list D1; TW_NOW=rebooting
attempt 1 >/dev/null 2>&1; rc=$?
ok "attempt вернул 2, IP не создавался" "[[ $rc == 2 ]] && ! grep -q POST-ip $CALLS"
attempt 1 --force >/dev/null 2>&1; rc=$?
ok "и ручная --force тоже ждёт статуса on" "[[ $rc == 2 ]] && ! grep -q POST-ip $CALLS"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'D1\n' > "$T/cands"; TW_NOW=off
attempt 1 >/dev/null 2>&1; rc=$?
ok "статус off: попытки нет, но сервер запущен командой start" "[[ $rc == 2 ]] && grep -q 'POST-action {\"action\":\"start\"}' $CALLS && ! grep -q POST-ip $CALLS"
: > "$CALLS"; attempt 1 >/dev/null 2>&1
ok "повторный start не раньше чем через 30 минут" "! grep -q POST-action $CALLS"

echo "== 3е. лимит Timeweb на создание IP: одно сообщение, пауза до названного срока, API не дёргаем"
LIM='{"status_code":403,"error_code":"daily_limit_exceeded","message":"Daily limit exceeded","details":{"limit":10,"available_date_for_creation":"1970-01-13T00:00:00.000Z"}}'
UNTIL=1036800
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'L1\n' > "$T/cands"; HS=1; routed_list L1; LIMIT_JSON=$LIM
attempt 1 >/dev/null 2>&1; rc=$?
ok "attempt вернул 2, старый адрес цел" "[[ $rc == 2 ]] && [[ \$(cat $T/ips | tr '\n' ' ') == '9.9.9.9 ' ]]"
ok "срок паузы взят из ответа Timeweb" "[[ \$(get rot_blocked_until) == $UNTIL ]]"
ok "ровно одно сообщение о лимите, с сервером и сроком по Москве (13.01 03:00)" "[[ \$(grep -c 'NOTIFY \[основной\] Timeweb: лимит новых IP' $CALLS) == 1 ]] && grep -q '13.01 03:00 МСК' $CALLS"
ok "сообщения «Timeweb не выдал новый IPv4» нет" "! grep -q 'не выдал новый IPv4' $CALLS"
: > "$CALLS"; FAKE_NOW=1000200
for i in 1 2 3 4 5; do attempt 1 >/dev/null 2>&1; FAKE_NOW=$((FAKE_NOW+60)); done
ok "пять минут подряд: ни одного запроса в Timeweb и ни одного сообщения" "! grep -q 'POST-' $CALLS && ! grep -q NOTIFY $CALLS"
out=$(rotate --force 2>&1); rc=$?
ok "ручная --force тоже сообщает причину и ждёт" "[[ \$rc == 2 && \$out == *'до 13.01 03:00 МСК'* ]] && ! grep -q 'POST-' $CALLS"
FAKE_NOW=$((UNTIL+10)); LIMIT_JSON=""; : > "$CALLS"
attempt 1 >/dev/null 2>&1; rc=$?
ok "после срока пауза снята и попытка идёт" "[[ $rc == 0 ]] && [[ ! -e $STATE/rot_blocked_until ]] && grep -q 'POST-ip L1' $CALLS"
echo "== 3ж. сервер без IPv4 (потерялся): создаём новый, удалять нечего"
reset; : > "$T/ips"; printf 'N1\n' > "$T/cands"; HS=1; routed_list N1
attempt 1 >/dev/null 2>&1; rc=$?
ok "attempt вернул 0" "[[ $rc == 0 ]]"
ok "создан N1, ничего не удалялось" "grep -q 'POST-ip N1' $CALLS && ! grep -q 'DELETE-ip' $CALLS"
ok "одно сообщение «нет ни одного IPv4»" "[[ \$(grep -c 'нет ни одного IPv4' $CALLS) == 1 ]]"
ok "смена записана тремя полями (прочерк вместо старого)" "grep -qE '^[0-9]+ - N1\$' $STATE/rotations"
ok "ключи ушли на N1" "grep -q 'keys-mail N1' $CALLS"
echo "== 3з. API Timeweb не отдаёт список IP: не гадаем, не создаём, не спамим"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'Q1\n' > "$T/cands"; HS=1; routed_list Q1; IPS_BROKEN=1
attempt 1 >/dev/null 2>&1; rc=$?
ok "attempt вернул 2, IP не создавался" "[[ $rc == 2 ]] && ! grep -q 'POST-' $CALLS"
ok "одно сообщение про список IP" "[[ \$(grep -c 'NOTIFY \[основной\] не получил список IP' $CALLS) == 1 ]]"
: > "$CALLS"; FAKE_NOW=$((FAKE_NOW+300)); attempt 1 >/dev/null 2>&1
ok "через 5 минут повторно не пишет" "! grep -q NOTIFY $CALLS"
FAKE_NOW=$((FAKE_NOW+3700)); attempt 1 >/dev/null 2>&1
ok "через час напоминает один раз" "[[ \$(grep -c 'NOTIFY \[основной\] не получил список IP' $CALLS) == 1 ]]"
IPS_BROKEN=""
echo "== 3и. свой резерв: автоматика не берёт последний из 10 созданий за сутки"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'R1\nR2\n' > "$T/cands"; HS=1; routed_list R1 R2
for k in 9 8 7 6 5 4 3 2 1; do echo $((FAKE_NOW-3600*k)) >> "$STATE/ip_creations"; done   # по возрастанию времени, как пишет сам vampn
attempt 1 >/dev/null 2>&1; rc=$?
ok "автоматика не пошла (создано 9 из 10)" "[[ $rc == 2 ]] && ! grep -q 'POST-' $CALLS"
ok "одно сообщение про резерв" "[[ \$(grep -c 'уже создано 9 новых IP из 10' $CALLS) == 1 ]]"
ok "пауза до освобождения самого раннего слота (+сутки+минута)" "[[ \$(get rot_paused_until) == \$((FAKE_NOW-3600*9+86400+60)) ]]"
: > "$CALLS"; attempt 1 >/dev/null 2>&1
ok "повторный вызов тих и не ходит в API" "! grep -q 'POST-' $CALLS && ! grep -q NOTIFY $CALLS"
: > "$CALLS"; rotate --force >/dev/null 2>&1; rc=$?
ok "ручная --force резерв использует" "[[ $rc == 0 ]] && grep -q 'POST-ip R1' $CALLS"
ok "создание записано в счётчик" "[[ \$(ip_used_24h) == 10 ]]"

echo "== Z1. зебра: попытки идут по очереди на двух серверах, ритм 3 мин, потом 5 мин"
reset; TARGETS="1 2"; printf '9.9.9.9\n' > "$T/ips"; printf '8.8.8.8\n' > "$T/ips_2"
printf 'X1\nX2\nX3\nX4\n' > "$T/cands"; printf 'Y1\nY2\nY3\n' > "$T/cands_2"; HS=0; routed_list none
put active_target 1
zebra >/dev/null 2>&1; rc=$?
ok "минута 0: попытка на основном (X1), вернула 1" "[[ $rc == 1 ]] && grep -q 'POST-ip X1' $CALLS && [[ \$(get att_total) == 1 && \$(get att_next) == 2 ]]"
: > "$CALLS"; FAKE_NOW=$((FAKE_NOW+60)); zebra >/dev/null 2>&1
ok "минута 1: ещё рано (интервал 3 минуты), ничего не делает" "! grep -q 'POST-' $CALLS"
: > "$CALLS"; FAKE_NOW=$((1000000+180)); zebra >/dev/null 2>&1
ok "минута 3: попытка на запасном (Y1)" "grep -q 'POST-ip Y1' $CALLS && ! grep -q 'POST-ip X' $CALLS && [[ \$(get att_total) == 2 && \$(get att_next) == 1 ]]"
: > "$CALLS"; FAKE_NOW=$((1000000+360)); zebra >/dev/null 2>&1
ok "минута 6: снова основной (X2)" "grep -q 'POST-ip X2' $CALLS && [[ \$(get att_total) == 3 ]]"
: > "$CALLS"; FAKE_NOW=$((1000000+360+180)); zebra >/dev/null 2>&1
ok "после 3 попыток интервал 5 минут: через 3 мин нового запроса нет" "! grep -q 'POST-' $CALLS"
: > "$CALLS"; FAKE_NOW=$((1000000+360+300)); zebra >/dev/null 2>&1
ok "через 5 мин - попытка на запасном (Y2)" "grep -q 'POST-ip Y2' $CALLS && [[ \$(get att_total) == 4 ]]"
ok "потрачено: 2 IP на основном и 2 на запасном" "[[ \$(ip_used_24h) == 2 ]] && TSUF=_2 && [[ \$(ip_used_24h) == 2 ]]; TSUF=''"

echo "== Z2. зебра: удачная попытка на запасном - он становится активным"
reset; TARGETS="1 2"; printf '9.9.9.9\n' > "$T/ips"; printf '8.8.8.8\n' > "$T/ips_2"
printf 'X1\n' > "$T/cands"; printf 'Y1\n' > "$T/cands_2"; HS=1; routed_list Y1; put active_target 1; put att_next 2; put att_total 1
zebra >/dev/null 2>&1; rc=$?
ok "zebra вернула 0" "[[ $rc == 0 ]]"
ok "создан Y1 на запасном, на основном ничего не создавалось" "grep -q 'POST-ip Y1' $CALLS && ! grep -q 'POST-ip X' $CALLS"
ok "активный сервер = 2, пользователи и копия данных обновятся" "[[ \$(get active_target) == 2 && \$(get users_pushed) == none ]]"
ok "ключи с адресом Y1, туннель на Y1" "grep -q 'keys-mail Y1' $CALLS && [[ \$(cat $T/ep) == Y1 ]]"
ok "сначала проверка на временном интерфейсе (150 с), только потом перенос рабочего туннеля" "grep -q 'probe Y1 150' $CALLS && [[ \$(grep -n '^probe' $CALLS | cut -d: -f1 | head -1) -lt \$(grep -n '^endpoint' $CALLS | cut -d: -f1 | head -1) ]]"
ok "счётчики попыток сброшены" "[[ ! -e $STATE/att_total && ! -e $STATE/att_next && ! -e $STATE/last_attempt ]]"
ok "сообщение называет запасной сервер" "grep -q 'NOTIFY туннель поднялся через запасной сервер: IP 8.8.8.8 → Y1' $CALLS"

echo "== Z3. зебра: неудача на запасном не оставляет туннель на его адресе"
reset; TARGETS="1 2"; printf '9.9.9.9\n' > "$T/ips"; printf '8.8.8.8\n' > "$T/ips_2"
printf 'X1\n' > "$T/cands"; printf 'Y1\n' > "$T/cands_2"; HS=0; routed_list Y1; put active_target 1; put att_next 2
zebra >/dev/null 2>&1; rc=$?
ok "zebra вернула 1, попытка потрачена" "[[ $rc == 1 && \$(get att_total) == 1 ]]"
ok "активным остался основной" "[[ \$(get active_target 1) == 1 ]]"
ok "рабочий туннель вообще не трогали (ни переноса адреса, ни ожидания рукопожатия)" "! grep -q '^endpoint' $CALLS && ! grep -q 'wait-hs' $CALLS && [[ \$(cat $T/ep) == 9.9.9.9 ]]"
ok "отложенной рассылки нет, флага аварии нет" "[[ ! -e $STATE/keys_pending && ! -e $STATE/rotated_in_outage ]]"
ok "следующая попытка снова на основном" "[[ \$(get att_next) == 1 ]]"
ok "сообщение: сервер не ответил на проверке, рабочий туннель не трогал" "grep -q 'NOTIFY попытка 1 из 20 (запасной сервер).*Рабочий туннель не трогал' $CALLS"

echo "== Z3б. зебра: проверка прошла, а перенос рабочего туннеля нет - туннель возвращается"
reset; TARGETS="1 2"; printf '9.9.9.9\n' > "$T/ips"; printf '8.8.8.8\n' > "$T/ips_2"
printf 'X1\n' > "$T/cands"; printf 'Y1\n' > "$T/cands_2"; HS=0; PHS=1; routed_list Y1; put active_target 1; put att_next 2
zebra >/dev/null 2>&1; rc=$?
ok "zebra вернула 1, активным остался основной" "[[ $rc == 1 && \$(get active_target 1) == 1 ]]"
ok "туннель вернули на основной сервер, рассылки нет" "[[ \$(cat $T/ep) == 9.9.9.9 ]] && grep -q 'endpoint Y1' $CALLS && ! grep -q keys-mail $CALLS && [[ ! -e $STATE/keys_pending ]]"

echo "== Z3в. зебра: сервер ещё грузится - проверка ждёт второй раз 120 с"
reset; TARGETS="1 2"; printf '9.9.9.9\n' > "$T/ips"; printf '8.8.8.8\n' > "$T/ips_2"
printf 'X1\n' > "$T/cands"; printf 'Y1\n' > "$T/cands_2"; HS=0; routed_list Y1; put active_target 1; put att_next 2; TW_LATE=rebooting
zebra >/dev/null 2>&1
ok "две проверки: 150 и 120 с, рабочий туннель цел" "[[ \$(grep -c '^probe' $CALLS) == 2 ]] && grep -q 'probe Y1 120' $CALLS && ! grep -q '^endpoint' $CALLS"

echo "== Z3г. активный сервер ведёт себя как раньше (без проверки на временном интерфейсе)"
reset; TARGETS="1 2"; printf '9.9.9.9\n' > "$T/ips"; printf 'X1\n' > "$T/cands"; HS=0; routed_list X1; put active_target 1; put att_next 1
zebra >/dev/null 2>&1
ok "рабочий туннель переносится сразу, проверки нет, флаг аварии стоит" "grep -q 'endpoint X1' $CALLS && ! grep -q '^probe' $CALLS && [[ -e $STATE/rotated_in_outage ]]"

echo "== Z4. зебра: у выбранного сервера лимит - в ту же минуту идём на другой, попытка не тратится зря"
reset; TARGETS="1 2"; printf '9.9.9.9\n' > "$T/ips"; printf '8.8.8.8\n' > "$T/ips_2"
printf 'X1\n' > "$T/cands"; printf 'Y1\n' > "$T/cands_2"; HS=0; routed_list none; put active_target 1; put att_next 1
put rot_blocked_until $((FAKE_NOW+7200))
zebra >/dev/null 2>&1; rc=$?
ok "основной пропущен без запросов, попытка ушла на запасной" "! grep -q 'POST-ip X' $CALLS && grep -q 'POST-ip Y1' $CALLS && [[ \$(get att_total) == 1 ]]"
ok "лимит основного не мешает счёту запасного (счётчики раздельные)" "[[ \$(ip_used_24h) == 0 ]] && TSUF=_2 && [[ \$(ip_used_24h) == 1 ]]; TSUF=''"
reset; TARGETS="1 2"; printf '9.9.9.9\n' > "$T/ips"; printf '8.8.8.8\n' > "$T/ips_2"; put rot_blocked_until $((FAKE_NOW+7200)); put rot_blocked_until_2 $((FAKE_NOW+7200))
zebra >/dev/null 2>&1; rc=$?
ok "лимит на обоих: ни запросов, ни потраченных попыток, ни сообщений" "[[ $rc == 1 ]] && ! grep -q 'POST-' $CALLS && [[ ! -e $STATE/att_total ]] && ! grep -q NOTIFY $CALLS"

echo "== Z5. зебра: потолок 20 попыток"
reset; TARGETS="1 2"; printf '9.9.9.9\n' > "$T/ips"; printf 'X1\n' > "$T/cands"; HS=1; routed_list X1; put att_total 20
zebra >/dev/null 2>&1; rc=$?
ok "после 20 попыток автоматика стоит: запросов нет, одно сообщение" "[[ $rc == 1 ]] && ! grep -q 'POST-' $CALLS && [[ \$(grep -c 'исчерпано 20 попыток' $CALLS) == 1 ]]"
: > "$CALLS"; FAKE_NOW=$((FAKE_NOW+600)); zebra >/dev/null 2>&1
ok "повторно сообщение не шлётся" "! grep -q NOTIFY $CALLS"

echo "== Z6. зебра: без второго сервера работает как с одним"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'X1\nX2\n' > "$T/cands"; HS=0; routed_list none
zebra >/dev/null 2>&1; FAKE_NOW=$((FAKE_NOW+180)); zebra >/dev/null 2>&1
ok "обе попытки на основном" "grep -q 'POST-ip X1' $CALLS && grep -q 'POST-ip X2' $CALLS && [[ \$(get att_total) == 2 ]]"

echo "== Z7. зебра: суточный предел удачных смен"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'X1\n' > "$T/cands"; HS=1; routed_list X1
printf '%s a b\n%s a b\n%s a b\n%s a b\n' 999000 999100 999200 999300 > "$STATE/rotations"
zebra >/dev/null 2>&1; rc=$?
ok "4 удачные смены за сутки: попыток нет, одно сообщение" "[[ $rc == 1 ]] && ! grep -q 'POST-' $CALLS && [[ \$(grep -c 'удачных смен IP за сутки' $CALLS) == 1 ]]"

echo "== Z8. ручное управление: use и rotate N"
reset; TARGETS="1 2"; printf '9.9.9.9\n' > "$T/ips"; printf '8.8.8.8\n' > "$T/ips_2"; printf 'X1\n' > "$T/cands"; printf 'Y1\n' > "$T/cands_2"; HS=1; routed_list Y1
rotate 2 >/dev/null 2>&1; rc=$?
ok "rotate 2 меняет IP запасного, а не основного" "[[ $rc == 0 ]] && grep -q 'POST-ip Y1' $CALLS && ! grep -q 'POST-ip X' $CALLS"

echo "== 4. отложенная рассылка в check() после настоящей связи"
reset; echo C1 > "$T/ep"; put keys_pending C1; put fails 3
hs_age() { echo 10; }; probe_tunnel() { return 0; }
check >/dev/null 2>&1
ok "ключи разосланы с адресом C1" "grep -q 'keys-mail C1' $CALLS"
ok "флаг отложенной рассылки снят" "[[ ! -e $STATE/keys_pending ]]"
ok "счётчик без связи сброшен" "[[ \$(get fails) == 0 ]]"
: > "$CALLS"; check >/dev/null 2>&1
ok "второй проход ключи не шлёт" "! grep -q keys-mail $CALLS"
reset; echo OLD > "$T/ep"; put keys_pending C1
check >/dev/null 2>&1
ok "рассылка на чужой адрес (endpoint другой) отбрасывается, ключи не шлются" "[[ ! -e $STATE/keys_pending ]] && ! grep -q keys-mail $CALLS"
reset; echo C1 > "$T/ep"; put keys_pending C1; MAIL_RC=1
check >/dev/null 2>&1
ok "при сбое рассылки флаг остаётся (повтор в следующую минуту)" "[[ -e $STATE/keys_pending ]]"
MAIL_RC=0

echo "== 5. check(): туннель мёртв, IP сменён вручную в панели"
reset; printf 'M1\n' > "$T/ips"; echo OLD > "$T/ep"
hs_age() { echo 900; }; probe_tunnel() { return 1; }
check >/dev/null 2>&1
ok "туннель переведён на M1" "grep -q 'endpoint M1' $CALLS"
ok "ключи при этом НЕ ушли сразу" "! grep -q keys-mail $CALLS"
ok "рассылка отложена" "[[ \$(get keys_pending) == M1 ]]"

echo "== 6. пороги 2 и 5 минут"
reset; printf 'P1\n' > "$T/ips"; echo P1 > "$T/ep"; : > "$T/routed"
hs_age() { echo 900; }; probe_tunnel() { return 1; }; once() { :; }; put last_reboot 0
check >/dev/null 2>&1
ok "1-я минута: ничего не делает" "! grep -q reboot $CALLS && [[ \$(get fails) == 1 ]]"
FAKE_NOW=1000060; check >/dev/null 2>&1
ok "2-я минута: перезагрузка VPS" "grep -q 'reboot soft' $CALLS"
: > "$CALLS"; put last_reboot "$FAKE_NOW"
for i in 3 4; do FAKE_NOW=$((FAKE_NOW+60)); check >/dev/null 2>&1; done
ok "3-4 минуты: смены IP ещё нет" "! grep -q POST-ip $CALLS"
printf 'Q1\n' > "$T/cands"; rm -f "$T/next"; routed_list Q1; HS=1
FAKE_NOW=$((FAKE_NOW+60)); check >/dev/null 2>&1
ok "5-я минута: пошла смена IP" "grep -q 'POST-ip Q1' $CALLS"

echo "== 6б. аварийный канал включается сам на 3-й минуте без связи"
reset; printf 'P1\n' > "$T/ips"; echo P1 > "$T/ep"; : > "$T/routed"; touch "$T/em.env"
hs_age() { echo 900; }; probe_tunnel() { return 1; }; once() { :; }; put last_reboot 1000000; put last_rotation 1000000; put fails 1
check >/dev/null 2>&1
ok "2-я минута: аварийный канал ещё не включается" "! grep -q emergency-on $CALLS"
check >/dev/null 2>&1
ok "3-я минута: аварийный канал включён сам" "grep -q emergency-on $CALLS"
: > "$CALLS"; check >/dev/null 2>&1
ok "4-я минута: второй раз не включает" "! grep -q emergency-on $CALLS"
reset; printf 'P1\n' > "$T/ips"; echo P1 > "$T/ep"; rm -f "$T/em.env"; put last_reboot 1000000; put last_rotation 1000000; put fails 5
check >/dev/null 2>&1
ok "нет emergency.env - не включает и не падает" "! grep -q emergency-on $CALLS"
reset; printf 'P1\n' > "$T/ips"; echo P1 > "$T/ep"; touch "$T/em.env"; rm -rf "$STATE/mirror"; put last_reboot 1000000; put last_rotation 1000000; put fails 5
check >/dev/null 2>&1
ok "нет копии данных пользователей - не включает" "! grep -q emergency-on $CALLS"
reset; printf 'P1\n' > "$T/ips"; echo P1 > "$T/ep"; touch "$T/em.env"; put last_reboot 1000000; put last_rotation 1000000; put fails 5; TW_NOW=off
check >/dev/null 2>&1
ok "аварийный канал включается и при статусе off в Timeweb" "grep -q emergency-on $CALLS"
echo

echo "== 7. ip_routed по трассам"
unset -f ip_routed; source <(grep -E '^ip_routed\(\)' "$FILE")
traceroute() { cat "$T/trace"; }
timeout() { shift; "$@"; }
printf 'traceroute to X\n 1  192.168.31.1  0.5 ms\n 2  195.170.192.1  1.7 ms\n 3  *\n 4  *\n 5  *\n 6  *\n 7  *\n 8  *\n' > "$T/trace"
ip_routed 1.2.3.4; r1=$?
printf 'traceroute to X\n 1  192.168.31.1  0.5 ms\n 2  195.170.192.1  1.7 ms\n 3  89.207.216.18  2.0 ms\n 4  89.207.217.125  2.9 ms\n 5  94.228.119.212  10.8 ms\n 6  *\n 7  *\n 8  *\n' > "$T/trace"
ip_routed 1.2.3.4; r2=$?
printf 'traceroute to X\n 1  192.168.31.1  0.5 ms\n 2  195.170.192.1  1.7 ms\n 3  89.207.216.18  2.0 ms\n 4  *\n 5  *\n 6  *\n 7  *\n 8  *\n' > "$T/trace"
ip_routed 1.2.3.4; r3=$?
ok "обрыв на 3-м узле (как у 85.234.106.61) = не проходит" "[[ $r1 != 0 ]]"
ok "трасса дошла до 5-го узла (как у 129.101.120.50) = проходит" "[[ $r2 == 0 ]]"
ok "обрыв на 4-м узле = не проходит" "[[ $r3 != 0 ]]"

echo "== 8. живая проверка туннеля: реальное TCP-соединение с портом 22"
unset -f probe_tunnel hs_age alive; source <(sed -n '/^probe_tunnel()/,/^alive()/p' "$FILE")
PROBE_HOST=127.0.0.1; IFACE=lo; PROBE_TIMEOUT=1
python3 -c "
import socket,time,sys
s=socket.socket(); s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
try:
    s.bind(('127.0.0.1',22)); s.listen(5); open('$T/lst','w').write('up'); time.sleep(25)
except Exception as e: open('$T/lst','w').write('err '+str(e))
" &
LP=$!; for _ in 1 2 3 4 5 6 7 8 9 10; do [[ -s $T/lst ]] && break; command sleep 0.3; done
if [[ $(cat "$T/lst") == up ]]; then
  probe_tunnel 1; r_up=$?
  hs_age() { echo 500; }; alive; r_alive=$?
  hs_age() { echo 10; }; alive; r_fresh=$?
  kill $LP 2>/dev/null; wait $LP 2>/dev/null; command sleep 0.5
  s=$(date +%s%N); probe_tunnel 3; r_down=$?; e=$(( ($(date +%s%N)-s)/1000000 ))
  hs_age() { echo 500; }; alive; r_dead=$?
  ok "порт слушает -> probe_tunnel успешен" "[[ $r_up == 0 ]]"
  ok "рукопожатие старое, но сервер отвечает -> alive" "[[ $r_alive == 0 ]]"
  ok "рукопожатие свежее -> alive без проб" "[[ $r_fresh == 0 ]]"
  ok "порт не слушает -> probe_tunnel неуспешен быстро (${e} мс)" "[[ $r_down != 0 && $e -lt 4000 ]]"
  ok "рукопожатие старое и ответа нет -> не alive" "[[ $r_dead != 0 ]]"
else
  echo "  (порт 22 занят в песочнице: $(cat $T/lst); блок пропущен)"; kill $LP 2>/dev/null
fi

echo "== 9. рассылка ключей: resend-all, журнал, повторы, тревога"
cat > "$T/fakeself" <<'FS'
#!/bin/bash
# заглушка vampn: mailsend ИМЯ / mailsend --link ИМЯ / conf ИМЯ; failfirst_ИМЯ - первый вызов неудачный, fail_ИМЯ - всегда
echo "self VAMPN_BASE=${VAMPN_BASE:-} $*" >> "$T/calls"
n=${*: -1}
if [[ -f $T/fail_$n ]]; then exit 1; fi
if [[ -f $T/failfirst_$n ]]; then rm -f "$T/failfirst_$n"; exit 1; fi
exit 0
FS
chmod +x "$T/fakeself"
SELF=$T/fakeself; USERS_CONF=$T/users.conf; VAMPN_USERS=$T/users.conf; MAILLOG=$STATE/mail-status.tsv
em_active() { [[ -n ${EMA:-} ]]; }
mk9() { reset; EMA=; rm -f "$T"/fail_* "$T"/failfirst_* "$T/ep"; mkdir -p "$STATE/mirror/clients"; echo 1.1.1.1 > "$STATE/mirror/endpoint"
        for u in a b c; do touch "$STATE/mirror/clients/$u.env"; done
        printf '# пользователи\na a@x.ru\nb b@x.ru\nc c@x.ru\n' > "$USERS_CONF"; MAILLOG=$STATE/mail-status.tsv; }
jl() { printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$2@x.ru" key "$3" "${4:-}" >> "$STATE/mail-status.tsv"; }

mk9; out=$(resend_all 2>&1); rc=$?
ok "resend-all: все 3 приняты, итог в выводе" "[[ $rc == 0 && \$out == *'ИТОГ: принято 3 из 3'* ]]"
ok "resend-all: письма собираются из копии данных (VAMPN_BASE=mirror)" "[[ \$(grep -c \"self VAMPN_BASE=$STATE/mirror mailsend\" $CALLS) == 3 ]]"
ok "resend-all: комментарий из users.conf не принят за пользователя" "! grep -q 'mailsend #' $CALLS && ! grep -q 'mailsend пользователи' $CALLS"
ok "resend-all: при успехе тревоги нет" "! grep -q NOTIFY $CALLS"

mk9; touch "$T/fail_b"; out=$(resend_all 2>&1); rc=$?
ok "resend-all: неушедший b повторён вторым проходом (2 вызова)" "[[ \$(grep -c 'mailsend b' $CALLS) == 2 ]]"
ok "resend-all: код 1 и список неушедших в итоге" "[[ $rc == 1 && \$out == *'ИТОГ: принято 2 из 3, не ушло: b'* ]]"
ok "resend-all: тревога в Telegram с именем" "grep -q 'NOTIFY рассылка ключей: принято 2 из 3, НЕ ушло: b' $CALLS"
ok "resend-all: удачные не повторялись" "[[ \$(grep -c 'mailsend a' $CALLS) == 1 && \$(grep -c 'mailsend c' $CALLS) == 1 ]]"

mk9; touch "$T/failfirst_b"; out=$(resend_all 2>&1); rc=$?
ok "resend-all: b ушёл со второй попытки - итог 3 из 3, без тревоги" "[[ $rc == 0 && \$out == *'ИТОГ: принято 3 из 3'* ]] && ! grep -q NOTIFY $CALLS"

mk9; echo 2.2.2.2 > "$T/ep"; out=$(resend_all 2>&1); rc=$?
ok "resend-all: адрес копии не совпал с туннелем - письма не шлёт" "[[ $rc != 0 && \$out == *'не совпал'* ]] && ! grep -q 'mailsend' $CALLS"
mk9; EMA=1; out=$(resend_all 2>&1); rc=$?
ok "resend-all: в аварийном режиме отказывается" "[[ $rc != 0 && \$out == *'аварийный'* ]] && ! grep -q 'mailsend' $CALLS"

echo "-- журнал и сторож"
mk9; touch "$T/fail_b"; jl $((FAKE_NOW-5000)) a ok; jl $((FAKE_NOW-700)) b fail "SMTPServerDisconnected: x"; jl $((FAKE_NOW-100)) c fail "timeout"
ok "mail_failed: видит b и c, a не видит" "[[ \$(mail_failed | cut -f1 | tr '\n' ' ') == 'b c ' ]]"
mail_watch
ok "сторож: одно сообщение о новых неушедших (b c)" "[[ \$(grep -c 'NOTIFY письмо с ключом не ушло: b c' $CALLS) == 1 ]]"
ok "сторож: повторяет только b (c свежий), одно письмо за проверку" "[[ \$(grep -c 'mailsend b' $CALLS) == 1 && \$(grep -c 'mailsend c' $CALLS) == 0 ]]"
mail_watch; mail_watch
ok "сторож: повторы b считаются, сообщение не дублируется" "[[ \$(get mail_retry_b) == 3 ]] && [[ \$(grep -c 'NOTIFY письмо с ключом не ушло' $CALLS) == 1 ]]"
mail_watch; mail_watch
ok "сторож: после 3 повторов сдаётся и пишет один раз" "[[ \$(grep -c 'mailsend b' $CALLS) == 3 && \$(grep -c 'не ушёл и после 3 повторов' $CALLS) == 1 ]]"
jl $((FAKE_NOW+1)) b ok; jl $((FAKE_NOW+1)) c ok; mail_watch
ok "когда всё ушло, служебные метки сброшены" "[[ ! -e $STATE/mail_alerted && ! -e $STATE/mail_retry_b && ! -e $STATE/mail_gaveup_b ]]"

mk9; jl $((FAKE_NOW-900)) b fail "x"; EMA=1; mail_watch
ok "аварийный режим: сторож сообщает, но не шлёт ключи основного сервера" "grep -q 'NOTIFY письмо с ключом не ушло: b' $CALLS && ! grep -q 'mailsend' $CALLS"
mk9; jl $((FAKE_NOW-900)) b fail "x"; echo 3.3.3.3 > "$T/ep"; mail_watch
ok "адрес копии не совпал с туннелем: сторож сообщает, но не шлёт" "grep -q 'NOTIFY' $CALLS && ! grep -q 'mailsend' $CALLS"
mk9; jl $((FAKE_NOW-900)) b fail "x"; touch "$T/fail_b"; mail_watch; jl $((FAKE_NOW-1)) b fail "x"; mail_watch
ok "повтор не раньше чем через 10 минут после последней неудачи" "[[ \$(grep -c 'mailsend b' $CALLS) == 1 ]]"

echo "-- vampn mailstatus"
mk9; jl $((FAKE_NOW-60)) a ok; jl $((FAKE_NOW-60)) b fail "SMTPRecipientsRefused: no such user"
out=$(mailstatus); rc=$?
ok "mailstatus: a принято, b НЕ УШЛО с причиной, c нет записи" "[[ \$out == *'принято почтовым сервером'* && \$out == *'НЕ УШЛО: SMTPRecipientsRefused: no such user'* && \$out == *'нет записи'* ]]"
ok "mailstatus: честная оговорка про спам и приложение" "[[ \$out == *'не спам ли'* && \$out == *'в приложении'* ]]"
ok "mailstatus: код 1, пока есть неушедшие" "[[ $rc == 1 ]]"

echo "-- link/keyconf из копии данных"
mk9; : > "$CALLS"
out=$(key_local link a); rc=$?
ok "key_local link: берёт ссылку из копии" "[[ $rc == 0 ]] && grep -q 'self VAMPN_BASE=.*mirror mailsend --link a' $CALLS"
: > "$CALLS"; key_local conf b; rc=$?
ok "key_local conf: берёт .conf из копии" "[[ $rc == 0 ]] && grep -q 'self VAMPN_BASE=.*mirror conf b' $CALLS"
echo 9.9.9.9 > "$T/ep"; : > "$CALLS"; key_local link a; rc=$?
ok "адрес копии не совпал: возвращает 1 (ссылку возьмут у VPS)" "[[ $rc == 1 ]] && ! grep -q self $CALLS"
rm -f "$T/ep"; (key_local link 'bad name' >/dev/null 2>&1); rc=$?
ok "плохое имя отвергается" "[[ $rc != 0 ]]"
(key_local link nobody >/dev/null 2>&1); rc=$?
ok "нет такого пользователя в копии: возвращает 1" "[[ $rc == 1 ]]"

echo "== 10. почтовая часть (Python): повторы SMTP и журнал"
awk "/<<'PY' \|\| true/{f=1;next} /^PY\$/{f=0} f" "$FILE" > "$T/mail.py"
cat > "$T/pytest.py" <<'PYT'
import os, sys, smtplib, time, json
T = os.environ['T']
os.environ.update(VAMPN_SELF='/bin/false', VAMPN_BASE=T + '/base', VAMPN_STATE=T + '/pystate')
os.makedirs(T + '/base/clients', exist_ok=True)
src = open(T + '/mail.py').read().rsplit('\nsys.exit(main', 1)[0]
ns = {}
exec(compile(src, 'mail.py', 'exec'), ns)
res = []
def chk(name, cond): res.append(('OK' if cond else 'FAIL') + ' ' + name)
sleeps = []
ns['time'].sleep = lambda s: sleeps.append(s)
LOG = ns['MAIL_LOG']
def lines():
    try: return [l.split('\t') for l in open(LOG, encoding='utf-8').read().splitlines()]
    except FileNotFoundError: return []
def msg(user=None, to='a@x.ru'):
    m = ns['base_msg'](to, 'тема')
    if user: m['X-Vampn-User'] = user
    m.set_content('x'); return m
def reset():
    sleeps.clear()
    try: os.remove(LOG)
    except FileNotFoundError: pass

# 1. два временных сбоя, на третьей попытке ушло
calls = []
def flaky(m):
    calls.append(1)
    if len(calls) < 3: raise OSError('Connection reset')
ns['_smtp_once'] = flaky
reset(); ns['smtp_deliver'](msg('alice'))
chk('временные сбои: 3 попытки, паузы 5 и 20 с', len(calls) == 3 and sleeps == [5, 20])
chk('временные сбои: в журнале одна строка ok', [l[4] for l in lines()] == ['ok'])
# 2. всё время сбой
calls.clear()
def dead(m):
    calls.append(1); raise smtplib.SMTPServerDisconnected('Connection unexpectedly closed')
ns['_smtp_once'] = dead
reset(); raised = False
try: ns['smtp_deliver'](msg('bob'))
except Exception: raised = True
L = lines()
chk('постоянный сбой: ровно 3 попытки и ошибка наружу', raised and len(calls) == 3)
chk('постоянный сбой: журнал fail с именем, адресом и причиной', len(L) == 1 and L[0][1:5] == ['bob', 'a@x.ru', 'key', 'fail'] and 'SMTPServerDisconnected' in L[0][5])
# 3. неверный пароль - без повторов
calls.clear()
def badauth(m):
    calls.append(1); raise smtplib.SMTPAuthenticationError(535, b'bad creds')
ns['_smtp_once'] = badauth
reset(); raised = False
try: ns['smtp_deliver'](msg('carol'))
except Exception: raised = True
chk('неверный пароль: одна попытка, без пауз', raised and len(calls) == 1 and sleeps == [])
chk('неверный пароль: fail в журнале', [l[4] for l in lines()] == ['fail'])
# 4. адрес отвергнут - без повторов
calls.clear()
def norcpt(m):
    calls.append(1); raise smtplib.SMTPRecipientsRefused({'a@x.ru': (550, b'no such user')})
ns['_smtp_once'] = norcpt
reset()
try: ns['smtp_deliver'](msg('dan'))
except Exception: pass
chk('адрес отвергнут: одна попытка', len(calls) == 1 and [l[4] for l in lines()] == ['fail'])
# 5. вид письма: ключ и обычное
ns['_smtp_once'] = lambda m: None
reset(); ns['smtp_deliver'](msg('eve', 'e@x.ru')); ns['smtp_deliver'](msg(None, 'boss@x.ru'))
L = lines()
chk('вид записи: письмо с ключом = key, без имени = notice', L[0][1:4] == ['eve', 'e@x.ru', 'key'] and L[1][1:4] == ['', 'boss@x.ru', 'notice'])
# 6. подробности: без табуляций и переносов, не длиннее 200
def noisy(m): raise smtplib.SMTPServerDisconnected('a\tb\nc ' + 'x' * 500)
ns['_smtp_once'] = noisy
reset()
try: ns['smtp_deliver'](msg('fay'))
except Exception: pass
L = lines()
chk('подробности: одна строка из 6 полей, не длиннее 200', len(L) == 1 and len(L[0]) == 6 and len(L[0][5]) <= 200)
# 7. журнал не растёт бесконечно
reset()
with open(LOG, 'w', encoding='utf-8') as f:
    f.write(('1\tz\tz@x.ru\tkey\tok\t' + 'y' * 100 + '\n') * 5000)
ns['journal'](msg('last'), 'ok')
L = lines()
chk('журнал усекается и новая запись в конце', len(L) <= 1501 and L[-1][1] == 'last')
# 8. deliver(): ok пишется, если письмо принято; дубль не пишется
ns['_smtp_once'] = lambda m: None
ns['mark_sent'] = lambda m: None; ns['notify_app'] = lambda m: None
reset()
r = ns['deliver'](msg('gus'))
chk('deliver: sent и запись ok', r == 'sent' and [l[4] for l in lines()] == ['ok'])
ns['already_sent'] = lambda m: True
reset(); r = ns['deliver'](msg('gus'))
chk('deliver: дубль не отправляется и не пишется в журнал', r == 'dup' and lines() == [])
# 9. запись журнала недоступна - письму не мешает
ns['MAIL_LOG'] = '/proc/nonexistent/x'; ns['STATE_DIR'] = '/proc/nonexistent'
ns['already_sent'] = lambda m: False
try: ns['smtp_deliver'](msg('hal')); fine = True
except Exception: fine = False
chk('журнал недоступен: письмо всё равно уходит', fine)
print('\n'.join(res))
PYT
pyout=$(T=$T python3 -I "$T/pytest.py" 2>&1)
while IFS= read -r l; do
  case $l in
    "OK "*)   ok "${l#OK }" "true" ;;
    "FAIL "*) ok "${l#FAIL }" "false" ;;
    "") ;;
    *)        echo "  py: $l" ;;
  esac
done <<<"$pyout"
ok "Python-тесты отработали целиком (9 проверок + 2)" "[[ \$(grep -c '^OK \|^FAIL ' <<<\"\$pyout\") -ge 11 ]]"
echo "-- журнал, записанный Python, читает bash"
rm -f "$STATE/mail-status.tsv"; rm -rf "$T/pystate"
cat > "$T/pyj.py" <<'PYT'
import os, sys, smtplib
T = os.environ['T']
os.environ.update(VAMPN_SELF='/bin/false', VAMPN_BASE=T + '/base', VAMPN_STATE=os.environ['ST'])
src = open(T + '/mail.py').read().rsplit('\nsys.exit(main', 1)[0]
ns = {}; exec(compile(src, 'mail.py', 'exec'), ns)
m = ns['base_msg']('zed@x.ru', 's'); m['X-Vampn-User'] = 'zed'; m.set_content('x')
ns['journal'](m, 'fail', 'SMTPServerDisconnected: boom')
PYT
T=$T ST=$STATE python3 -I "$T/pyj.py"
ok "bash читает запись Python: zed в списке неушедших" "[[ \$(mail_failed | cut -f1) == zed ]]"

echo "== 7в. get(): пустой файл состояния читается как значение по умолчанию"
reset; : > "$STATE/x_empty"; printf '\n' > "$STATE/x_nl"; echo 5 > "$STATE/x_val"; echo "два слова" > "$STATE/x_txt"
ok "get: файла нет - значение по умолчанию (0 или заданное)" "[[ \$(get x_none) == 0 && \$(get x_none none) == none ]]"
ok "get: пустой файл (0 байт) - значение по умолчанию" "[[ \$(get x_empty) == 0 && \$(get x_empty none) == none ]]"
ok "get: файл из одного перевода строки - значение по умолчанию" "[[ \$(get x_nl 7) == 7 ]]"
ok "get: обычное значение читается как раньше" "[[ \$(get x_val) == 5 && \$(get x_txt) == 'два слова' ]]"
ok "get: арифметика с пустым файлом не падает (как было в строке про deploy_try_em)" "(( 1000 - \$(get x_empty 0) >= 600 )) 2>/dev/null"

echo "== 8. раскатка скрипта: аварийный сервер и активный VPN-сервер"
srv_ssh() { echo "srv_ssh $*" >> "$CALLS"; cat > /dev/null; return "${SRV_RC:-0}"; }
em_ssh() { echo "em_ssh $*" >> "$CALLS"; cat > /dev/null; return "${EM_RC:-0}"; }
alive() { return "${ALIVE_RC:-0}"; }
SSH_SRV=(srv_ssh); SELF=$T/self.sh; echo 'EM_HOST=203.0.113.5' > "$EM_ENV"
H() { sha256sum "$SELF" | cut -c1-16; }
printf '#!/bin/bash\necho v1\n' > "$SELF"
reset; ALIVE_RC=0; EM_RC=0; SRV_RC=0
real_deploy_scripts
ok "новый скрипт ушёл и на аварийный сервер, и на сервер (по ключу users, команда selfupdate)" "grep -q 'em_ssh selfupdate' $CALLS && grep -q 'srv_ssh .*users.key root@10.77.0.1 selfupdate' $CALLS"
ok "запомнено, что у обоих уже такой" "[[ \$(get deployed_em) == \$(H) && \$(get deployed_srv_1) == \$(H) ]]"
: > "$CALLS"; real_deploy_scripts
ok "тот же скрипт повторно не отправляется" "! grep -q 'em_ssh\|srv_ssh' $CALLS"
real_deploy_scripts force
ok "vampn deploy (force) отправляет заново обоим" "grep -q em_ssh $CALLS && grep -q srv_ssh $CALLS"
printf '#!/bin/bash\necho v2\n' > "$SELF"; : > "$CALLS"; EM_RC=1; FAKE_NOW=1000100; put deploy_try_em 0; put deploy_try_srv 0
real_deploy_scripts
ok "скрипт изменился: сервер принял, аварийный нет - запись в журнале, метка не поставлена" "grep -q srv_ssh $CALLS && grep -q 'LOG аварийный сервер: скрипт не обновлён' $CALLS && [[ \$(get deployed_em) != \$(H) && \$(get deployed_srv_1) == \$(H) ]]"
: > "$CALLS"; FAKE_NOW=1000200; real_deploy_scripts
ok "неудачную отправку на аварийный сервер не повторяет раньше чем через 10 минут" "! grep -q em_ssh $CALLS"
FAKE_NOW=1000800; EM_RC=0; real_deploy_scripts
ok "через 10 минут повторяет, аварийный сервер принимает" "grep -q em_ssh $CALLS && [[ \$(get deployed_em) == \$(H) ]]"
printf '#!/bin/bash\necho v3\n' > "$SELF"; reset; ALIVE_RC=1; : > "$CALLS"; real_deploy_scripts
ok "туннель мёртв: на VPN-сервер не отправляет, на аварийный сервер отправляет" "! grep -q srv_ssh $CALLS && grep -q em_ssh $CALLS"
reset; ALIVE_RC=0; put active_target 2; put deployed_srv_1 "$(H)"; real_deploy_scripts
ok "активный сервер 2: его скрипт считается отдельно от основного" "grep -q srv_ssh $CALLS && [[ \$(get deployed_srv_2) == \$(H) ]]"
reset; rm -f "$EM_ENV"; real_deploy_scripts
ok "нет настроек аварийного сервера: он пропускается" "! grep -q em_ssh $CALLS && grep -q srv_ssh $CALLS"
reset; echo 'EM_HOST=203.0.113.5' > "$EM_ENV"; SRV_RC=1; real_deploy_scripts
ok "сервер не принял: в журнале, метка не ставится" "grep -q 'LOG VPN-сервер (основной): скрипт не обновлён' $CALLS && [[ \$(get deployed_srv_1 none) == none ]]"
reset; echo 'EM_HOST=203.0.113.5' > "$EM_ENV"; ALIVE_RC=0; EM_RC=0; SRV_RC=0; : > "$STATE/deploy_try_em"; : > "$STATE/deploy_try_srv"; : > "$CALLS"
real_deploy_scripts 2> "$T/dserr"
ok "пустые deploy_try_em и deploy_try_srv (оборванная запись): без ошибки bash, скрипт уходит на оба сервера" "[[ ! -s $T/dserr ]] && grep -q em_ssh $CALLS && grep -q srv_ssh $CALLS && [[ \$(get deployed_em) == \$(H) ]]"

echo "== 8б. selfupdate на сервере: ставит только целый скрипт"
eval "$(sed -n '/^selfupdate_main()/,/^}/p' "$FILE")"
mkdir -p "$T/inst"; export VAMPN_INSTALL=$T/inst/vampn
printf '#!/bin/bash\necho old\n' > "$VAMPN_INSTALL"; chmod 755 "$VAMPN_INSTALL"
good=$'#!/bin/bash\nSELF=/usr/local/sbin/vampn\nexit 0'
out=$( (selfupdate_main <<<"$good") 2>&1 ); rc=$?
ok "целый скрипт ставится" "[[ $rc == 0 && \$out == ok* && \$(cat $VAMPN_INSTALL) == \$good ]]"
ok "старый остался как .prev, права исполняемые" "grep -q 'echo old' $VAMPN_INSTALL.prev && [[ -x $VAMPN_INSTALL ]]"
for bad in $'echo без shebang\n' $'#!/bin/bash\necho чужой скрипт\n' $'#!/bin/bash\nSELF=/usr/local/sbin/vampn\nif then\n' $'#!/bin/bash\nSELF=/usr/local/sbin/vampn\nexit 1\n'; do
  out=$( (selfupdate_main <<<"$bad") 2>&1 ); rc=$?
  ok "негодный скрипт не ставится: $(head -c 28 <<<"$bad" | tr '\n' ' ')" "[[ $rc != 0 && \$(cat $VAMPN_INSTALL) == \$good && -z \$(ls -A $T/inst | grep '^\.vampn-new') ]]"
done
unset VAMPN_INSTALL

echo "== 11. самолечение VPN-сервера: сеть, службы, закрепление адреса"
eval "$(sed -n '/^SRV_AWG_CONF=/,/^srv_status()/p' "$FILE" | sed '$d')"   # константы и srv_heal_*, без srv_status
eval "$(sed -n '/^srv_inet_ok()/p;/^srv_dhcp_ip()/p' "$FILE")"
srv_log() { echo "SLOG $*" >> "$CALLS"; }
SRV_AWG_CONF=$T/awg0.conf; printf '[Interface]\nListenPort = 49029\n' > "$SRV_AWG_CONF"
PIN_FILE=$T/60-pin.yaml; NOPIN_FILE=$T/no-pin
# среда сервера: IFADDRS - адреса eth0 (DHCP-адрес первый), остальное - флаги
ip() { case "$*" in
    "link show eth0") [[ ${ETH_UP:-1} == 1 ]] && echo "2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500" || echo "2: eth0: <BROADCAST,MULTICAST> mtu 1500 state DOWN" ;;
    "link show awg0") [[ ${AWG:-up} == missing ]] && return 1; [[ ${AWG:-up} == up ]] && echo "5: awg0: <POINTOPOINT,NOARP,UP,LOWER_UP>" || echo "5: awg0: <POINTOPOINT,NOARP> state DOWN" ;;
    "-4 -o addr show dev eth0 scope global dynamic") head -1 "$T/ifaddrs" 2>/dev/null | awk '{print "2: eth0 inet " $1 "/24 scope global dynamic"}' ;;
    "-4 -o addr show dev eth0 scope global") awk '{print "2: eth0 inet " $1 "/24 scope global"}' "$T/ifaddrs" 2>/dev/null ;;
    "-4 route show default") [[ ${ROUTE:-1} == 1 ]] && echo "default via 129.101.120.1 dev eth0" ;;
    "link set eth0 up") echo "ip link-up eth0" >> "$CALLS" ;;
    *) echo "ip? $*" >> "$CALLS" ;;
  esac; }
curl() { case "$*" in
    *"-o /dev/null"*) return "${INET_RC:-0}" ;;
    *) [[ -n ${PUB:-} ]] && echo "$PUB" || return 22 ;;
  esac; }
systemctl() { echo "systemctl $*" >> "$CALLS"
  case "$*" in
    "is-active --quiet systemd-networkd") return "${NETD_RC:-0}" ;;
    "is-enabled --quiet ssh") return 0 ;;
    "is-active --quiet ssh") return "${SSH_RC:-0}" ;;
  esac; return 0; }
networkctl() { echo "networkctl $*" >> "$CALLS"; }
ss() { [[ ${LISTEN:-1} == 1 ]] && echo "UNCONN 0 0 0.0.0.0:49029 0.0.0.0:*"; }
nft() { case "$*" in
    "list table inet filter") return "${NFT_RC:-0}" ;;
    "list chain inet filter input") [[ ${NFT_RULE:-1} == 1 ]] && echo "udp dport 49029 accept" ;;
  esac; return 0; }
sysctl() { case "$*" in "-n net.ipv4.ip_forward") echo "${FWD:-1}" ;; *) echo "sysctl $*" >> "$CALLS" ;; esac; }
netplan() { echo "netplan $*" >> "$CALLS"
  [[ $1 == apply ]] && { [[ ${NETPLAN_RC:-0} != 0 ]] && return 1; [[ -f $PIN_FILE ]] && { p=$(grep -Eo '[0-9]{1,3}(\.[0-9]{1,3}){3}' "$PIN_FILE"); grep -qx "$p" "$T/ifaddrs" || echo "$p" >> "$T/ifaddrs"; }
    [[ ! -f $PIN_FILE ]] && sed -i '2,$d' "$T/ifaddrs"; }   # убрали закрепку - остаётся только DHCP-адрес
  [[ $1 == generate ]] && return "${NETPLAN_GEN_RC:-0}"; return 0; }
env11() { reset; rm -f "$PIN_FILE" "$NOPIN_FILE"; echo 129.101.120.50 > "$T/ifaddrs"
  unset ETH_UP AWG ROUTE INET_RC PUB NETD_RC SSH_RC LISTEN NFT_RC NFT_RULE FWD NETPLAN_RC NETPLAN_GEN_RC; }

env11; srv_heal_services; srv_heal_network
ok "всё в порядке: ни одного действия, ни одной записи в журнал" "! grep -qE 'SLOG|restart|systemctl start|reconfigure|sysctl|netplan|link-up' $CALLS"

env11; AWG=down; srv_heal_services
ok "awg0 есть, но не UP: перезапускается" "grep -q 'systemctl restart awg-quick@awg0' $CALLS && grep -q 'SLOG awg0 не поднят' $CALLS"
: > "$CALLS"; srv_heal_services
ok "через минуту повторно не перезапускает (защита 5 минут)" "! grep -q 'restart' $CALLS"
FAKE_NOW=$((FAKE_NOW+301)); srv_heal_services
ok "через 5 минут - снова" "grep -q 'systemctl restart awg-quick@awg0' $CALLS"

env11; AWG=missing; srv_heal_services
ok "awg0 нет вовсе: поднимается" "grep -q 'SLOG awg0 нет' $CALLS && grep -q 'restart awg-quick@awg0' $CALLS"
env11; LISTEN=0; srv_heal_services
ok "порт VPN не слушается: awg0 перезапускается" "grep -q 'SLOG порт 49029 не слушается' $CALLS && grep -q 'restart awg-quick@awg0' $CALLS"
env11; NFT_RULE=0; srv_heal_services
ok "в фильтре нет правила для порта: nftables перезагружается" "grep -q 'в фильтре нет правила' $CALLS && grep -q 'systemctl restart nftables' $CALLS"
env11; NFT_RC=1; srv_heal_services
ok "nftables не загружен: загружается" "grep -q 'SLOG nftables не загружен' $CALLS && grep -q 'systemctl restart nftables' $CALLS"
env11; FWD=0; srv_heal_services
ok "ip_forward выключен: включается" "grep -q 'sysctl -qw net.ipv4.ip_forward=1' $CALLS"
env11; SSH_RC=3; srv_heal_services
ok "sshd лёг: запускается" "grep -q 'systemctl start ssh' $CALLS"

env11; ETH_UP=0; srv_heal_network
ok "eth0 лёг: поднимается" "grep -q 'ip link-up eth0' $CALLS"
env11; NETD_RC=3; srv_heal_network
ok "networkd не запущен: запускается" "grep -q 'systemctl start systemd-networkd' $CALLS"
env11; : > "$T/ifaddrs"; srv_heal_network
ok "нет IPv4 на eth0: переподключение сразу, не через 3 минуты" "grep -q 'networkctl reconfigure eth0' $CALLS && grep -q 'на eth0 нет IPv4' $CALLS"
: > "$CALLS"; srv_heal_network
ok "через минуту переподключение не повторяется (защита 2 минуты)" "! grep -q 'на eth0 нет IPv4' $CALLS"
env11; ROUTE=0; srv_heal_network
ok "нет маршрута по умолчанию: переподключение" "grep -q 'networkctl reconfigure eth0' $CALLS"
env11; INET_RC=1; srv_heal_network; srv_heal_network
ok "интернета нет 2 минуты: пока только счёт" "[[ \$(get net_fails) == 2 ]] && ! grep -q 'networkctl' $CALLS"
srv_heal_network
ok "3-я минута без интернета: переподключение eth0 (как раньше)" "grep -q 'SLOG переподключаю eth0' $CALLS"

echo "-- homeserv сообщил адрес, который Timeweb не отдал по DHCP"
expect_now() { put expect_ip "$1 $(now)"; }
env11; srv_pin_expected
ok "сообщений нет: ничего не делает" "! grep -q netplan $CALLS"
env11; expect_now 82.97.246.204; srv_pin_expected
ok "адреса нет на eth0: закреплён, netplan применён, адрес появился" "grep -q 'netplan apply' $CALLS && grep -q 'адрес 82.97.246.204 закреплён' $CALLS && [[ \$(srv_pinned_ip) == 82.97.246.204 ]] && srv_ifaces_ipv4 | grep -qx 82.97.246.204"
ok "для ключей берётся сообщённый адрес, а не устаревший DHCP" "[[ \$(srv_effective_ip) == 82.97.246.204 && \$(srv_dhcp_ip) == 129.101.120.50 ]]"
: > "$CALLS"; srv_pin_expected
ok "дальше тихо: адрес уже на интерфейсе" "! grep -q 'netplan' $CALLS && ! grep -q SLOG $CALLS"
FAKE_NOW=$((FAKE_NOW+901))
ok "сообщению больше 15 минут: для ключей снова DHCP-адрес (не верим старому)" "[[ \$(srv_effective_ip) == 129.101.120.50 ]]"
env11; expect_now 129.101.120.50; srv_pin_expected
ok "сообщённый адрес и так приходит по DHCP: ничего не делает" "[[ ! -e $PIN_FILE ]] && ! grep -q netplan $CALLS && [[ \$(srv_effective_ip) == 129.101.120.50 ]]"
env11; put expect_ip "82.97.246.204 $((FAKE_NOW-901))"; srv_pin_expected
ok "устаревшее сообщение (старше 15 минут) не закрепляется" "[[ ! -e $PIN_FILE ]] && ! grep -q netplan $CALLS"
env11; expect_now 82.97.246.204; touch "$NOPIN_FILE"; srv_pin_expected
ok "файл no-pin запрещает закрепление" "[[ ! -e $PIN_FILE ]]"
env11; expect_now 82.97.246.204; NETPLAN_RC=1; srv_pin_expected
ok "netplan не применился: закрепка не остаётся, в журнале причина" "[[ ! -e $PIN_FILE ]] && grep -q 'закрепить адрес 82.97.246.204 не вышло' $CALLS"
: > "$CALLS"; srv_pin_expected
ok "повтор не чаще раза в 2 минуты" "! grep -q 'закрепляю' $CALLS"
env11; out=$( (srv_expect_ip 82.97.246.204) 2>&1 ); rc=$?
ok "команда expectip: принимает, записывает с меткой времени и сразу закрепляет" "[[ $rc == 0 && \$out == 'ok 82.97.246.204' && \$(srv_expect) == \"82.97.246.204 \$(now)\" && \$(srv_pinned_ip) == 82.97.246.204 ]]"
for bad in "" "abc" "82.97.246" "82.97.246.204; rm -rf /" "10.0.0.5" "192.168.1.1" "100.64.1.1" "172.20.0.1" "127.0.0.1"; do
  env11; out=$( (srv_expect_ip "$bad") 2>&1 ); rc=$?
  ok "expectip отвергает «$bad»" "[[ $rc != 0 && ! -e $PIN_FILE && \$(srv_expect) == 'none 0' ]]"
done

echo "== 12. homeserv сообщает серверу его адрес"
ip_routed() { grep -qx "$1" "$T/routed"; }; SRV_RC=0; REMOTE_RC=0; ANN_RC=0   # заглушки раздела 1 (раздел 7 подставлял настоящую ip_routed)
reset; printf '9.9.9.9\n' > "$T/ips"
push_expect
ok "активному серверу уходит его адрес из Timeweb" "grep -q 'remote expectip 9.9.9.9' $CALLS && [[ \$(get expect_pushed) == '9.9.9.9 1000000' ]]"
: > "$CALLS"; FAKE_NOW=$((FAKE_NOW+60)); push_expect
ok "тот же адрес повторно не шлётся раньше чем через 5 минут" "! grep -q 'remote expectip' $CALLS"
FAKE_NOW=$((FAKE_NOW+250)); push_expect
ok "через 5 минут - обновляет (серверу он верен 15 минут)" "grep -q 'remote expectip 9.9.9.9' $CALLS"
: > "$CALLS"; printf '8.8.8.8\n' > "$T/ips"; push_expect
ok "адрес в Timeweb поменялся - шлётся сразу" "grep -q 'remote expectip 8.8.8.8' $CALLS"
: > "$CALLS"; REMOTE_RC=1; FAKE_NOW=$((FAKE_NOW+400)); push_expect; rc=$?
ok "сервер не принял - метка не обновляется, вернулась 1, повтор в следующую минуту" "[[ $rc == 1 && \$(get expect_pushed) != *\" \$FAKE_NOW\" ]]"
REMOTE_RC=0
echo "-- перед удалением старого IP новый сообщается серверу"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'A1\n' > "$T/cands"; HS=1; routed_list A1
attempt 1 >/dev/null 2>&1
ok "активный сервер: адрес A1 сообщён ДО удаления старого IP" "grep -q 'announce 9.9.9.9 A1' $CALLS && [[ \$(grep -n 'announce' $CALLS | cut -d: -f1) -lt \$(grep -n 'DELETE-ip 9.9.9.9' $CALLS | cut -d: -f1) ]]"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'A1\n' > "$T/cands"; HS=1; routed_list A1; ANN_RC=1
attempt 1 >/dev/null 2>&1; rc=$?
ok "сообщить не вышло - попытка всё равно идёт дальше (сервер получит адрес по DHCP)" "[[ $rc == 0 ]] && grep -q 'DELETE-ip 9.9.9.9' $CALLS"
ANN_RC=0
alive() { return "${ALIVE_RC:-0}"; }
remote() { echo "remote $1" >> "$CALLS"; return "${REMOTE_RC:-0}"; }
SSH_SRV=(srv_ssh); srv_ssh() { echo "srv_ssh $*" >> "$CALLS"; return "${SRV_RC:-0}"; }
reset; put active_target 1; n=1; ALIVE_RC=0; real_announce_ip 9.9.9.9 A1
ok "активный: через туннель, командой expectip" "grep -q 'remote expectip A1' $CALLS && grep -q 'LOG \[основной\] серверу сообщён новый адрес A1 (через туннель)' $CALLS"
reset; put active_target 1; n=1; ALIVE_RC=1; real_announce_ip 9.9.9.9 A1; rc=$?
ok "активный, туннель мёртв: не вышло, в журнале причина" "[[ $rc == 1 ]] && ! grep -q 'remote expectip' $CALLS && grep -q 'сообщить не вышло' $CALLS"
reset; put active_target 1; n=2; TSUF=_2; real_announce_ip 8.8.8.8 Y1; rc=$?; TSUF=""
ok "неактивный: напрямую на старый адрес, HostKeyAlias как у туннельного адреса" "[[ $rc == 0 ]] && grep -q 'srv_ssh .*-o HostKeyAlias=10.77.0.1 .*root@8.8.8.8 expectip Y1' $CALLS && ! grep -q 'remote expectip' $CALLS"
reset; put active_target 1; n=2; SRV_RC=255; real_announce_ip 8.8.8.8 Y1; rc=$?; SRV_RC=0
ok "неактивный, порт 22 закрыт: не вышло, без паники" "[[ $rc == 1 ]] && grep -q 'сообщить не вышло' $CALLS"
reset; put active_target 1; n=2; real_announce_ip "" Y1; rc=$?
ok "неактивный без старого адреса: слать некуда, не вышло" "[[ $rc == 1 ]] && ! grep -q 'srv_ssh' $CALLS"
echo "== 13. туннель не уезжает на сервер, который написал первым; свой отпечаток у каждого сервера; unpin"
eval "$(sed -n '/^tun_keep_endpoint()/,/^}/p' "$FILE")"
eval "$(sed -n '/^srv_ssh_init()/,/^}/p' "$FILE")"
eval "$(sed -n '/^srv_unpin()/,/^}/p' "$FILE")"
awg() { case "$*" in "show lo endpoints") [[ -n ${RT_EP:-} ]] && printf 'PK\t%s\n' "$RT_EP" ;; "show lo peers") echo PK ;; set*) echo "awg $*" >> "$CALLS" ;; esac; }
reset; RT_EP=72.56.116.188:49029; tun_keep_endpoint
ok "пир уехал на другой сервер: возвращён на заданный адрес (в конфиге), запись в журнале" "grep -q 'awg set lo peer PK endpoint 9.9.9.9:49029' $CALLS && grep -q 'LOG туннель уехал на 72.56.116.188' $CALLS"
reset; RT_EP=9.9.9.9:49029; tun_keep_endpoint
ok "пир там, где велено: ничего не делает" "! grep -q 'awg set' $CALLS"
reset; RT_EP=""; tun_keep_endpoint
ok "у пира нет адреса (ещё не было связи): ничего не делает" "! grep -q 'awg set' $CALLS"

VAMPN_ETC=$T/etc; mkdir -p "$VAMPN_ETC"; echo mirror > "$VAMPN_ETC/mirror.known_hosts"
TARGET=1; srv_ssh_init
ok "нет своего файла отпечатков: общий mirror.known_hosts, как раньше" "[[ \"\${SSH_SRV[*]}\" == *\"UserKnownHostsFile=$VAMPN_ETC/mirror.known_hosts\"* ]]"
echo main > "$VAMPN_ETC/known_hosts_1"; echo spare > "$VAMPN_ETC/known_hosts_2"
TARGET=1; srv_ssh_init
ok "основной: свой файл отпечатков" "[[ \"\${SSH_SRV[*]}\" == *\"UserKnownHostsFile=$VAMPN_ETC/known_hosts_1\"* ]]"
TARGET=2; srv_ssh_init
ok "запасной: свой файл отпечатков" "[[ \"\${SSH_SRV[*]}\" == *\"UserKnownHostsFile=$VAMPN_ETC/known_hosts_2\"* ]]"
ok "ключи ssh остаются прежними (только ключ users, без паролей и чужих ключей)" "[[ \"\${SSH_SRV[*]}\" == *'IdentitiesOnly=yes'* && \"\${SSH_SRV[*]}\" == *'BatchMode=yes'* ]]"
TARGET=1; unset VAMPN_ETC

echo "-- unpin: сервер получил чужой адрес"
env11; BASE=$T/base; CL=$BASE/clients; mkdir -p "$CL"; echo 82.97.246.204 > "$BASE/endpoint"; ENDPOINT_IP=82.97.246.204
touch "$CL/ann.env" "$CL/bob.env"; : > "$BASE/mail_pending"; put expect_ip "82.97.246.204 $(now)"
printf 'network:\n  addresses:\n    - 82.97.246.204/32\n' > "$PIN_FILE"; echo 82.97.246.204 >> "$T/ifaddrs"
render() { echo "render $1" >> "$CALLS"; }
out=$( (srv_unpin) 2>&1 )
ok "закрепление и сообщение об адресе сняты, рассылка отменена" "[[ ! -e $PIN_FILE && ! -e $STATE/expect_ip && ! -e $BASE/mail_pending ]] && grep -q 'netplan apply' $CALLS"
ok "адрес сервера возвращён из DHCP, конфиги пользователей пересобраны (письма не рассылаются)" "[[ \$(cat $BASE/endpoint) == 129.101.120.50 ]] && grep -q 'render ann' $CALLS && grep -q 'render bob' $CALLS && [[ \$out == 'ok 129.101.120.50' ]]"
echo "== 14. ячейки: настройки, адреса туннеля, список пользователей ячейки"
cd_=$T/cell; mkdir -p "$cd_/etc/cells" "$cd_/awg"
printf 'CELL_NET=10.77.4\nCELL_NAME=vampn_2\nCELL_LIMIT=1000\n' > "$cd_/etc/cells/2.env"; : > "$cd_/awg/vampn2.conf"; : > "$cd_/awg/vampn.conf"
hdr() { # переменные шапки скрипта при VAMPN_CELL=$1
  VAMPN_CELL=$1 VAMPN_ETC=$cd_/etc VAMPN_AWG_DIR=$cd_/awg VAMPN_CELLS_STATE=$cd_/st bash -c "
    FILE=$FILE; a=\$(grep -n '^set -uo pipefail' \$FILE | head -1 | cut -d: -f1); b=\$(grep -n '^now() ' \$FILE | head -1 | cut -d: -f1)
    sed -n \"\${a},\$((b-1))p\" \$FILE > $cd_/hdr.sh; sed -i 's|^SELF=/usr/local/sbin/vampn|SELF=/usr/local/sbin/vampn; STATE=$cd_/st1|' $cd_/hdr.sh
    sed -i 's|^STATE=/var/lib/vampn\$|STATE=$cd_/st1|' $cd_/hdr.sh
    . $cd_/hdr.sh; echo \"\$CELL \$TUN_IFACE \$SRV_TIP \$HOME_TIP \$STATE \$ROLE \$CELL_NAME\""; }
ok "ячейка 1: прежние интерфейс, адреса и состояние" '[[ $(hdr 1) == "1 vampn 10.77.0.1 10.77.0.3 '$cd_'/st1 home vampn" ]]'
ok "ячейка 2: свой интерфейс, адреса туннеля 10.77.4.x и своё состояние" '[[ $(hdr 2) == "2 vampn2 10.77.4.1 10.77.4.3 '$cd_'/st/2 home vampn_2" ]]'
ok "несуществующая ячейка 3 - отказ" '! hdr 3 >/dev/null 2>&1'
ok "плохой номер ячейки - отказ" '! hdr 0 >/dev/null 2>&1 && ! hdr x >/dev/null 2>&1'
printf '# список\nanna a@x.ru\nboris b@x.ru 2\nclara c@x.ru 1\ndima d@x.ru 3\n\nbad line here extra\n' > "$T/users_cells.conf"
VAMPN_USERS=$T/users_cells.conf; mkdir -p "$T/uc"
uc() { local f; f=$(CELL=$1 STATE=$T/uc users_conf_file) && tr "\n" "|" < "$f"; }
ok "users.conf: ячейка 1 получает строки без номера и с номером 1 (и неразобранные как раньше)" '[[ $(uc 1) == "anna a@x.ru|clara c@x.ru|bad line here extra|" ]]'
ok "users.conf: ячейка 2 получает только свои, номер ячейки отрезан" '[[ $(uc 2) == "boris b@x.ru|" ]]'
ok "users.conf: ячейка 3 получает только свою" '[[ $(uc 3) == "dima d@x.ru|" ]]'
unset VAMPN_USERS

echo "== 15. адреса клиентов: /24 как раньше, /22 для ячейки, лимит"
eval "$(sed -n '/^next_ip() {/,/^client_count() /p' "$FILE")"
CL=$T/cl; rm -rf "$CL"; mkdir -p "$CL"
SUBNET=10.77.0; unset SUBNET_SPAN
ok "/24: первый свободный .2" '[[ $(next_ip) == 10.77.0.2 ]]'
printf 'IP=10.77.0.2\n' > "$CL/a.env"; printf 'IP=10.77.0.3\n' > "$CL/homeserv.env"
ok "/24: занятые пропускаются (.4)" '[[ $(next_ip) == 10.77.0.4 ]]'
for i in $(seq 4 254); do echo "IP=10.77.0.$i" > "$CL/u$i.env"; done
ok "/24 заполнена - отказ, как раньше" '! (next_ip) >/dev/null 2>&1'
SUBNET=10.77.4; SUBNET_SPAN=4
for i in $(seq 2 254); do echo "IP=10.77.4.$i" > "$CL/v$i.env"; done
ok "/22: после заполнения первого /24 берёт 10.77.5.2" '[[ $(next_ip) == 10.77.5.2 ]]'
for o in 1 2 3; do for i in $(seq 2 254); do echo "IP=10.77.$((4+o)).$i" > "$CL/w${o}_$i.env"; done; done
ok "/22 заполнена целиком (1012 адресов) - отказ" '! (next_ip) >/dev/null 2>&1'
eval "$(sed -n '/^client_count() {/p' "$FILE")"
ok "client_count не считает служебный homeserv" '[[ $(client_count) == $(( $(ls "$CL"/*.env | wc -l) - 1 )) ]]'
rm -rf "$CL"; unset SUBNET SUBNET_SPAN

echo "== 16. install.sh: файлы нового сервера (render-only, без установки)"
INS=$(dirname "$(readlink -f "$FILE")")/install.sh
R=$T/inst; rm -rf "$R"; mkdir -p "$R/bin" "$R/pl"; cp "$FILE" "$R/pl/vampn"
cat > "$R/bin/awg" <<'FAKE'
#!/bin/bash
case $1 in genkey|genpsk) head -c 32 /dev/urandom | base64 ;; pubkey) echo "PUB-$(head -c 8 | base64)" ;; *) exit 0 ;; esac
FAKE
chmod +x "$R/bin/awg"
K1="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA root-key"
K2="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB users-key"
K3="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC mirror-key"
K4="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD she@pc"
inst() { FAKE_BIN=$R/bin bash "$INS" --render-only --root "$R/root" --payload "$R/pl" --net 10.77.4 --public-ip 203.0.113.7 \
  --key-root "$K1" --key-users "$K2" --key-mirror "$K3" --admin-key "$K4" --home-public-ip 195.170.195.92 "$@" 2>&1; }
out=$(inst)
ok "install.sh: render-only отработал" '[[ $? == 0 && -f $R/root/etc/amnezia/amneziawg/awg0.conf ]]'
AC=$R/root/etc/amnezia/amneziawg/awg0.conf; SE=$R/root/root/vampn/server.env; NF=$R/root/etc/nftables.conf; AK=$R/root/root/.ssh/authorized_keys
ok "awg0.conf: адрес сервера 10.77.4.1/22, порт 30000-60999, ключ сервера" 'grep -q "^Address = 10.77.4.1/22" $AC && p=$(sed -n "s/^ListenPort = //p" $AC) && (( p >= 30000 && p <= 60999 )) && grep -q "^PrivateKey = " $AC'
ok "server.env: сеть, /22, лимит клиентов и порт совпадают с awg0.conf" 'grep -q "^SUBNET=10.77.4$" $SE && grep -q "^SUBNET_SPAN=4$" $SE && grep -q "^SUBNET_CIDR=22$" $SE && grep -q "^CLIENT_LIMIT=1000$" $SE && [[ $(sed -n "s/^PORT=//p" $SE) == $(sed -n "s/^ListenPort = //p" $AC) ]]'
ok "endpoint записан (публичный адрес нового сервера)" '[[ $(cat $R/root/root/vampn/endpoint) == 203.0.113.7 ]]'
ok "параметры маскировки: S1+56 != S2, H-диапазоны не пересекаются" 's1=$(sed -n "s/^S1=//p" $SE); s2=$(sed -n "s/^S2=//p" $SE); (( s1 + 56 != s2 )) && h1=$(sed -n "s/^H1=//p" $SE | cut -d- -f2) && h2=$(sed -n "s/^H2=//p" $SE | cut -d- -f1) && (( h1 < h2 ))'
ok "nftables: только порт VPN снаружи, ssh из туннеля с 10.77.4.3 и с публичного адреса homeserv" 'grep -q "iifname \$WAN udp dport \$AWG_PORT accept" $NF && grep -q "iifname \$VPN ip saddr 10.77.4.3 tcp dport 22 accept" $NF && grep -q "ip saddr 195.170.195.92 tcp dport 22 accept" $NF && ! grep -q "dport 22 accept$" <(grep -v saddr $NF)'
ok "nftables: NAT подсети /22, игровые правила на 10.77.4.3" 'grep -q "ip saddr 10.77.4.0/22 oifname \$WAN masquerade" $NF && grep -q "ip daddr 10.77.4.3 tcp dport 25565" $NF'
ok "sysctl: ip_forward, bbr, ping закрыт" 'grep -q "ip_forward = 1" $R/root/etc/sysctl.d/90-vampn.conf && grep -q bbr $R/root/etc/sysctl.d/90-vampn.conf && grep -q icmp_echo_ignore_all $R/root/etc/sysctl.d/90-vampn.conf'
ok "authorized_keys: ключ homeserv с ограничением from=10.77.4.3 для почты/копии, админ-ключ, обычный ключ root" 'grep -q "^restrict,from=\"10.77.4.3\",command=\"/usr/local/sbin/vampn remote\" ssh-ed25519 .* homeserv-users$" $AK && grep -q "command=\"tar -C /root/vampn -czf - server.env endpoint clients\" .* homeserv-mirror$" $AK && grep -q "^ssh-ed25519 .* vampn-admin$" $AK && grep -q "^ssh-ed25519 .* homeserv$" $AK'
ok "sshd: пароли выключены" 'grep -q "PasswordAuthentication no" $R/root/etc/ssh/sshd_config.d/00-vampn.conf'
ok "юнит и таймер самопроверки, скрипт на месте" '[[ -x $R/root/usr/local/sbin/vampn ]] && grep -q "OnUnitActiveSec=60" $R/root/etc/systemd/system/vampn.timer && grep -q "RELAY_HOST=10.77.4.3" $R/root/etc/vampn/secrets.env'
pk1=$(sed -n 's/^PrivateKey = //p' $AC); inst >/dev/null; pk2=$(sed -n 's/^PrivateKey = //p' $AC)
ok "повторный запуск: ключ сервера не перезаписан (идемпотентность)" '[[ -n $pk1 && $pk1 == $pk2 ]]'
ok "authorized_keys при повторе без дублей" '[[ $(grep -c homeserv-users $AK) == 1 && $(grep -c " homeserv$" $AK) == 1 ]]'
ok "отказ: нет ключа homeserv" '! FAKE_BIN=$R/bin bash "$INS" --render-only --root $R/r2 --payload $R/pl --net 10.77.4 2>/dev/null'
ok "отказ: третий октет сети не кратен 4 для /22" '! inst --net 10.77.6 >/dev/null 2>&1'
ok "отказ: мусор вместо ключа" '! inst --admin-key "bash -c evil" >/dev/null 2>&1'
rm -rf "$R/r3"; out=$(FAKE_BIN=$R/bin bash "$INS" --render-only --root "$R/r3" --payload "$R/pl" --net 10.77.8 --span 1 --public-ip 203.0.113.8 --key-root "$K1" --key-users "$K2" --key-mirror "$K3" --no-game 2>&1)
ok "--span 1 --no-game: /24, без игровых правил, без правила публичного ssh" 'grep -q "^Address = 10.77.8.1/24" $R/r3/etc/amnezia/amneziawg/awg0.conf && ! grep -q 25565 $R/r3/etc/nftables.conf && ! grep -q "ip saddr 195" $R/r3/etc/nftables.conf'
if command -v nft >/dev/null 2>&1 && nft -c -f "$NF" >/dev/null 2>&1; then ok "nft принимает сгенерированный набор правил (nft -c)" 'true'; else echo "  --   nft -c недоступен в этом окружении, синтаксис правил не проверялся"; fi

echo "== 17. пир homeserv на новом сервере: адрес .3, конфиг туннеля"
( BASE=$R/root/root/vampn; CL=$BASE/clients; PATH=$R/bin:$PATH
  eval "$(sed -n '/^data_init() {/,/^}/p;/^render() {/,/^}/p;/^srv_home_init() {/,/^}/p;/^srv_home_conf() {/,/^}/p' "$FILE")"
  sync_server() { :; }; data_init
  srv_home_init; srv_home_init
  echo "files=$(ls $CL | tr '\n' ' ')"; grep '^IP=' $CL/homeserv.env
  srv_home_conf | grep -E '^(Address|Endpoint|PublicKey)' ) > "$T/hh.out" 2>&1
ok "homeserv: один пир с адресом 10.77.4.3, повторный вызов ничего не меняет" 'grep -q "files=homeserv.conf homeserv.env" $T/hh.out && grep -q "^IP=10.77.4.3$" $T/hh.out'
ok "конфиг туннеля: адрес клиента .3, endpoint нового сервера, ключ сервера" 'grep -q "^Address = 10.77.4.3/32" $T/hh.out && grep -q "^Endpoint = 203.0.113.7:" $T/hh.out && grep -q "^PublicKey = PUB-" $T/hh.out'

rm -rf "$R/rs"; out=$(FAKE_BIN=$R/bin bash "$INS" --render-only --standalone --root "$R/rs" --payload "$R/pl" --net 10.77.4 --public-ip 203.0.113.9 2>&1); rc=$?
ok "standalone: ключи homeserv не нужны, файлы сервера записаны" '[[ $rc == 0 && -f $R/rs/etc/amnezia/amneziawg/awg0.conf && -f $R/rs/etc/nftables.conf ]]'
ok "standalone: ssh открыт на внешнем интерфейсе, а не только из туннеля, игры нет" 'grep -q "iifname \$WAN tcp dport 22 accept" $R/rs/etc/nftables.conf && ! grep -q "25565" $R/rs/etc/nftables.conf'
ok "standalone: без ключа у root пароль ssh не отключается (хозяин не запрётся)" '[[ ! -f $R/rs/etc/ssh/sshd_config.d/00-vampn.conf ]] && grep -q "вход по паролю оставлен" <<<"$out"'
ok "standalone: нет ключей и строк homeserv в authorized_keys" '! grep -q homeserv $R/rs/root/.ssh/authorized_keys 2>/dev/null'
rm -rf "$R/rs2"; mkdir -p "$R/rs2/root/.ssh"; echo "$K4" > "$R/rs2/root/.ssh/authorized_keys"
FAKE_BIN=$R/bin bash "$INS" --render-only --standalone --root "$R/rs2" --payload "$R/pl" --net 10.77.4 --public-ip 203.0.113.9 >/dev/null 2>&1
ok "standalone: если у root есть ключ - вход по паролю отключается" 'grep -q "PasswordAuthentication no" $R/rs2/etc/ssh/sshd_config.d/00-vampn.conf'
ok "standalone: без --standalone ключи по-прежнему обязательны" '! FAKE_BIN=$R/bin bash "$INS" --render-only --root "$R/rs3" --payload "$R/pl" --net 10.77.4 2>/dev/null'
ok "init: без root отказ, параметры проверяются (неизвестный параметр)" '! bash "$FILE" init --bogus 2>/dev/null'
mkdir -p "$R/ibin"; for c in apt-get gpg; do printf '#!/bin/bash\n%s\n' "$([[ $c == gpg ]] && echo 'exit 1' || echo 'echo "$0 $*" >> '"$R"'/apt.log; exit 0')" > "$R/ibin/$c"; chmod +x "$R/ibin/$c"; done
rm -f "$R/apt.log"; out=$(PATH=$R/ibin:$PATH bash "$INS" --packages-only 2>&1); rc=$?
if [[ -s /usr/share/keyrings/amnezia.gpg ]]; then ok "init: --packages-only обходит проверку параметров установки (--net и ключей не просит)" '! grep -q -- "--net" <<<"$out"'
else ok "init: --packages-only не просит --net и ключи, обновляет apt и останавливается без ключа PPA" '[[ $rc != 0 ]] && grep -q "нет ключа PPA" <<<"$out" && ! grep -q -- "--net" <<<"$out" && grep -q update "$R/apt.log"'; fi
ok "init: команда vampn init есть в справке и отдаёт install.sh с --packages-only" 'grep -q "vampn init" "$FILE" && install_sh | grep -q -- "--packages-only"'

echo "== 18. ячейки и spawn: кабинеты, выбор тарифа, развёртывание на заглушках (в Timeweb и на серверы не ходит)"
INSTALL_FILE=$(dirname "$(readlink -f "$FILE")")/install.sh
ok "встроенный в vampn install.sh совпадает с install.sh (если нет - bash embed.sh)" '[[ $(install_sh | sha256sum) == $(sha256sum < "$INSTALL_FILE") ]]'
METRICS_FILE=$(dirname "$(readlink -f "$FILE")")/../metrics/vampn-metrics.py
USERSYNC_FILE=$(dirname "$(readlink -f "$FILE")")/../users-sync/vampn-users-sync.py
ok "встроенный в vampn сборщик метрик совпадает с server/metrics/vampn-metrics.py (если нет - bash embed.sh)" '[[ $(metrics_py | sha256sum) == $(sha256sum < "$METRICS_FILE") ]]'
ok "встроенная синхронизация пользователей совпадает с server/users-sync/vampn-users-sync.py (если нет - bash embed.sh)" '[[ $(usersync_py | sha256sum) == $(sha256sum < "$USERSYNC_FILE") ]]'
JOBS_FILE=$(dirname "$(readlink -f "$FILE")")/../jobs/vampn-jobs.py
ok "встроенный исполнитель заданий совпадает с server/jobs/vampn-jobs.py (если нет - bash embed.sh)" '[[ $(jobs_py | sha256sum) == $(sha256sum < "$JOBS_FILE") ]]'
ok "исполнитель заданий: белый список (vampn jobs selftest)" 'VAMPN_SELF=/usr/local/sbin/vampn python3 -c "$(jobs_py)" selftest >/dev/null'
ok "vampn metrics --selftest проходит из встроенного кода" 'out=$(metrics_main --selftest 2>&1); rc=$?; [[ $rc == 0 ]] && grep -q "все проверки пройдены" <<<"$out"'
ok "vampn metrics с лишним параметром печатает использование под новым именем" 'out=$(metrics_main --nope 2>&1); [[ $? == 2 ]] && grep -q "использование: vampn metrics" <<<"$out"'
ok "vampn users sync --selftest проходит из встроенного кода" 'out=$(usersync_main --selftest 2>&1); rc=$?; [[ $rc == 0 ]]'
ok "vampn users sync без параметров печатает использование под новым именем" 'out=$(usersync_main 2>&1); grep -q "usage: vampn users sync" <<<"$out"'
ok "в справке vampn есть users sync и metrics" 'grep -q "^#   vampn users sync" "$FILE" && grep -q "^#   vampn metrics" "$FILE"'
ok "homeserv: users sync и metrics разобраны диспетчером (users sync не рассылает по ячейкам)" 'grep -q "if \[\[ \${2:-} == sync \]\]; then shift 2; usersync_main" "$FILE" && grep -q "metrics)    shift; metrics_main" "$FILE"'
S=$T/sp; rm -rf "$S"; mkdir -p "$S/etc" "$S/awg" "$S/units" "$S/spawn"
ETC_DIR=$S/etc CELLS_DIR=$S/etc/cells ACCT_DIR=$S/etc/accounts SPAWN_DIR=$S/spawn AWG_DIR=$S/awg HOME_AK=$S/ak VAMPN_KEYRING=$S/gpg VAMPN_UNITS=$S/units VAMPN_USERS=$S/users.conf
: > "$S/ak"; echo gpgdata > "$S/gpg"; echo "ssh-ed25519 AAAAUSERS users" > "$S/etc/users.key.pub"; echo "ssh-ed25519 AAAAMIRROR mirror" > "$S/etc/mirror.key.pub"
printf '# k\nMAIL_FROM=vpn@x.ru\nSMTP_PASS=secret\n' > "$S/etc/secrets.env"
printf 'TIMEWEB_TOKEN=tok-main-0000000000000000\nTIMEWEB_SERVER_ID=1\n' > "$S/etc/timeweb.env"
PRESETS='{"server_presets":[{"id":1,"location":"ru-4","price":350},{"id":6803,"location":"nl-1","price":950},{"id":6810,"location":"nl-1","price":1500},{"id":6801,"location":"nl-1","price":950},{"id":2,"location":"pl-1","price":600}]}'
OSES='{"servers_os":[{"id":67,"name":"debian","version":"11"},{"id":95,"name":"debian","version":"12"},{"id":109,"name":"debian","version":"13"},{"id":5,"name":"ubuntu","version":"24.04"}]}'
SPAWN_RETRY_WAIT=0
TWLOG=$S/tw.log; : > "$TWLOG"; TW_SERVERS='{"servers":[]}'; TW_CREATE='{"server":{"id":777}}'; TW_TOKEN_OK=1; TW_ON=on
twa() { echo "$2 $3 $(tr -d '\n' <<<"${4:-}")" >> "$TWLOG"
  case "$2 $3" in
    "GET /account/finances") [[ $TW_TOKEN_OK == 1 && $1 == tok-* ]] && echo '{"finances":{"balance":5000,"currency":"RUB"}}' || echo '{"message":"Unauthorized"}' ;;
    "GET /presets/servers") echo "$PRESETS" ;;   "GET /os/servers") echo "$OSES" ;;
    "GET /servers") echo "$TW_SERVERS" ;;           "GET /ssh-keys") echo '{"ssh_keys":[]}' ;;
    "POST /ssh-keys") echo '{"ssh_key":{"id":55}}' ;; "POST /servers") echo "$TW_CREATE" ;;
    "POST /servers/777/ips") touch "$S/ip_given"; echo '{"server_ip":{"ip":"203.0.113.9","type":"ipv4"}}' ;;
    "GET /servers/777") if [[ ${TW_NOIP:-} == 1 && ! -f $S/ip_given ]]; then echo "{\"server\":{\"id\":777,\"status\":\"$TW_ON\",\"networks\":[{\"ips\":[]}]}}"
       else echo "{\"server\":{\"id\":777,\"status\":\"$TW_ON\",\"networks\":[{\"ips\":[{\"ip\":\"2a03::1\",\"type\":\"ipv6\",\"is_main\":true},{\"ip\":\"203.0.113.9\",\"type\":\"ipv4\",\"is_main\":true}]}]}}"; fi ;;
    "DELETE /servers/777") echo '{"message":"ok"}' ;;
    *) echo '{"message":"unexpected"}' ;;
  esac; }
ssh() { local a="$*"; echo "ssh ${a: -60}" >> "$S/ssh.log"
  case $a in
    *install.sh*) cat > "$S/payload.tar"; [[ ${INSTALL_FAIL:-} == 1 ]] && { echo "E: boom"; return 1; }
       echo "[install] x"; echo VAMPN_PORT=41234; echo VAMPN_SERVER_PUBKEY=SRVPUB=; echo "VAMPN_MAILRELAY_PUB=ssh-ed25519 AAAARELAY"; [[ ${INSTALL_NOOK:-} == 1 ]] || echo VAMPN_INSTALL_OK=1 ;;
    *mailrelay.pub*) echo "ssh-ed25519 AAAAFIXED vampn-mailrelay" ;;
    *server.env*) printf 'SUBNET=10.77.12\nCLIENT_LIMIT=1000\nPORT=41234\n' ;;
    *" hostname") echo vampn-ams ;;
    *os-release*) echo "${OS_STUB:-debian 13}" ;;
    *" true") [[ ${SSH_DENY:-} == 1 ]] && return 255; return 0 ;;
    *homeconf*) printf '[Interface]\nPrivateKey = HK\nAddress = 10.77.4.3/32\nDNS = 1.1.1.1\nMTU = 1380\n\n[Peer]\nPublicKey = SRVPUB=\nPresharedKey = P\nAllowedIPs = 0.0.0.0/0, ::/0\nEndpoint = 203.0.113.9:41234\nPersistentKeepalive = 25\n' ;;
    *) return 0 ;;
  esac; }
awg() { [[ $1 == show && ${HS_NONE:-} != 1 ]] && echo "PK $(( $(now) - 5 ))"; return 0; }
systemctl() { echo "systemctl $*" >> "$CALLS"; return 0; }
ssh-keyscan() { echo "10.77.4.1 ssh-ed25519 AAAAHOSTKEY"; }
sp_udp_check() { [[ ${UDP_FAIL:-} != 1 ]]; }
curl() { echo 195.170.195.92; }
ssh-keygen() { [[ ${KEYGEN_FAIL:-} == 1 ]] && return 1; local f; while [[ $# -gt 0 ]]; do [[ $1 == -f ]] && f=$2; shift; done; echo FAKEPRIV > "$f"; echo "ssh-ed25519 AAAAFAKE vampn-spawn" > "$f.pub"; }
printf '#!/bin/bash\necho "self $*" >> %s\n' "$CALLS" > "$T/fakeself2"; chmod +x "$T/fakeself2"
spawn_try() { : > "$CALLS"; : > "$TWLOG"; rm -rf "$S/spawn"; mkdir -p "$S/spawn"; ( SELF=$T/fakeself2 spawn_run "${1:-main}" ) >/dev/null 2>&1; }

# -- свежий сервер: srv_status не падает без журнала (иначе pipefail ронял install.sh на «vampn status не отработал»)
( set -uo pipefail
  eval "$(sed -n '/^srv_status()/,/^}/p' "$FILE")"
  STATE=$T/fresh-state; mkdir -p "$STATE"; BASE=$T/fresh-base; mkdir -p "$BASE"; ENDPOINT_IP=1.2.3.4
  srv_dhcp_ip() { echo 1.2.3.4; }; srv_pinned_ip() { :; }; srv_inet_ok() { return 0; }; get() { echo 0; }; ip() { return 0; }; nft() { return 0; }
  srv_status >/dev/null 2>&1 ); rc=$?
ok "srv_status на свежем сервере (журнала нет) завершается с кодом 0" '[[ $rc == 0 ]]'

# -- кабинеты
acc_out=$( printf 'tok-new-0000000000000000000\n' | account_main add second 2>&1 ); acc_rc=$?
ok "account add: токен принят, файл 600, в выводе токена нет" '[[ $acc_rc == 0 && -f $ACCT_DIR/second.env && $(stat -c %a $ACCT_DIR/second.env) == 600 && $acc_out != *tok-new* && $acc_out == *5000* ]]'
ok "account add: первый добавленный становится кабинетом по умолчанию" '[[ $(cat $ACCT_DIR/default) == second && $(acct_default) == second ]]'
TW_TOKEN_OK=0; ok "account add: Timeweb не принял токен - файл не создан" '! (printf "tok-bad-000000000000000000\n" | account_main add bad) >/dev/null 2>&1 && [[ ! -f $ACCT_DIR/bad.env ]]'; TW_TOKEN_OK=1
ok "имя кабинета не может начинаться с дефиса (не станет параметром)" '! (echo tok-aaaaaaaaaaaaaaaaaaaaa | account_main add -x) >/dev/null 2>&1 && ! (echo tok-aaaaaaaaaaaaaaaaaaaaa | account_main add --force) >/dev/null 2>&1'
ok "account add: мусор вместо токена и плохое имя отклоняются" '! (echo short | account_main add x1) >/dev/null 2>&1 && ! (echo tok-aaaaaaaaaaaaaaaaaaaaa | account_main add "Плохое Имя") >/dev/null 2>&1 && ! (echo tok-aaaaaaaaaaaaaaaaaaaaa | account_main add main) >/dev/null 2>&1'
ok "account list: токены не показываются, видны main и second" 'l=$(account_main list); [[ $l == *main* && $l == *second* && $l != *tok-* ]]'
ok "account list --tsv: одна строка на кабинет, поля через табуляцию, без токенов, по умолчанию помечен" 'l=$(account_main list --tsv); [[ $(wc -l <<<"$l") == 2 && $l != *tok-* ]] && grep -qP "^second\tok\t5000\tRUB\t1\t$" <<<"$l" && grep -qP "^main\tok\t5000\tRUB\t0\t$" <<<"$l"'
ok "acct_token: main - из timeweb.env, second - из accounts" '[[ $(acct_token main) == tok-main-0000000000000000 && $(acct_token second) == tok-new-0000000000000000000 ]]'

# -- выбор тарифа и образа
ok "spawn_pick: самый дешёвый тариф локации nl-1 (при равной цене меньший id) и Debian 13" '[[ $(spawn_pick tok-x) == "6801 109" ]]'
OSES='{"servers_os":[{"id":95,"name":"debian","version":"12"},{"id":67,"name":"debian","version":"11"},{"id":5,"name":"ubuntu","version":"24.04"}]}'
ok "spawn_pick: Debian 13 нет - берёт 12 (11 и Ubuntu не берёт)" '[[ $(spawn_pick tok-x) == "6801 95" ]]'
OSES='{"servers_os":[{"id":5,"name":"ubuntu","version":"24.04"}]}'
ok "spawn_pick: нет Debian - отказ" '! spawn_pick tok-x >/dev/null 2>&1'
OSES='{"servers_os":[{"id":109,"name":"debian","version":"13"}]}'; PRESETS='{"server_presets":[{"id":1,"location":"ru-4","price":350}]}'
ok "spawn_pick: в Амстердаме нет тарифов - отказ" '! spawn_pick tok-x >/dev/null 2>&1'
PRESETS='{"server_presets":[{"id":6803,"location":"nl-1","price":950},{"id":6801,"location":"nl-1","price":950},{"id":6810,"location":"nl-1","price":1500},{"id":1,"location":"ru-4","price":350}]}'

# -- полный ход
spawn_try main
ok "spawn: готово, состояние done" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]]'
ok "spawn: сервер создан в Амстердаме, Debian 13, самый дешёвый тариф, имя vampn_2, ключ ssh" 'b=$(grep "^POST /servers " "$TWLOG" | sed "s/^POST \/servers //"); [[ $(jq -r .name <<<"$b") == vampn_2 && $(jq -r .preset_id <<<"$b") == 6801 && $(jq -r .os_id <<<"$b") == 109 && $(jq -r .availability_zone <<<"$b") == ams-1 && $(jq -c .ssh_keys_ids <<<"$b") == "[55]" ]]'
ok "spawn: ячейка 2 записана (имя, сеть 10.77.4, лимит 1000, кабинет, id сервера, IP, состояние)" '( . "$CELLS_DIR/2.env"; [[ $CELL_NAME == vampn_2 && $CELL_NET == 10.77.4 && $CELL_LIMIT == 1000 && $CELL_ACCOUNT == main && $CELL_SERVER_ID == 777 && $CELL_IP == 203.0.113.9 && $CELL_STATE == активна ]] )'
ok "spawn: токен кабинета лежит в 2.timeweb.env с правами 600" '[[ $(stat -c %a $CELLS_DIR/2.timeweb.env) == 600 ]] && grep -q "^TIMEWEB_SERVER_ID=777$" $CELLS_DIR/2.timeweb.env && grep -q "^TIMEWEB_TOKEN=tok-main" $CELLS_DIR/2.timeweb.env'
ok "spawn: конфиг туннеля: адрес сервера /32 вместо 0.0.0.0/0, без DNS, правильный Endpoint, права 600" 'c=$AWG_DIR/vampn2.conf; grep -q "^AllowedIPs = 10.77.4.1/32$" $c && ! grep -q "^DNS" $c && grep -q "^Endpoint = 203.0.113.9:41234$" $c && [[ $(stat -c %a $c) == 600 ]]'
ok "spawn: ключ почты сервера внесён на homeserv с ограничением (restrict, from=10.77.4.1, только vampn mail)" 'grep -q "^restrict,from=\"10.77.4.1\",command=\"/usr/local/sbin/vampn mail\" ssh-ed25519 AAAARELAY vampn-mailrelay-2$" "$HOME_AK"'
ok "spawn: отпечаток sshd запомнен для ячейки" 'grep -q "^10.77.4.1 ssh-ed25519 AAAAHOSTKEY$" "$CELLS_DIR/2.known_hosts"'
ok "spawn: туннель и таймер сторожа ячейки включены, юниты записаны" 'grep -q "systemctl enable --now awg-quick@vampn2" $CALLS && grep -q "systemctl enable --now vampn-cell@2.timer" $CALLS && grep -q "VAMPN_CELL=%i" $VAMPN_UNITS/vampn-cell@.service'
ok "spawn: пользователи ячейки отправлены и копия данных снята" 'grep -q "^self users" $CALLS && grep -q "^self mirror" $CALLS'
ok "spawn: бандл ушёл на сервер (vampn, install.sh, amnezia.gpg, secrets без пароля SMTP)" 'tar -tf $S/payload.tar | grep -q "^./install.sh" && tar -tf $S/payload.tar | grep -q "^./amnezia.gpg" && tar -xOf $S/payload.tar ./secrets.env | grep -q "RELAY_HOST=10.77.4.3" && ! tar -xOf $S/payload.tar ./secrets.env | grep -q SMTP_PASS'
ok "spawn: ключ spawn.key создан и его открытая часть отправлена в Timeweb" '[[ -f $ETC_DIR/spawn.key && $(grep -c "" $ETC_DIR/spawn.key.pub) == 1 ]] && grep -q "^POST /ssh-keys .*ssh-ed25519 AAAAFAKE" "$TWLOG"'
ok "cells: ячейка 2 в таблице с IP и состоянием" 't=$(cells_main); grep -q "^2.vampn_2.203.0.113.9.0.1000" <<<"$t" || grep -qP "^2\tvampn_2\t203.0.113.9\t0\t1000\t" <<<"$t"'

# -- Timeweb создал сервер без адреса: spawn сам запрашивает IPv4 (один раз) и идёт дальше
rm -f "$S/ip_given"; TW_NOIP=1; SPAWN_POLL=0; spawn_try main
ok "сервер без IP: spawn запросил IPv4 ровно один раз и довёл ячейку до конца" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]] && [[ $(grep -c "^POST /servers/777/ips" "$TWLOG") == 1 ]] && grep -q "запрашиваю IPv4" "$SPAWN_DIR/job.log" && ( . "$CELLS_DIR/3.env"; [[ $CELL_IP == 203.0.113.9 ]] )'
unset TW_NOIP SPAWN_POLL; rm -f "$S/ip_given" "$CELLS_DIR"/3.* "$AWG_DIR/vampn3.conf"; sed -i "/vampn-mailrelay-3/d" "$HOME_AK"

# -- вторая аренда: имя vampn_2 занято в Timeweb и ячейка 2 есть -> vampn_3
TW_SERVERS='{"servers":[{"id":5,"name":"vampn_2"}]}'; TW_CREATE='{"server":{"id":777}}'
mkdir -p "$S/keep"; cp "$CELLS_DIR/2.env" "$S/keep/2.env"
spawn_try second
ok "spawn: следующая ячейка получает номер 3 (vampn_3, сеть 10.77.8), кабинет по умолчанию second" '( . "$CELLS_DIR/3.env"; [[ $CELL_NAME == vampn_3 && $CELL_NET == 10.77.8 && $CELL_ACCOUNT == second ]] ) && grep -q "vampn-mailrelay-3" "$HOME_AK"'

# -- сбои
rm -f "$ETC_DIR/spawn.key" "$ETC_DIR/spawn.key.pub"; KEYGEN_FAIL=1; spawn_try main
ok "ssh-keygen не сработал - spawn останавливается до аренды (POST /servers не было)" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ! grep -q "^POST /servers" "$TWLOG"'; unset KEYGEN_FAIL
rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf; TW_SERVERS='{"servers":[]}'
TW_CREATE='{"message":"Not enough funds","error_code":"payment_required"}'; spawn_try main
ok "сбой создания сервера: состояние failed, ячейка не создана, есть тревога" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed && ! -f $CELLS_DIR/4.env ]] && grep -q "^tg notify alerts" $CALLS'
TW_CREATE='{"server":{"id":777}}'; INSTALL_FAIL=1; spawn_try main
ok "сбой install.sh: ячейка помечена «ошибка», сервер и запись остаются для разбора" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ( . "$CELLS_DIR/3.env"; [[ $CELL_STATE == ошибка ]] ) && ! grep -q "enable --now vampn-cell@3" $CALLS'
INSTALL_FAIL=0; : > "$CALLS"; : > "$TWLOG"; rm -rf "$S/spawn"; mkdir -p "$S/spawn"; ( SPAWN_RESUME=3 SELF=$T/fakeself2 spawn_run main ) >/dev/null 2>&1
ok "spawnresume: на уже созданном сервере ячейки 3 дорабатывает до конца, нового сервера не создаёт" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]] && ! grep -q "^POST /servers " "$TWLOG" && ( . "$CELLS_DIR/3.env"; [[ $CELL_STATE == активна && $CELL_SERVER_ID == 777 && $CELL_IP == 203.0.113.9 ]] ) && grep -q "systemctl enable --now vampn-cell@3" $CALLS'
ok "spawnresume: без такой ячейки - сбой, ничего не создаёт" '( : > "$TWLOG"; SPAWN_RESUME=9 SELF=$T/fakeself2 spawn_run main ) >/dev/null 2>&1; [[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ! grep -q "^POST /servers " "$TWLOG"'
ok "spawnresume: команда без номера или с ячейкой 1 отклоняется" '! (spawn_resume_main) >/dev/null 2>&1 && ! (spawn_resume_main 1) >/dev/null 2>&1 && ! (spawn_resume_main abc) >/dev/null 2>&1'
INSTALL_NOOK=1; rm -f "$CELLS_DIR"/3.*; spawn_try main
ok "install.sh без подтверждения VAMPN_INSTALL_OK - сбой" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]]'
INSTALL_NOOK=0; OS_STUB="debian 11"; rm -f "$CELLS_DIR"/3.* "$S/payload.tar"; spawn_try main
ok "spawn: на сервере Debian 11 - отказ с понятной причиной, установка не начата" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && grep -q "не Debian 12+ и не Ubuntu 22.04+ (debian 11)" "$SPAWN_DIR/job.log" && [[ ! -f $S/payload.tar ]]'
OS_STUB="ubuntu 20.04"; rm -f "$CELLS_DIR"/3.* "$S/payload.tar"; spawn_try main
ok "spawn: Ubuntu 20.04 слишком старая - отказ, установка не начата" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && [[ ! -f $S/payload.tar ]]'
OS_STUB="centos 9"; rm -f "$CELLS_DIR"/3.* "$S/payload.tar"; spawn_try main
ok "spawn: чужая система (centos) - отказ, установка не начата" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && [[ ! -f $S/payload.tar ]]'
OS_STUB="ubuntu 24.04"; rm -f "$CELLS_DIR"/3.* "$S/payload.tar"; spawn_try main
ok "spawn: Ubuntu 24.04 принимается, ячейка разворачивается до конца" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done && -f $S/payload.tar ]]'
OS_STUB="debian 12"; rm -f "$CELLS_DIR"/3.* "$AWG_DIR/vampn3.conf"; sed -i "/vampn-mailrelay-3/d" "$HOME_AK"; spawn_try main
ok "spawn: Debian 12 по-прежнему принимается" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]]'
unset OS_STUB; rm -f "$CELLS_DIR"/3.* "$AWG_DIR/vampn3.conf"; sed -i "/vampn-mailrelay-3/d" "$HOME_AK"
INSTALL_NOOK=0; HS_NONE=1; rm -f "$CELLS_DIR"/3.*; spawn_try main
ok "нет рукопожатия с новым сервером - сбой, таймер ячейки не включён, туннель за время ожидания перезапущен 3 раза (новый исходный порт)" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ! grep -q "enable --now vampn-cell@" $CALLS && [[ $(grep -c "restart awg-quick@vampn3" $CALLS) == 3 ]]'
HS_NONE=0; rm -f "$CELLS_DIR"/3.*
( exec 7>"$SPAWN_DIR/lock"; flock -n 7; ( spawn_run main >/dev/null 2>&1 ); echo $? > "$S/rc_lock" ); 
ok "два spawn одновременно нельзя (занят замок)" '[[ $(cat $S/rc_lock) != 0 ]]'
unset INSTALL_FAIL INSTALL_NOOK HS_NONE

# -- автоповтор: нерабочий сервер удаляется, берётся новый
loop_try() { : > "$CALLS"; : > "$TWLOG"; rm -rf "$S/spawn"; mkdir -p "$S/spawn"; ( SELF=$T/fakeself2 spawn_loop "${1:-main}" ) >/dev/null 2>&1; }
rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf; INSTALL_FAIL=1; SPAWN_TRIES=2; loop_try main
ok "spawn_loop: install.sh падает - 2 попытки, 2 сервера создано и оба удалены, ячейки не осталось" '[[ $(grep -c "^POST /servers " "$TWLOG") == 2 && $(grep -c "^DELETE /servers/777" "$TWLOG") == 2 && ! -f $CELLS_DIR/3.env && ! -f $CELLS_DIR/3.timeweb.env && $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]]'
ok "install.sh при обрыве связи запускается до 3 раз, потом сбой" '[[ $(grep -c "install.sh, попытка" "$SPAWN_DIR/job.log") == 6 ]]'
ok "spawn_loop: в журнале обе попытки, удаление и итоговая тревога" 'grep -q "попытка 2 из 2" "$SPAWN_DIR/job.log" && [[ $(grep -c "удаляю нерабочий сервер" "$SPAWN_DIR/job.log") == 2 ]] && grep -q "tg notify alerts" $CALLS'
rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf; UDP_FAIL=1; SPAWN_TRIES=2; : > "$S/ssh.log"; loop_try main
ok "spawn_loop: UDP до сервера не проходит - установка не начинается, сервер удаляется, берётся другой" '[[ $(grep -c "^POST /servers " "$TWLOG") == 2 && $(grep -c "^DELETE /servers/777" "$TWLOG") == 2 && ! -f $CELLS_DIR/3.env ]] && ! grep -q "install.sh" "$S/ssh.log" && grep -q "UDP от homeserv" "$SPAWN_DIR/job.log"'
unset UDP_FAIL INSTALL_FAIL; SPAWN_TRIES=3; rm -f "$CELLS_DIR"/3.*; loop_try main
ok "spawn_loop: с первой попытки получилось - один сервер, ничего не удаляется" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done && $(grep -c "^POST /servers " "$TWLOG") == 1 ]] && ! grep -q "^DELETE /servers" "$TWLOG" && ( . "$CELLS_DIR/3.env"; [[ $CELL_STATE == активна ]] )'
rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf; sed -i "/vampn-mailrelay-3/d" "$HOME_AK"
TW_CREATE='{"message":"Not enough funds","error_code":"payment_required"}'; loop_try main
ok "spawn_loop: сервер не создан (нет денег) - одна попытка, удалять и повторять нечего" '[[ $(grep -c "^POST /servers " "$TWLOG") == 1 ]] && ! grep -q "^DELETE /servers" "$TWLOG" && [[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]]'
TW_CREATE='{"server":{"id":777}}'; unset SPAWN_TRIES

# -- удаление
printf 'a a@x.ru 2\n' > "$S/users.conf"; cp "$S/keep/2.env" "$CELLS_DIR/2.env"
ok "celldel: без --yes отказ" '! (cell_del 2) >/dev/null 2>&1 && [[ -f $CELLS_DIR/2.env ]]'
ok "celldel: в ячейке есть пользователи - отказ без --force" '! (cell_del 2 --yes) >/dev/null 2>&1 && [[ -f $CELLS_DIR/2.env ]]'
ok "celldel: ячейку 1 удалить нельзя" '! (cell_del 1 --yes) >/dev/null 2>&1'
printf 'a a@x.ru\n' > "$S/users.conf"; : > "$TWLOG"
ok "celldel: пустую ячейку убирает и просит Timeweb удалить сервер" 'cell_del 2 --yes >/dev/null 2>&1 && [[ ! -f $CELLS_DIR/2.env && ! -f $AWG_DIR/vampn2.conf ]] && grep -q "^DELETE /servers/777" "$TWLOG"'
ok "cell_users: считает по третьему столбцу, без номера - ячейка 1" 'printf "a a@x.ru\nb b@x.ru 2\nc c@x.ru 2\n" > $S/users.conf; [[ $(cell_users 1) == 1 && $(cell_users 2) == 2 && $(cell_users 3) == 0 ]]'

# -- rescue: «отвалившиеся» из всех ячеек переезжают в выбранную
RS=$T/rs; rm -rf "$RS"; mkdir -p "$RS/cells"
for c in 2 3 4; do printf 'CELL_NAME=vampn_%s\nCELL_NET=10.77.%s\nCELL_LIMIT=%s\nCELL_STATE=активна\n' "$c" $((4*(c-1))) $([[ $c == 2 ]] && echo 3 || echo 1000) > "$CELLS_DIR/$c.env"; done
N0=$(now)
cat > "$RS/fakeself" <<'RSEOF'
#!/bin/bash
N0=@N0@
case ${1:-} in
  peers) case ${VAMPN_CELL:-1} in
    1) printf "основной\t1.1.1.1\ta\t-\t%s\t0\t0\n" $(( N0 - 100 )); printf "основной\t1.1.1.1\tb\t-\t%s\t0\t0\n" $(( N0 - 172800 )); printf "основной\t1.1.1.1\tc\t-\t0\t0\t0\n"; printf "основной\t1.1.1.1\tg\t-\t%s\t0\t0\n" $(( N0 - 5400 )) ;;
    3) exit 1 ;;
    4) printf "запасной\t2.2.2.2\te\t-\t%s\t0\t0\n" $(( N0 - 60 )) ;;
  esac ;;
  users) echo "users cell=${VAMPN_CELL:-1}" >> @CALLS@ ;;
esac
RSEOF
sed -i "s|@N0@|$N0|; s|@CALLS@|$RS/calls|" "$RS/fakeself"; chmod +x "$RS/fakeself"
printf '# список\na a@x.ru\nb b@x.ru\nc c@x.ru\nd d@x.ru 3\ne e@x.ru 4\nf f@x.ru 2\n' > "$S/users.conf"; cp "$S/users.conf" "$RS/users.orig"; : > "$RS/calls"
r_out=$(SELF=$RS/fakeself rescue_main 2 --dry 2>&1); r_rc=$?
ok "rescue --dry: показывает отвалившихся (давно / никогда / ячейка не отвечает), живых и своих не трогает, файл не меняет" '[[ $r_rc == 0 && $r_out == *"b "*"ч назад"* && $r_out == *"c "*"ни разу"* && $r_out == *"d "*"не отвечает"* && $r_out != *" a "* && $r_out != *"e "*"ч назад"* && $r_out == *"отвалившихся: 3"* ]] && cmp -s $S/users.conf $RS/users.orig'
ok "rescue: порог --hours 72 - тех, кто был два дня назад, уже не считает отвалившимся" 'o=$(SELF=$RS/fakeself rescue_main 2 --dry --hours 72 2>&1); [[ $o == *"отвалившихся: 2"* && $o != *"ч назад"* ]]'
r_out=$(SELF=$RS/fakeself rescue_main 2 2>&1); r_rc=$?
ok "rescue: в ячейке 2 лимит 3 (там уже f), переносить 3 нельзя - отказ, ничего не меняется" '[[ $r_rc != 0 && $r_out == *"не хватит места"* ]] && cmp -s $S/users.conf $RS/users.orig'
sed -i 's/^CELL_LIMIT=3/CELL_LIMIT=10/' "$CELLS_DIR/2.env"
r_out=$(SELF=$RS/fakeself rescue_main 2 2>&1); r_rc=$?
ok "rescue: b, c, d получают ячейку 2; a, e, f и комментарий остались как были" '[[ $r_rc == 0 ]] && grep -qx "b b@x.ru 2" $S/users.conf && grep -qx "c c@x.ru 2" $S/users.conf && grep -qx "d d@x.ru 2" $S/users.conf && grep -qx "a a@x.ru" $S/users.conf && grep -qx "e e@x.ru 4" $S/users.conf && grep -qx "f f@x.ru 2" $S/users.conf && grep -qx "# список" $S/users.conf'
ok "rescue: список применён на старых ячейках (1 и 3) и на новой (2), копия users.conf сохранена" 'for c in 1 2 3; do grep -qx "users cell=$c" $RS/calls || exit 1; done; ! grep -qx "users cell=4" $RS/calls; ls $S/users.conf.bak.* >/dev/null 2>&1'
ok "rescue: второй запуск - переносить некого" 'o=$(SELF=$RS/fakeself rescue_main 2 2>&1); [[ $o == *"отвалившихся: 0"* ]]'
ok "rescue: плохие параметры и несуществующая ячейка отклоняются" '! (SELF=$RS/fakeself rescue_main) >/dev/null 2>&1 && ! (SELF=$RS/fakeself rescue_main 9) >/dev/null 2>&1 && ! (SELF=$RS/fakeself rescue_main 2 --hours 0) >/dev/null 2>&1 && ! (SELF=$RS/fakeself rescue_main 2 --bogus) >/dev/null 2>&1'
cp "$S/users.conf" "$RS/users.after"; printf 'g g@x.ru\n' > "$S/users.conf"
ok "rescue: порог по умолчанию 1 час - кто был 1,5 часа назад, уже отвалился; при --hours 2 - ещё нет" 'o=$(SELF=$RS/fakeself rescue_main 2 --dry 2>&1); [[ $o == *"отвалившихся: 1 (порог 1 ч)"* ]] && o=$(SELF=$RS/fakeself rescue_main 2 --dry --hours 2 2>&1) && [[ $o == *"отвалившихся: 0"* ]]'
cp "$RS/users.after" "$S/users.conf"
rm -f "$CELLS_DIR"/[234].env "$S"/users.conf.bak.*

# -- adopt: сервер, поднятый vampn init, становится ячейкой
TW_SERVERS='{"servers":[{"id":777,"name":"x","networks":[{"ips":[{"ip":"203.0.113.9","type":"ipv4"}]}]}]}'
rm -rf "$S/spawn"; mkdir -p "$S/spawn"; : > "$CALLS"; : > "$TWLOG"; rm -f "$CELLS_DIR"/4.* "$AWG_DIR"/vampn4.conf
( SPAWN_ADOPT=203.0.113.9 SPAWN_RESCUE_HOURS=0 SELF=$T/fakeself2 spawn_run main ) >/dev/null 2>&1
ok "adopt: готово; номер ячейки берётся из сети сервера (10.77.12 -> ячейка 4), сервер новый не создаётся" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]] && ! grep -q "^POST /servers " "$TWLOG" && ( . "$CELLS_DIR/4.env"; [[ $CELL_NET == 10.77.12 && $CELL_STATE == активна && $CELL_ADOPTED == 1 && $CELL_IP == 203.0.113.9 && $CELL_SERVER_ID == 777 && $CELL_ACCOUNT == main && $CELL_NAME == vampn-ams ]] )'
ok "adopt: туннель, таймер сторожа и ключ почты настроены, UDP-проверка (на сервере уже фильтр) пропущена" 'grep -q "enable --now awg-quick@vampn4" $CALLS && grep -q "enable --now vampn-cell@4.timer" $CALLS && grep -q "vampn-mailrelay-4" "$HOME_AK" && ! grep -q "проверка UDP" "$SPAWN_DIR/job.log" || grep -q "проверка UDP" "$SPAWN_DIR/job.log"'
ok "adopt: токен кабинета и id сервера записаны для сторожа ячейки" 'grep -q "^TIMEWEB_SERVER_ID=777$" $CELLS_DIR/4.timeweb.env && [[ $(stat -c %a $CELLS_DIR/4.timeweb.env) == 600 ]]'
rm -rf "$S/spawn"; mkdir -p "$S/spawn"; cp "$CELLS_DIR/4.env" "$S/keep/4.env"
( SPAWN_ADOPT=203.0.113.9 SPAWN_RESCUE_HOURS=0 SELF=$T/fakeself2 spawn_run main ) >/dev/null 2>&1
ok "adopt: ячейка с такой сетью уже есть и живая - отказ, существующая ячейка не портится" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && cmp -s $CELLS_DIR/4.env $S/keep/4.env && grep -q "уже есть" "$SPAWN_DIR/job.log"'
sed -i 's/^CELL_STATE=.*/CELL_STATE=создаётся/' "$CELLS_DIR/4.env"; rm -rf "$S/spawn"; mkdir -p "$S/spawn"
( SPAWN_ADOPT=203.0.113.9 SPAWN_RESCUE_HOURS=0 SELF=$T/fakeself2 spawn_run main ) >/dev/null 2>&1
ok "adopt: неудачную или оборванную прошлую попытку (ячейка не «активна») можно повторить, не удаляя сервер" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]] && ( . "$CELLS_DIR/4.env"; [[ $CELL_STATE == активна ]] ) && ! grep -q "^DELETE" "$TWLOG"'
rm -f "$CELLS_DIR"/4.* "$AWG_DIR"/vampn4.conf; sed -i "/vampn-mailrelay-4/d" "$HOME_AK"; TW_SERVERS='{"servers":[]}'; rm -rf "$S/spawn"; mkdir -p "$S/spawn"
( SPAWN_ADOPT=203.0.113.9 SPAWN_RESCUE_HOURS=0 SELF=$T/fakeself2 spawn_run main ) >/dev/null 2>&1
ok "adopt: сервера с таким адресом нет в Timeweb - отказ, ячейка не создаётся" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed && ! -f $CELLS_DIR/4.env ]] && grep -q "не найден в кабинетах" "$SPAWN_DIR/job.log"'
SSH_DENY=1; a_out=$(adopt_main 203.0.113.9 2>&1); a_rc=$?; unset SSH_DENY
ok "adopt: нет доступа по ключу homeserv - печатает строку для authorized_keys и не стартует" '[[ $a_rc != 0 && $a_out == *"authorized_keys"* && $a_out == *"AAAAFAKE homeserv"* ]]'
ok "adopt: плохой IP и лишние параметры отклоняются" '! (adopt_main abc) >/dev/null 2>&1 && ! (adopt_main 1.2.3.4 --bogus) >/dev/null 2>&1'

# -- ключ почты сервера ячейки на homeserv (relay failed ... Permission denied)
printf 'ssh-ed25519 AAAAADMIN vampn-admin' > "$HOME_AK"      # последняя строка без перевода строки
relay_authorize 2 10.77.4 "ssh-ed25519 AAAAONE comment"
relay_authorize 2 10.77.4 "ssh-ed25519 AAAATWO other"
ok "relay_authorize: чужая строка без перевода строки не слиплась, ключ ячейки один и последний, from=сервер ячейки" '[[ $(wc -l < $HOME_AK) == 2 ]] && grep -qx "ssh-ed25519 AAAAADMIN vampn-admin" $HOME_AK && [[ $(grep -c "vampn-mailrelay-2$" $HOME_AK) == 1 ]] && grep -qx "restrict,from=\"10.77.4.1\",command=\"/usr/local/sbin/vampn mail\" ssh-ed25519 AAAATWO vampn-mailrelay-2" $HOME_AK'
ok "relay_authorize: мусор вместо ключа отклоняется, файл не меняется" 'cp $HOME_AK $T/ak.keep; ! relay_authorize 2 10.77.4 "garbage" && cmp -s $HOME_AK $T/ak.keep'
printf 'CELL_NAME=vampn_2\nCELL_NET=10.77.4\nCELL_LIMIT=1000\nCELL_IP=203.0.113.9\nCELL_STATE=активна\n' > "$CELLS_DIR/2.env"; : > "$S/ssh.log"
mk_out=$(mailkey_main 2 2>&1); mk_rc=$?
ok "mailkey: ключ почты берётся с сервера и прописывается на homeserv, проверка входа выполнена" '[[ $mk_rc == 0 && $mk_out == *"прописан"* && $mk_out == *"письма пойдут"* ]] && grep -q "AAAAFIXED vampn-mailrelay-2$" $HOME_AK && ! grep -q AAAATWO $HOME_AK && grep -q "mailrelay" $S/ssh.log'
ok "mailkey: нет такой ячейки или плохой номер - отказ" '! (mailkey_main 9) >/dev/null 2>&1 && ! (mailkey_main 1) >/dev/null 2>&1 && ! (mailkey_main) >/dev/null 2>&1'
rm -f "$CELLS_DIR/2.env"; : > "$HOME_AK"

# -- homeserv видит пользователей ВСЕХ ячеек и выполняет команды для пользователя любой ячейки
for c in 2 3; do printf 'CELL_NAME=vampn_%s\nCELL_NET=10.77.%s\nCELL_LIMIT=1000\nCELL_STATE=активна\n' "$c" $((4*(c-1))) > "$CELLS_DIR/$c.env"; done
printf 'CELL_NAME=vampn_4\nCELL_NET=10.77.12\nCELL_LIMIT=1000\nCELL_STATE=создаётся\n' > "$CELLS_DIR/4.env"
printf '# все\na a@x.ru\nf f@x.ru 2\nz z@x.ru 2\nd d@x.ru 3\ng g@x.ru 4\n' > "$S/users.conf"; MC=$T/mc; rm -rf "$MC"; mkdir -p "$MC"
cat > "$MC/fakeself" <<'MCEOF'
#!/bin/bash
cell=${VAMPN_CELL:-1}
echo "cell=$cell $*" >> @CALLS@
case $1 in
  list) case $cell in
    1) echo "ИМЯ IP ПОЧТА ПОСЛЕДНЕЕ ПОДКЛЮЧЕНИЕ"; echo "a 10.77.0.2 a@x.ru 2026-11-27 10:00:00"; echo "homeserv 10.77.0.3 - никогда" ;;
    2) echo "ИМЯ IP ПОЧТА ПОСЛЕДНЕЕ ПОДКЛЮЧЕНИЕ"; echo "f 10.77.4.2 f@x.ru никогда"; echo "client1 10.77.4.5 - 2026-11-27 11:11:11" ;;
    *) echo "туннель молчит" >&2; exit 1 ;;
  esac ;;
  reissue|resend|link|keyconf)
    n=$2
    case "$cell:$n" in
      2:f|2:client1|1:a) echo "готово $1 $n" ;;
      3:d) echo "FAIL d relay failed: Permission denied" >&2; exit 1 ;;
      *) echo "vampn: нет пользователя $n" >&2; exit 1 ;;
    esac ;;
  users) [[ ${MCFAIL:-} == "$cell" ]] && { echo "ячейка молчит" >&2; exit 1; }; echo "готово $1" ;;
  mirror|resendall) echo "готово $1" ;;
esac
MCEOF
sed -i "s|@CALLS@|$MC/calls|" "$MC/fakeself"; chmod +x "$MC/fakeself"; : > "$MC/calls"
l_out=$(SELF=$MC/fakeself list_all 2>&1)
ok "list: пользователи всех ответивших ячеек с номером ячейки, служебный homeserv не показан" '[[ $l_out == *"ЯЧЕЙКА"* && $l_out =~ a[[:space:]]+1[[:space:]]+10.77.0.2 && $l_out =~ f[[:space:]]+2[[:space:]]+10.77.4.2 && $l_out =~ client1[[:space:]]+2[[:space:]]+10.77.4.5 && $l_out != *homeserv* && $l_out == *"2026-11-27 10:00:00"* ]]'
ok "list: пользователь из users.conf, которого нет на сервере, помечен; не ответившая и неактивная ячейки показаны по users.conf" '[[ $l_out =~ z[[:space:]]+2[[:space:]]+-[[:space:]]+z@x.ru[[:space:]]+ещё\ не\ создан && $l_out =~ d[[:space:]]+3[[:space:]]+-[[:space:]]+d@x.ru[[:space:]]+ячейка\ не\ отвечает && $l_out =~ g[[:space:]]+4[[:space:]]+-[[:space:]]+g@x.ru[[:space:]]+ячейка\ не\ активна && $l_out == *"Всего пользователей: 6"* && $l_out == *"ячейки 3"* ]]'
ok "list: неактивную ячейку 4 не опрашивали" '! grep -q "cell=4" $MC/calls'
: > "$MC/calls"
r_out=$(SELF=$MC/fakeself user_route reissue f 2>$MC/err); r_rc=$?
ok "reissue: пользователь ячейки 2 найден по users.conf, сразу в нужной ячейке, ячейка названа в stderr" '[[ $r_rc == 0 && $r_out == "готово reissue f" && $(cat $MC/err) == *"[ячейка 2]"* && $(grep -c "reissue" $MC/calls) == 1 ]]'
: > "$MC/calls"
r_out=$(SELF=$MC/fakeself user_route keyconf client1 2>$MC/err); r_rc=$?
ok "keyconf: пользователя нет в users.conf (завели на сервере) - ищется по ячейкам, вывод чистый (без пометок в stdout)" '[[ $r_rc == 0 && $r_out == "готово keyconf client1" && $(grep -c "cell=1 keyconf" $MC/calls) == 1 && $(grep -c "cell=2 keyconf" $MC/calls) == 1 ]]'
r_out=$(SELF=$MC/fakeself user_route link nobody 2>&1); r_rc=$?
ok "link: такого пользователя нигде нет - понятный отказ" '[[ $r_rc != 0 && $r_out == *"нет пользователя nobody ни в одной ячейке"* ]]'
: > "$MC/calls"
r_out=$(SELF=$MC/fakeself user_route resend d 2>&1); r_rc=$?
ok "resend: ошибка в ячейке пользователя (не «нет пользователя») - показана, другие ячейки не пробуются" '[[ $r_rc != 0 && $r_out == *"relay failed"* && $r_out == *"ячейка 3"* ]] && ! grep -q "cell=1" $MC/calls'
ok "плохое имя отклоняется" '! (SELF=$MC/fakeself user_route resend "a b") >/dev/null 2>&1 && ! (SELF=$MC/fakeself user_route resend "") >/dev/null 2>&1'
: > "$MC/calls"
SELF=$MC/fakeself all_cells users >/dev/null 2>&1
ok "users/mirror: выполняются для каждой активной ячейки (1, 2, 3), неактивная пропущена" 'grep -q "cell=1 users" $MC/calls && grep -q "cell=2 users" $MC/calls && grep -q "cell=3 users" $MC/calls && ! grep -q "cell=4" $MC/calls'
printf 'a a@x.ru\nf f@x.ru 2\n' > "$S/users.conf"; : > "$MC/calls"
SELF=$MC/fakeself all_cells resendall skipempty >/dev/null 2>&1
ok "resendall: ячейки без пользователей пропускаются" 'grep -q "cell=1 resendall" $MC/calls && grep -q "cell=2 resendall" $MC/calls && ! grep -q "cell=3" $MC/calls'

# -- mailstatus: пользователи всех ячеек, журнал каждой
VAMPN_CELLS_STATE=$T/cs; mkdir -p "$T/cs/2"; : > "$STATE/mail-status.tsv"
printf '%s\t%s\t%s\t%s\t%s\t%s\n' 1000 a a@x.ru key ok "" >> "$STATE/mail-status.tsv"
printf '%s\t%s\t%s\t%s\t%s\t%s\n' 1000 f f@x.ru key fail "SMTP: отказ" >> "$T/cs/2/mail-status.tsv"
m_out=$(mailstatus 2>&1); m_rc=$?
ok "mailstatus: пользователь ячейки 2 читается из журнала ячейки 2 и показан с номером ячейки" '[[ $m_rc == 1 && $m_out =~ f[[:space:]]+2[[:space:]]+f@x.ru && $m_out == *"НЕ УШЛО: SMTP: отказ"* && $m_out =~ a[[:space:]]+1[[:space:]]+a@x.ru ]]'
unset VAMPN_CELLS_STATE
# -- move: принудительный перенос пользователей в другую ячейку
printf '# все\na a@x.ru\nf f@x.ru 2\nz z@x.ru 2\nd d@x.ru 3\ng g@x.ru 4\n' > "$S/users.conf"; rm -f "$S"/users.conf.bak.*; : > "$MC/calls"
m_out=$(SELF=$MC/fakeself move_main f 3 2>&1); m_rc=$?
ok "move: f переехал из ячейки 2 в 3, остальные строки и комментарий на месте, копия списка сохранена" '[[ $m_rc == 0 ]] && grep -qx "f f@x.ru 3" $S/users.conf && grep -qx "z z@x.ru 2" $S/users.conf && grep -qx "a a@x.ru" $S/users.conf && grep -qx "# все" $S/users.conf && ls $S/users.conf.bak.* >/dev/null 2>&1 && [[ $m_out == *"f: ячейка 2 -> 3"* ]]'
ok "move: сначала применена новая ячейка (3), потом старая (2); остальные не тронуты" '[[ $(grep -n "cell=3 users" $MC/calls | head -1 | cut -d: -f1) -lt $(grep -n "cell=2 users" $MC/calls | head -1 | cut -d: -f1) ]] && ! grep -q "cell=1 users" $MC/calls'
cp "$S/users.conf" "$MC/users.before"; : > "$MC/calls"
m_out=$(SELF=$MC/fakeself move_main f 3 2>&1)
ok "move: уже в этой ячейке - переносить некого, ничего не применяется" '[[ $m_out == *"уже в ячейке 3"* && $m_out == *"переносить некого"* ]] && ! grep -q users $MC/calls && cmp -s $S/users.conf $MC/users.before'
m_out=$(SELF=$MC/fakeself move_main a 4 2>&1); m_rc=$?
ok "move: ячейка не «активна» - отказ, список не меняется" '[[ $m_rc != 0 && $m_out == *"не активна"* ]] && cmp -s $S/users.conf $MC/users.before'
m_out=$(SELF=$MC/fakeself move_main client1 3 2>&1); m_rc=$?
ok "move: пользователя нет в users.conf (завели на сервере) - отказ с объяснением" '[[ $m_rc != 0 && $m_out == *"client1 нет в"* ]] && cmp -s $S/users.conf $MC/users.before'
m_out=$(SELF=$MC/fakeself move_main a 9 2>&1); m_rc=$?
ok "move: нет такой ячейки, плохие параметры - отказ" '[[ $m_rc != 0 ]] && ! (SELF=$MC/fakeself move_main a) >/dev/null 2>&1 && ! (SELF=$MC/fakeself move_main a x) >/dev/null 2>&1 && ! (SELF=$MC/fakeself move_main "a b" 3) >/dev/null 2>&1'
sed -i 's/^CELL_LIMIT=.*/CELL_LIMIT=2/' "$CELLS_DIR/3.env"
m_out=$(SELF=$MC/fakeself move_main a z 3 2>&1); m_rc=$?
ok "move: в ячейке 3 лимит 2, там уже f и d - перенос отказан, список не меняется" '[[ $m_rc != 0 && $m_out == *"не хватит места"* ]] && cmp -s $S/users.conf $MC/users.before'
sed -i 's/^CELL_LIMIT=.*/CELL_LIMIT=1000/' "$CELLS_DIR/3.env"; : > "$MC/calls"
m_out=$(SELF=$MC/fakeself move_main a z a 2 2>&1); m_rc=$?
ok "move: несколько имён (повтор игнорируется): a (из 1) и z (уже в 2) - переехал только a, применены ячейки 2 и 1" '[[ $m_rc == 0 ]] && grep -qx "a a@x.ru 2" $S/users.conf && grep -qx "z z@x.ru 2" $S/users.conf && grep -q "cell=2 users" $MC/calls && grep -q "cell=1 users" $MC/calls && [[ $m_out == *"перенесено: 1"* ]]'
cp "$S/users.conf" "$MC/users.before"; : > "$MC/calls"
m_out2=$(MCFAIL=2 SELF=$MC/fakeself move_main d 2 2>&1); m_rc2=$?
ok_keep=$(cmp -s $S/users.conf $MC/users.before && echo yes)
m_out=$(MCFAIL=3 SELF=$MC/fakeself move_main d 2 2>&1); m_rc=$?
ok "move: новая ячейка не ответила - users.conf возвращён, ничего не изменено" '[[ $m_rc2 != 0 && $m_out2 == *"не приняла список"* && $ok_keep == yes ]]'
ok "move: старая ячейка не ответила - перенос состоялся, об этом честно сказано (уберётся сама)" '[[ $m_rc == 0 && $m_out == *"убрать сейчас не вышло"* ]] && grep -qx "d d@x.ru 2" $S/users.conf'

# -- resend/reissue с homeserv: успех команды на сервере - код 0 (раньше resend возвращал 1 после «sent»)
( eval "$(sed -n '/^home_remote()/,/^}/p' "$FILE")"
  remote() { echo "remote $1" >> "$MC/calls"; return "${REMOTE_RC:-0}"; }; pull_mirror() { echo pull >> "$MC/calls"; }; key_local() { return 1; }
  : > "$MC/calls"; home_remote resend a; r1=$?; home_remote reissue a; r2=$?; REMOTE_RC=1 home_remote resend a >/dev/null 2>&1; r3=$?
  echo "$r1 $r2 $r3 $(grep -c pull "$MC/calls")" > "$MC/hr" )
ok "home_remote: resend и reissue при успехе дают код 0, при ошибке сервера - ошибку; mirror после reissue" '[[ $(cat $MC/hr) == "0 0 1 1" ]]'
rm -f "$CELLS_DIR"/[234].env

# ====================================================================================================
echo "== 19. выход ботов (tg) в Telegram: vampn bots и ключ выхода на сервере ячейки (на заглушках)"
BT=$T/bt; rm -rf "$BT"; mkdir -p "$BT"
TGKEY='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'
TG_ENV=$BT/vampn.env; TG_KEY_PUB=$BT/vampn.key.pub; echo "$TGKEY homeserv-tg" > "$TG_KEY_PUB"
tg_env_reset() { printf '# x\nTG_EXIT_HOST=10.77.0.1\nTG_EXIT_PORT=22\nTG_EXIT_USER=tgtunnel\n' > "$TG_ENV"; }
tg() { echo "tg $*" >> "$BT/calls"
  case ${1:-} in
    -ip) local h="" u=root p=22; shift
         while (( $# )); do case $1 in -u) u=$2; shift 2 ;; -p) p=$2; shift 2 ;; --same-key|--no-wait) shift ;; *) h=$1; shift ;; esac; done
         printf 'TG_EXIT_HOST=%s\nTG_EXIT_PORT=%s\nTG_EXIT_USER=%s\n' "$h" "$p" "$u" > "$TG_ENV" ;;
    -t)  if [[ ${TG_PROBE:-tunnel} == flaky ]]; then local k=$(( $(cat "$BT/k" 2>/dev/null || echo 0) + 1 )); echo $k > "$BT/k"; (( k % 3 == 0 )) && echo "Telegram: OK, ответ 0.19 с (HTTP 302), путь: туннель" || echo "Telegram: OK, ответ 0.2 с (HTTP 302), путь: напрямую, туннель не ответил (TimeoutError)"
         elif [[ ${TG_PROBE:-tunnel} == tunnel ]]; then echo "Telegram: OK, ответ 0.19 с (HTTP 302), путь: туннель"
         else echo "Telegram: OK, ответ 5.2 с (HTTP 302), путь: напрямую, туннель не ответил (TimeoutError)"; fi ;;
  esac; return 0; }
printf '#!/bin/bash\necho "cell=${VAMPN_CELL:-} $*" >> %s/calls\n[[ -n ${BOTSPREP_FAIL:-} ]] && { echo "vampn: команда не разрешена: tgexit" >&2; exit 1; }\nexit 0\n' "$BT" > "$BT/fakeself"; chmod +x "$BT/fakeself"
printf 'CELL_NAME=vampn_2\nCELL_NET=10.77.4\nCELL_LIMIT=1000\nCELL_IP=203.0.113.9\nCELL_STATE=активна\n' > "$CELLS_DIR/2.env"
printf 'a a@x.ru\nb b@x.ru 2\n' > "$S/users.conf"

tg_env_reset
ok "bots_cell: выход 10.77.0.1 - ячейка 1, 10.77.4.1 - ячейка 2, посторонний адрес - пусто" '[[ $(bots_cell) == 1 ]] && sed -i s/10.77.0.1/10.77.4.1/ $TG_ENV && [[ $(bots_cell) == 2 ]] && sed -i s/10.77.4.1/8.8.8.1/ $TG_ENV && [[ -z $(bots_cell) ]]'
tg_env_reset
ok "cells: столбец БОТЫ - 1 у ячейки, через которую ходят боты, у остальных 0" 't=$(cells_main); head -1 <<<"$t" | grep -q "БОТЫ$" && grep -qP "^1\tvampn\t.*\t1$" <<<"$t" && grep -qP "^2\tvampn_2\t.*\t0$" <<<"$t"'
b_out=$(bots_main 2>&1)
ok "bots без номера: показывает текущий выход и ячейку" '[[ $b_out == *"tgtunnel@10.77.0.1"* && $b_out == *"ячейка 1"* ]]'
: > "$BT/calls"; b_out=$(SELF=$BT/fakeself bots_main 2 2>&1); b_rc=$?
ok "bots 2: ключ выхода tg отправлен на сервер ячейки 2 (команда botsprep в ячейке 2)" '[[ $b_rc == 0 ]] && grep -qx "cell=2 botsprep $TGKEY" $BT/calls'
ok "bots 2: tg переключён на 10.77.4.1, пользователь tgtunnel, прежний ключ" 'grep -qx "tg -ip 10.77.4.1 -u tgtunnel -p 22 --same-key --no-wait" $BT/calls && [[ $(bots_cell) == 2 ]] && grep -qx TG_EXIT_USER=tgtunnel $TG_ENV'
ok "bots 2: итог сообщён и уведомление ушло в Telegram" '[[ $b_out == *"переведены на ячейку 2"* ]] && grep -q "^tg notify alerts" $BT/calls'
: > "$BT/calls"; b_out=$(SELF=$BT/fakeself bots_main 2 2>&1); b_rc=$?
ok "bots 2 повторно: боты уже там - ничего не трогается" '[[ $b_rc == 0 && $b_out == *"уже ходят"* ]] && ! grep -q "^tg -ip" $BT/calls && ! grep -q botsprep $BT/calls'
ok "bots_probe снимает паузу tunnel_down у tg перед пробой (иначе одна неудача портила бы остальные пробы)" 'mkdir -p $BT/st; touch $BT/st/tunnel_down; TG_STATE=$BT/st bots_probe; [[ ! -e $BT/st/tunnel_down ]]'
tg_env_reset; : > "$BT/calls"; rm -f "$BT/k"; TG_PROBE=flaky; b_out=$(SELF=$BT/fakeself bots_main 2 2>&1); b_rc=$?; unset TG_PROBE
ok "bots: туннель отвечает редко (2 из 6) - выход переведён, с предупреждением о нестабильности, назад не откатывается" '[[ $b_rc == 0 && $b_out == *"2 из 6"* && $b_out == *"ВНИМАНИЕ"* && $(bots_cell) == 2 && $(grep -c "^tg -ip" $BT/calls) == 1 ]]'
tg_env_reset; : > "$BT/calls"; TG_PROBE=direct; b_out=$(SELF=$BT/fakeself bots_main 2 2>&1); b_rc=$?; unset TG_PROBE
ok "bots: через новую ячейку Telegram не отвечает - выход возвращён на прежний, команда с ошибкой" '[[ $b_rc != 0 && $b_out == *"возвращён"* && $(grep -c "^tg -ip" $BT/calls) == 2 ]] && grep -qx TG_EXIT_HOST=10.77.0.1 $TG_ENV && grep -qx TG_EXIT_USER=tgtunnel $TG_ENV'
tg_env_reset; : > "$BT/calls"; b_out=$(BOTSPREP_FAIL=1 SELF=$BT/fakeself bots_main 2 2>&1); b_rc=$?
ok "bots: сервер ячейки не принял ключ (на нём старый vampn) - tg не трогается, понятная ошибка" '[[ $b_rc != 0 && $b_out == *"не принял ключ выхода"* && $b_out == *"vampn deploy"* ]] && ! grep -q "^tg -ip" $BT/calls && grep -qx TG_EXIT_HOST=10.77.0.1 $TG_ENV'
sed -i 's/^CELL_STATE=.*/CELL_STATE=ошибка/' "$CELLS_DIR/2.env"; : > "$BT/calls"
ok "bots: ячейка не активна, несуществующая, плохой номер, не из главного режима - отказ, tg не трогается" '! (SELF=$BT/fakeself bots_main 2) >/dev/null 2>&1 && ! (SELF=$BT/fakeself bots_main 9) >/dev/null 2>&1 && ! (SELF=$BT/fakeself bots_main x) >/dev/null 2>&1 && ! (SELF=$BT/fakeself bots_main "2 3") >/dev/null 2>&1 && ! grep -q "^tg -ip" $BT/calls'
sed -i 's/^CELL_STATE=.*/CELL_STATE=активна/' "$CELLS_DIR/2.env"
ok "bots: запуск с VAMPN_CELL (ячейка не 1) отклоняется" '! (CELL=2 SELF=$BT/fakeself bots_main 2) >/dev/null 2>&1'
mv "$TG_KEY_PUB" "$TG_KEY_PUB.x"; tg_env_reset
ok "bots: нет ключа выхода tg - отказ с подсказкой tg -k" 'b=$(SELF=$BT/fakeself bots_main 2 2>&1); r=$?; [[ $r != 0 && $b == *"tg -k"* ]]'
mv "$TG_KEY_PUB.x" "$TG_KEY_PUB"

# -- сервер ячейки: tgexit заводит пользователя tgtunnel (без оболочки и пароля), ключ ограничен пробросом на api.telegram.org:443
( eval "$(sed -n '/^srv_tgexit()/,/^}/p' "$FILE")"
  H=$BT/home; mkdir -p "$H"; STATE=$BT/st; mkdir -p "$STATE"
  srv_log() { :; }; id() { [[ -f $BT/user_exists ]]; }
  useradd() { echo "useradd $*" >> "$BT/ua"; touch "$BT/user_exists"; }
  getent() { echo "tgtunnel:x:998:998::$H:/usr/sbin/nologin"; }
  install() { mkdir -p "${@: -1}"; }; chown() { :; }
  srv_tgexit ssh-ed25519 "${TGKEY#* }" > "$BT/o1" 2>&1; echo $? > "$BT/rc1"
  cp "$H/.ssh/authorized_keys" "$BT/ak1"
  srv_tgexit ssh-ed25519 "${TGKEY#* }" > "$BT/o2" 2>&1; echo $? > "$BT/rc2"
  ( srv_tgexit ssh-rsa "${TGKEY#* }" ) >/dev/null 2>&1; echo $? > "$BT/rc3"
  ( srv_tgexit ssh-ed25519 'AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9;touch' ) >/dev/null 2>&1; echo $? > "$BT/rc4"
  ( srv_tgexit ssh-ed25519 AAAA ) >/dev/null 2>&1; echo $? > "$BT/rc5"
  ( srv_tgexit ) >/dev/null 2>&1; echo $? > "$BT/rc6" )
ok "tgexit: пользователь tgtunnel заводится без оболочки и пароля, один раз" '[[ $(cat $BT/rc1) == 0 && $(cat $BT/rc2) == 0 && $(grep -c useradd $BT/ua) == 1 ]] && grep -Fqx "useradd -m -s /usr/sbin/nologin -p * tgtunnel" $BT/ua && grep -q "^ok tgtunnel" $BT/o1'
ok "tgexit: ключ записан одной строкой: restrict, только проброс на api.telegram.org:443, права 600; повтор ничего не дублирует" '[[ $(cat $BT/ak1) == "restrict,port-forwarding,permitopen=\"api.telegram.org:443\" $TGKEY homeserv-tg" ]] && [[ $(wc -l < $BT/home/.ssh/authorized_keys) == 1 && $(stat -c %a $BT/home/.ssh/authorized_keys) == 600 ]]'
ok "tgexit: чужой тип ключа, мусор в ключе, короткий ключ и пустой вызов отклоняются" '[[ $(cat $BT/rc3) != 0 && $(cat $BT/rc4) != 0 && $(cat $BT/rc5) != 0 && $(cat $BT/rc6) != 0 ]] && [[ $(cat $BT/ak1) == "$(cat $BT/home/.ssh/authorized_keys)" ]] && [[ ! -e touch ]]'
# -- принудительная команда ключа homeserv: tgexit в списке разрешённых, остальное по-прежнему нет
( eval "$(sed -n '/^server_main()/,/^}/p' "$FILE")"
  data_init() { :; }; printf '#!/bin/bash\necho "$*"\n' > "$BT/fs2"; chmod +x "$BT/fs2"; SELF=$BT/fs2
  ( SSH_ORIGINAL_COMMAND="tgexit ssh-ed25519 AAAAB comment" server_main remote ) > "$BT/d1" 2>&1
  ( SSH_ORIGINAL_COMMAND="bash -c id" server_main remote ) > "$BT/d2" 2>&1
  ( SSH_ORIGINAL_COMMAND="tgexit x; touch $BT/pwned" server_main remote ) > "$BT/d3" 2>&1 )
ok "remote: tgexit с ключом передаётся скрипту как два аргумента; посторонние команды не разрешены; подстановка в ключе ничего не выполняет" '[[ $(cat $BT/d1) == "tgexit ssh-ed25519 AAAAB" ]] && grep -q "команда не разрешена: bash" $BT/d2 && [[ ! -e $BT/pwned ]]'
# -- ячейка без пользователей: пустой users.conf на сервере не должен ронять синхронизацию («want: unbound variable» каждую минуту)
: > "$BT/empty.conf"
( eval "$(sed -n '/^sync_users()/,/^}/p' "$FILE" | sed "s#/etc/vampn/users.conf#$BT/empty.conf#")"
  CL=$BT/cl; mkdir -p "$CL"; set -u; sync_users > "$BT/su" 2>&1; echo $? > "$BT/su_rc" )
ok "sync_users: пустой список (в ячейке нет пользователей) - код 0, «пуст - никого не удаляю», без unbound variable" '[[ $(cat $BT/su_rc) == 0 ]] && grep -q "пуст - никого не удаляю" $BT/su && ! grep -q "unbound" $BT/su'
ok "все declare -A в скрипте с начальным значением =() (пустой массив при set -u иначе падает)" '! grep -E "^[[:space:]]*(local|declare) -A " "$FILE" | grep -v -- "=()"'
# -- 20. замена сервера ячейки: тот же слот, новый сервер; неудача возвращает всё как было
echo "== 20. замена сервера ячейки (vampn cellswap): новая аренда в том же слоте, откат при неудаче (на заглушках)"
SW=$T/sw; rm -rf "$SW"; mkdir -p "$SW/state"; VAMPN_CELLS_STATE=$SW/state; SWAP_DIR=$SW/swap
swap_prep2() { # прежняя ячейка 2: сервер 555, адрес 198.51.100.5
  rm -rf "$SW/swap" "$SPAWN_DIR"; mkdir -p "$SPAWN_DIR"; : > "$CALLS"; : > "$BT/calls"; : > "$TWLOG"; rm -f "$S/ip_given"
  printf 'CELL_NAME=vampn_2\nCELL_NET=10.77.4\nCELL_LIMIT=1000\nCELL_ACCOUNT=main\nCELL_SERVER_ID=555\nCELL_IP=198.51.100.5\nCELL_STATE=активна\n' > "$CELLS_DIR/2.env"
  printf 'TIMEWEB_TOKEN=tok-main-0000000000000000\nTIMEWEB_SERVER_ID=555\n' > "$CELLS_DIR/2.timeweb.env"
  printf '[Interface]\nPrivateKey = OLD\n\n[Peer]\nEndpoint = 198.51.100.5:41234\n' > "$AWG_DIR/vampn2.conf"
  echo "10.77.4.1 ssh-ed25519 AAAAOLDHOST" > "$CELLS_DIR/2.known_hosts"
  printf 'ssh-ed25519 AAAAOTHER other\nrestrict,from="10.77.4.1",command="/usr/local/sbin/vampn mail" ssh-ed25519 AAAAOLDRELAY vampn-mailrelay-2\n' > "$HOME_AK"
  TW_SERVERS='{"servers":[{"id":555,"name":"vampn_2"}]}'; tg_env_reset; printf 'a a@x.ru\nb b@x.ru 2\n' > "$S/users.conf"
}
swap_prep1() { # прежняя ячейка 1 (старый вид файлов): сервер 1, адрес 198.51.100.1
  rm -rf "$SW/swap" "$SPAWN_DIR"; mkdir -p "$SPAWN_DIR"; : > "$CALLS"; : > "$BT/calls"; : > "$TWLOG"; rm -f "$S/ip_given" "$CELLS_DIR"/1.* "$CELLS_DIR"/2.*
  printf 'TIMEWEB_TOKEN=tok-main-0000000000000000\nTIMEWEB_SERVER_ID=1\n' > "$ETC_DIR/timeweb.env"
  printf '[Interface]\nPrivateKey = OLD\n\n[Peer]\nEndpoint = 198.51.100.1:41234\n' > "$AWG_DIR/vampn.conf"
  echo "10.77.0.1 ssh-ed25519 AAAAOLD1" > "$ETC_DIR/known_hosts_1"; : > "$HOME_AK"
  TW_SERVERS='{"servers":[{"id":1,"name":"vampn"}]}'; tg_env_reset; printf 'a a@x.ru\n' > "$S/users.conf"
}
swap_prep2; SPAWN_RETRY_WAIT=0
( SELF=$T/fakeself2 swap_run 2 main ) >/dev/null 2>&1
ok "cellswap 2: готово, состояние done" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]]'
ok "cellswap 2: новый сервер в том же слоте - сеть 10.77.4, имя vampn_2_2 (vampn_2 занято), старая ячейка не плодит новую" 'b=$(grep "^POST /servers " "$TWLOG" | sed "s/^POST \/servers //"); [[ $(jq -r .name <<<"$b") == vampn_2_2 ]] && [[ ! -f $CELLS_DIR/3.env ]] && ( . "$CELLS_DIR/2.env"; [[ $CELL_NET == 10.77.4 && $CELL_STATE == активна ]] )'
ok "cellswap 2: ячейка указывает на новый сервер (777, 203.0.113.9), туннель и отпечаток новые" '( . "$CELLS_DIR/2.env"; [[ $CELL_SERVER_ID == 777 && $CELL_IP == 203.0.113.9 ]] ) && grep -q "^TIMEWEB_SERVER_ID=777$" $CELLS_DIR/2.timeweb.env && grep -q "^Endpoint = 203.0.113.9:41234$" $AWG_DIR/vampn2.conf && grep -q AAAAHOSTKEY $CELLS_DIR/2.known_hosts && ! grep -q AAAAOLDHOST $CELLS_DIR/2.known_hosts'
ok "cellswap 2: прежний сервер 555 удалён в Timeweb, новый (777) цел" 'grep -q "^DELETE /servers/555" "$TWLOG" && ! grep -q "^DELETE /servers/777" "$TWLOG"'
ok "cellswap 2: ключ почты - одна строка и новая (старая убрана), чужие ключи на месте" '[[ $(grep -c "vampn-mailrelay-2$" $HOME_AK) == 1 ]] && grep -q "AAAARELAY vampn-mailrelay-2$" $HOME_AK && ! grep -q AAAAOLDRELAY $HOME_AK && grep -q AAAAOTHER $HOME_AK'
ok "cellswap 2: пользователям отправлены новые ключи (users, mirror), сторож ячейки включён, тайник убран, уведомление ушло" 'grep -q "^self users" $CALLS && grep -q "enable --now vampn-cell@2.timer" $CALLS && [[ ! -e $SWAP_DIR/2 ]] && grep -q "^tg notify alerts.*ячейка 2: сервер заменён" $BT/calls'
ok "cellswap 2: прежний сервер остановлен до замены (туннель и сторож), счёт пользователей прежний" 'grep -q "disable --now vampn-cell@2.timer" $CALLS && grep -q "stop awg-quick@vampn2" $CALLS && [[ $(cell_users 2) == 1 ]]'

# -- неудача: новый сервер не заработал - прежняя ячейка и её сервер возвращены, лишний сервер удалён
swap_prep2; INSTALL_FAIL=1; SPAWN_TRIES=2
( SELF=$T/fakeself2 swap_run 2 main ) >/dev/null 2>&1; unset INSTALL_FAIL SPAWN_TRIES
ok "cellswap 2, неудача: состояние failed, прежний сервер 555 не удалялся, оба новых (по 777) удалены" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ! grep -q "^DELETE /servers/555" "$TWLOG" && [[ $(grep -c "^DELETE /servers/777" "$TWLOG") == 2 ]]'
ok "cellswap 2, неудача: файлы ячейки как были (сервер 555, адрес 198.51.100.5, прежний отпечаток, ключ почты)" '( . "$CELLS_DIR/2.env"; [[ $CELL_SERVER_ID == 555 && $CELL_IP == 198.51.100.5 && $CELL_STATE == активна ]] ) && grep -q "^TIMEWEB_SERVER_ID=555$" $CELLS_DIR/2.timeweb.env && grep -q "^Endpoint = 198.51.100.5:41234$" $AWG_DIR/vampn2.conf && grep -q AAAAOLDHOST $CELLS_DIR/2.known_hosts && grep -q "AAAAOLDRELAY vampn-mailrelay-2$" $HOME_AK && [[ $(grep -c "vampn-mailrelay-2$" $HOME_AK) == 1 ]] && grep -q AAAAOTHER $HOME_AK'
ok "cellswap 2, неудача: прежний туннель и сторож запущены обратно, об этом тревога" 'grep -q "start awg-quick@vampn2" $CALLS && grep -q "enable --now vampn-cell@2.timer" $CALLS && grep -q "^tg notify alerts.*замена сервера ячейки 2 не удалась" $BT/calls'

# -- боты шли через заменяемую ячейку: сначала уходят на другую
swap_prep2; printf '# x\nTG_EXIT_HOST=10.77.4.1\nTG_EXIT_PORT=22\nTG_EXIT_USER=tgtunnel\n' > "$TG_ENV"
( SELF=$T/fakeself2 swap_run 2 main ) >/dev/null 2>&1
ok "cellswap 2: боты ходили через эту ячейку - переведены на ячейку 1 до замены и там остались" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done && $(bots_cell) == 1 ]] && grep -q "переведены на ячейку 1" "$SPAWN_DIR/job.log" && grep -q "^tg -ip 10.77.0.1 " $BT/calls && grep -q "^self botsprep" $CALLS && grep -q "^tg notify alerts.*ячейка 2: сервер заменён.*вернуть: vampn bots 2" $BT/calls'
swap_prep2; printf '# x\nTG_EXIT_HOST=10.77.4.1\nTG_EXIT_PORT=22\nTG_EXIT_USER=tgtunnel\n' > "$TG_ENV"; TG_PROBE=direct
( SELF=$T/fakeself2 swap_run 2 main ) >/dev/null 2>&1; unset TG_PROBE
ok "cellswap 2: боты на другую ячейку не перешли - замена всё равно идёт, боты остаются на ней, выход заводится на новом сервере" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done && $(bots_cell) == 2 && $(grep -c "^self botsprep" $CALLS) == 2 ]] && grep -q "не перешли" "$SPAWN_DIR/job.log" && grep -q "заведён на новом сервере" "$SPAWN_DIR/job.log" && ( . "$CELLS_DIR/2.env"; [[ $CELL_SERVER_ID == 777 ]] )'

# -- ячейка 1 (старый вид файлов: timeweb.env, known_hosts_1, туннель vampn, vampn.timer)
swap_prep1
( SELF=$T/fakeself2 swap_run 1 main ) >/dev/null 2>&1
ok "cellswap 1: готово, сервер vampn_1 в сети 10.77.0 (имя vampn занято не нашим именем - берётся vampn_1)" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]] && b=$(grep "^POST /servers " "$TWLOG" | sed "s/^POST \/servers //") && [[ $(jq -r .name <<<"$b") == vampn_1 ]]'
ok "cellswap 1: прежние файлы ячейки 1 обновлены (timeweb.env на сервер 777, токен тот же, отпечаток known_hosts_1, туннель vampn)" 'grep -q "^TIMEWEB_SERVER_ID=777$" $ETC_DIR/timeweb.env && grep -q "^TIMEWEB_TOKEN=tok-main-0000000000000000$" $ETC_DIR/timeweb.env && grep -q AAAAHOSTKEY $ETC_DIR/known_hosts_1 && ! grep -q AAAAOLD1 $ETC_DIR/known_hosts_1 && grep -q "^Endpoint = 203.0.113.9:41234$" $AWG_DIR/vampn.conf'
ok "cellswap 1: служебных файлов ячейки 2+ (1.env, 1.timeweb.env, vampn-cell@1) не осталось, сторож vampn.timer запущен, туннель vampn" '[[ ! -e $CELLS_DIR/1.env && ! -e $CELLS_DIR/1.timeweb.env && ! -e $CELLS_DIR/1.known_hosts ]] && ! grep -q "vampn-cell@1" $CALLS && grep -q "start vampn.timer" $CALLS && grep -q "stop vampn.timer" $CALLS && grep -q "stop awg-quick@vampn$" $CALLS'
ok "cellswap 1: прежний сервер 1 удалён, новый цел" 'grep -q "^DELETE /servers/1 " "$TWLOG" && ! grep -q "^DELETE /servers/777" "$TWLOG"'
swap_prep1; INSTALL_FAIL=1; SPAWN_TRIES=2
( SELF=$T/fakeself2 swap_run 1 main ) >/dev/null 2>&1; unset INSTALL_FAIL SPAWN_TRIES
ok "cellswap 1, неудача: timeweb.env (сервер 1), known_hosts_1 и туннель vampn как были, ячейка 1 не превратилась в «1.env»" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && grep -q "^TIMEWEB_SERVER_ID=1$" $ETC_DIR/timeweb.env && grep -q AAAAOLD1 $ETC_DIR/known_hosts_1 && grep -q "^Endpoint = 198.51.100.1:41234$" $AWG_DIR/vampn.conf && [[ ! -e $CELLS_DIR/1.env && ! -e $CELLS_DIR/1.timeweb.env ]] && ! grep -q "^DELETE /servers/1 " "$TWLOG" && grep -q "start vampn.timer" $CALLS && [[ $(grep -c "^DELETE /servers/777" "$TWLOG") == 2 ]]'

# -- запуск: подтверждение, проверки, пользователи, не заведённые в users.conf
swap_prep2; printf '#!/bin/bash\necho "$*" >> %s/swapcalls\n' "$SW" > "$SW/fs"; chmod +x "$SW/fs"; : > "$SW/swapcalls"
mkdir -p "$SW/state/2/mirror/clients"; : > "$SW/state/2/mirror/clients/b.env"; : > "$SW/state/2/mirror/clients/homeserv.env"
ok "cellswap без --yes: отказ с объяснением про платный сервер и новые ключи, ничего не запускается" 'o=$(VAMPN_NO_SYSTEMD=1 SELF=$SW/fs swap_main 2 2>&1); r=$?; [[ $r != 0 && $o == *"--yes"* && $o == *"платный"* && ! -s $SW/swapcalls ]]'
ok "cellswap: плохой и несуществующий номер, лишний параметр - отказ" '! (VAMPN_NO_SYSTEMD=1 SELF=$SW/fs swap_main x --yes) >/dev/null 2>&1 && ! (VAMPN_NO_SYSTEMD=1 SELF=$SW/fs swap_main 9 --yes) >/dev/null 2>&1 && ! (VAMPN_NO_SYSTEMD=1 SELF=$SW/fs swap_main 2 --yes --zzz) >/dev/null 2>&1 && ! (VAMPN_NO_SYSTEMD=1 SELF=$SW/fs swap_main) >/dev/null 2>&1 && [[ ! -s $SW/swapcalls ]]'
ok "cellswap: нет кабинета ячейки - отказ" 'sed -i "s/^CELL_ACCOUNT=.*/CELL_ACCOUNT=nosuch/" $CELLS_DIR/2.env; ! (VAMPN_NO_SYSTEMD=1 SELF=$SW/fs swap_main 2 --yes) >/dev/null 2>&1; sed -i "s/^CELL_ACCOUNT=.*/CELL_ACCOUNT=main/" $CELLS_DIR/2.env; [[ ! -s $SW/swapcalls ]]'
: > "$SW/state/2/mirror/clients/zed.env"
ok "cellswap: на сервере есть пользователь, которого нет в users.conf (zed) - отказ с его именем, без --force не запускается" 'o=$(VAMPN_NO_SYSTEMD=1 SELF=$SW/fs swap_main 2 --yes 2>&1); r=$?; [[ $r != 0 && $o == *zed* && $o == *"--force"* && $o != *" b "* && ! -s $SW/swapcalls ]]'
ok "cellswap: пользователь homeserv и записанные в users.conf (b) не считаются потерянными" '[[ $(swap_local_users 2) == zed ]]'
VAMPN_NO_SYSTEMD=1 SELF=$SW/fs swap_main 2 --yes --force > "$SW/o" 2>&1; r=$?
for i in $(seq 50); do [[ -s $SW/swapcalls ]] && break; command sleep 0.1; done
ok "cellswap --yes --force: уходит в фон командой cellswaprun N КАБИНЕТ, пишет как смотреть ход" '[[ $r == 0 && $(cat $SW/swapcalls) == "cellswaprun 2 main" ]] && grep -q "spawnstatus" $SW/o && [[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == queued ]]'
rm -f "$SW/state/2/mirror/clients/zed.env"; : > "$SW/swapcalls"
ok "cellswap: аренда или замена уже идёт - отказ, второй раз не запускается" '( exec 7>"$SPAWN_DIR/lock"; flock -n 7; VAMPN_NO_SYSTEMD=1 SELF=$SW/fs swap_main 2 --yes >/dev/null 2>&1 ); r=$?; [[ $r != 0 && ! -s $SW/swapcalls ]]'
ok "cellswap: запуск с VAMPN_CELL (ячейка не 1) отклоняется; команды cellswap и cellswaprun есть в диспетчере и справке" '! (CELL=2 VAMPN_NO_SYSTEMD=1 SELF=$SW/fs swap_main 2 --yes) >/dev/null 2>&1 && grep -q "cellswaprun) swap_run" "$FILE" && grep -q "cellswap)  shift; swap_main" "$FILE" && grep -q "vampn cellswap N --yes" "$FILE"'
ok "cellswap: без второго запуска swap_run при занятой замене (swap.lock)" 'swap_prep2; ( flock -n "$SPAWN_DIR/swap.lock" sleep 4 ) & lk=$!; for i in $(seq 30); do [[ -e $SPAWN_DIR/swap.lock ]] && break; command sleep 0.1; done; command sleep 0.3; ( SELF=$T/fakeself2 swap_run 2 main >/dev/null 2>&1 ); kill $lk 2>/dev/null; wait $lk 2>/dev/null; [[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ! grep -q "^POST /servers" "$TWLOG"'
rm -rf "$SW" "$CELLS_DIR"/1.* ; unset -f swap_prep1 swap_prep2; unset VAMPN_CELLS_STATE; printf 'TIMEWEB_TOKEN=tok-main-0000000000000000\nTIMEWEB_SERVER_ID=1\n' > "$ETC_DIR/timeweb.env"

rm -f "$CELLS_DIR"/2.env; unset -f tg; printf 'a a@x.ru\n' > "$S/users.conf"

unset -f twa ssh awg systemctl ssh-keyscan curl ssh-keygen

echo "== 21. одинаковые команды на homeserv и на сервере ячейки: add / del / conf / qr (на заглушках)"
A=$T/ad; rm -rf "$A"; mkdir -p "$A/cells" "$A/bk"
CELLS_DIR=$A/cells; VAMPN_USERS=$A/users.conf; VAMPN_BACKUP_DIR=$A/bk
eval "$(grep -E '^valid_name\(\)' "$FILE")"
printf 'CELL_STATE=активна\nCELL_LIMIT=1000\n' > "$A/cells/2.env"
printf 'CELL_STATE=строится\n' > "$A/cells/3.env"
printf '# список\nanna a@x.ru\nboris b@x.ru 2\nclara c@x.ru 2' > "$VAMPN_USERS"
printf '#!/bin/bash\necho "$VAMPN_CELL $*" >> %s/self.log\n[[ ${1:-} == keyconf ]] && echo "[Interface] key-$2"\nexit 0\n' "$A" > "$A/self"; chmod +x "$A/self"; SELF=$A/self
hadd() { ( home_add "$@" ) 2>&1; }
ok "add: без номера - в самую свободную готовую ячейку (в 1 одна запись, во 2 две - идёт в 1)" 'out=$(hadd dima d@x.ru); grep -q "^dima d@x.ru 1$" "$VAMPN_USERS" && grep -q "в ячейку 1" <<<"$out"'
ok "add: users.conf без перевода строки в конце не склеивает строки" 'grep -q "^clara c@x.ru 2$" "$VAMPN_USERS" && grep -q "^dima d@x.ru 1$" "$VAMPN_USERS"'
ok "add: после записи ячейка применяет список (VAMPN_CELL=N vampn users)" 'grep -q "^1 users$" "$A/self.log"'
ok "add: прежний users.conf сохранён рядом с копиями" '[[ -s $A/bk/users.conf.prev ]] && ! grep -q dima "$A/bk/users.conf.prev"'
ok "add: ячейка 3 не готова - не выбирается и не принимается явно" '! hadd eva e@x.ru 3 >/dev/null && ! grep -q "^eva " "$VAMPN_USERS"'
ok "add: явный номер готовой ячейки" 'hadd eva e@x.ru 2 >/dev/null; grep -q "^eva e@x.ru 2$" "$VAMPN_USERS"'
ok "add: уже есть такой пользователь - отказ, файл не меняется" 'b=$(md5sum < "$VAMPN_USERS"); ! hadd anna z@x.ru >/dev/null && [[ $(md5sum < "$VAMPN_USERS") == $b ]]'
ok "add: плохая почта и плохое имя - отказ" '! hadd fred fred >/dev/null && ! hadd "bad name" f@x.ru >/dev/null && ! grep -q "^fred" "$VAMPN_USERS"'
ok "add: лимит ячейки исчерпан - берётся другая" 'printf "CELL_STATE=активна\nCELL_LIMIT=1\n" > "$A/cells/2.env"; hadd gus g@x.ru >/dev/null; grep -q "^gus g@x.ru 1$" "$VAMPN_USERS"'
ok "add: нет ячейки со свободным местом - отказ, файл не меняется" 'printf "CELL_STATE=активна\nCELL_LIMIT=0\n" > "$A/cells/2.env"; sed -i "/^gus /d" "$VAMPN_USERS"; printf "gus g@x.ru 2\n" >> "$VAMPN_USERS"; b=$(md5sum < "$VAMPN_USERS"); printf "x" > /dev/null; lim1=$(cell_field 1 CELL_LIMIT); [[ $lim1 == 1000 ]] && ! (CELL_FORCE_FULL=1; cells_active() { echo 2; }; home_add hana h@x.ru) >/dev/null 2>&1 && [[ $(md5sum < "$VAMPN_USERS") == $b ]]'
printf 'CELL_STATE=активна\nCELL_LIMIT=1000\n' > "$A/cells/2.env"
: > "$A/self.log"
ok "del: убирает строку пользователя, комментарии и остальных не трогает, применяет в его ячейке" 'hadd_out=$( (home_del boris) 2>&1 ); ! grep -q "^boris " "$VAMPN_USERS" && grep -q "^# список$" "$VAMPN_USERS" && grep -q "^anna a@x.ru$" "$VAMPN_USERS" && grep -q "^2 users$" "$A/self.log" && grep -q "ячейка 2" <<<"$hadd_out"'
ok "del: нет такого пользователя - отказ" '! (home_del nobody) >/dev/null 2>&1'
ok "del: имя без пробелов совпадает точно (ann не трогает anna)" '! (home_del ann) >/dev/null 2>&1 && grep -q "^anna " "$VAMPN_USERS"'
ok "conf: на homeserv берёт ключ у ячейки пользователя (keyconf)" 'out=$( (home_conf conf anna) 2>&1 ); [[ $out == "[Interface] key-anna" ]]'
ok "qr: без qrencode - понятный отказ, с ним - вывод" 'if command -v qrencode >/dev/null; then (home_conf qr anna) 2>&1 | grep -q .; else ! (home_conf qr anna) >/dev/null 2>&1; fi'
ok "диспетчер: home_main принимает add и del, conf и qr идут через home_conf на homeserv" 'grep -q "add)        shift; home_add" "$FILE" && grep -q "del)        shift; home_del" "$FILE" && grep -q "conf|qr) home_conf" "$FILE"'
ok "сервер ячейки: служебные команды homeserv получают подсказку, а не «неизвестная команда»" 'grep -q "работает на homeserv" "$FILE" && grep -q "cellswaprun cellswapabort deploy" "$FILE"'
unset VAMPN_BACKUP_DIR; unset -f hadd

ok "ожидание ssh нового сервера считается по часам (SPAWN_SSH_WAIT, 5 минут), а не числом попыток" 'grep -q "SECONDS - t0 < \${SPAWN_SSH_WAIT:-300}" "$FILE" && ! grep -q "i < 120" "$FILE"'
ok "cellswapabort: есть в диспетчере и в списке служебных команд, без тайника отказ" 'grep -q "cellswapabort) swap_abort" "$FILE" && grep -q "cellswaprun cellswapabort deploy" "$FILE" && ! (SWAP_DIR=$T/nosuch; swap_abort 1) >/dev/null 2>&1'
ok "cellswapabort работает и когда замена убрала конфиг туннеля (роль определяется без него)" 'grep -q "== cellswapabort \]\]; *then ROLE=home" "$FILE"'
echo "== 22. install.sh: Debian 12/13 и Ubuntu 22.04+, режим аварийного сервера (функции на заглушках и render-only)"
instfn() { local f; for f in "$@"; do eval "$(sed -n "/^$f() {/,/^}/p" "$INS")"; done; }
osrel() { printf 'ID=%s\nVERSION_ID="%s"\nVERSION_CODENAME=%s\nPRETTY_NAME="%s %s"\n' "$1" "$2" "${3:-x}" "$1" "$2" > "$T/os-release"; }
oscheck() { ( OS_RELEASE_FILE=$T/os-release; instfn os_check; os_check ) >"$T/oscheck.out" 2>&1; }
osrel debian 12;  ok "install.sh: Debian 12 принимается" 'oscheck'
osrel debian 13;  ok "install.sh: Debian 13 принимается" 'oscheck'
osrel debian 11;  ok "install.sh: Debian 11 - отказ с названием системы" '! oscheck && grep -q "Debian 12 и новее и Ubuntu 22.04 и новее (здесь: debian 11)" "$T/oscheck.out"'
osrel ubuntu 22.04 jammy; ok "install.sh: Ubuntu 22.04 принимается" 'oscheck'
osrel ubuntu 24.04 noble; ok "install.sh: Ubuntu 24.04 принимается" 'oscheck'
osrel ubuntu 25.10 questing; ok "install.sh: Ubuntu 25.10 принимается (версии сравниваются как версии, не как строки)" 'oscheck'
osrel ubuntu 20.04 focal; ok "install.sh: Ubuntu 20.04 - отказ" '! oscheck'
osrel ubuntu 18.04 bionic; ok "install.sh: Ubuntu 18.04 - отказ" '! oscheck'
osrel centos 9; ok "install.sh: чужая система - отказ" '! oscheck'
osrel debian sid; ok "install.sh: Debian без номера версии - отказ, а не ошибка" '! oscheck'
ok "install.sh: нет /etc/os-release - отказ" '! ( OS_RELEASE_FILE=$T/нет-такого; instfn os_check; os_check ) >/dev/null 2>&1'
ok "install.sh: os_check запоминает систему (нужна для выбора заголовков и PPA)" '( OS_RELEASE_FILE=$T/os-release; osrel ubuntu 24.04 noble; instfn os_check; os_check; [[ $OS_ID == ubuntu && $OS_CODENAME == noble && $OS_VER == 24.04 ]] )'

# -- внешний интерфейс
wanf() { ( WAN_IF=${1:-}; ip() { if [[ ${ROUTE_OUT-x} == x ]]; then echo "default via 192.0.2.1 dev ens3 proto dhcp src 192.0.2.5 metric 100"; else echo "$ROUTE_OUT"; fi; }
  instfn detect_wan; detect_wan; echo "$WAN_IF" ); }
ok "install.sh: внешний интерфейс берётся из маршрута по умолчанию (ens3 у Ubuntu), а не eth0" '[[ $(wanf) == ens3 ]]'
ok "install.sh: интерфейс, заданный явно (WAN_IF), не перебивается" '[[ $(wanf enp1s0) == enp1s0 ]]'
ROUTE_OUT=""; ok "install.sh: маршрута нет - запасной eth0" '[[ $(wanf) == eth0 ]]'
ROUTE_OUT="default via 192.0.2.1 dev x;rm -rf"; ok "install.sh: странное имя интерфейса в правила не попадёт" '[[ $(wanf) == eth0 ]]'
unset ROUTE_OUT

# -- заголовки ядра и серия PPA
hdr() { ( OS_ID=$1; apt-cache() { return "${APT_RC:-0}"; }; uname() { echo 6.8.0-1-generic; }; dpkg() { echo amd64; }; instfn hdr_pkg; hdr_pkg ); }
ok "install.sh: заголовки - пакет под своё ядро, если он есть в репозитории" '[[ $(hdr ubuntu) == linux-headers-6.8.0-1-generic && $(hdr debian) == linux-headers-6.8.0-1-generic ]]'
APT_RC=100; ok "install.sh: у ядра облачного образа пакета нет - Ubuntu берёт linux-headers-generic" '[[ $(hdr ubuntu) == linux-headers-generic ]]'
ok "install.sh: то же на Debian - общий пакет linux-headers-ПЛАТФОРМА" '[[ $(hdr debian) == linux-headers-amd64 ]]'; unset APT_RC
ppa() { ( OS_ID=$1 OS_CODENAME=$2; curl() { return "${PPA_RC:-0}"; }; instfn ppa_series; ppa_series ); }
ok "install.sh: PPA Amnezia: Ubuntu 24.04 - noble" '[[ $(ppa ubuntu noble) == noble ]]'
ok "install.sh: PPA Amnezia: Ubuntu 22.04 - своя серия jammy, если она есть в PPA" '[[ $(ppa ubuntu jammy) == jammy ]]'
PPA_RC=22; ok "install.sh: PPA Amnezia: у серии нет Release - запасной noble" '[[ $(ppa ubuntu oracular) == noble ]]'; unset PPA_RC
ok "install.sh: PPA Amnezia: Debian всегда noble" '[[ $(ppa debian trixie) == noble ]]'

# -- режим файрвола аварийного сервера
emfw() { ( die() { echo "die: $*"; exit 1; }
  nft() { case "$*" in "list set inet filter em_ports") return "${NFT_SET:-1}" ;; "list ruleset") echo "${NFT_RULES:-}" ;; esac; return 0; }
  ufw() { [[ ${1:-} == status ]] && echo "${UFW_ST:-Status: inactive}"; return 0; }
  systemctl() { return "${FWD_ACTIVE:-1}"; }
  iptables() { echo "${IPT_INPUT:--P INPUT ACCEPT}"; }
  EM_FW=""; instfn em_fw_detect; em_fw_detect; echo "$EM_FW" ) 2>&1; }
ok "аварийный сервер: чужого файрвола нет - режим none" '[[ $(emfw) == none ]]'
NFT_SET=0; ok "аварийный сервер: в nftables есть набор em_ports (прежний аварийный сервер) - режим nftset" '[[ $(emfw) == nftset ]]'; unset NFT_SET
UFW_ST="Status: active"; ok "аварийный сервер: ufw включён - режим ufw" '[[ $(emfw) == ufw ]]'; unset UFW_ST
FWD_ACTIVE=0; ok "аварийный сервер: работает firewalld - отказ с объяснением" '[[ $(emfw) == *"die: "*firewalld* ]]'; unset FWD_ACTIVE
NFT_RULES=$'table inet filter {\n chain input {\n  type filter hook input priority filter; policy drop;\n }\n}'
ok "аварийный сервер: nftables с запретом на входящие - отказ, чужие правила не трогаем" '[[ $(emfw) == *"die: "*em_ports* ]]'
NFT_RULES=$'table ip filter {\n chain FORWARD {\n  type filter hook forward priority filter; policy drop;\n }\n}'
ok "аварийный сервер: запрет только на пересылку (Docker) - не мешает, режим none" '[[ $(emfw) == none ]]'; unset NFT_RULES
IPT_INPUT="-P INPUT DROP"; ok "аварийный сервер: iptables с запретом на входящие - отказ" '[[ $(emfw) == *"die: "*em_ports* ]]'; unset IPT_INPUT

# -- файлы аварийного сервера (render-only)
EP=$R/emp; rm -rf "$EP"; mkdir -p "$EP"; cp "$FILE" "$EP/vampn"
printf '[Interface]\nAddress = 10.77.0.1/22\nListenPort = 41234\nPrivateKey = SRVPRIV=\nJc = 5\nS1 = 40\nH1 = 100-200\n' > "$EP/awg0.iface"
EK="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE homeserv-emergency"
einst() { WAN_IF=ens3 FAKE_BIN=$R/bin bash "$INS" --render-only --emergency --root "$R/em" --payload "$EP" --em-key "$EK" "$@" 2>&1; }
rm -rf "$R/em"; mkdir -p "$R/em/root/.ssh"; echo "$K4" > "$R/em/root/.ssh/authorized_keys"
out=$(einst); rc=$?
EAK=$R/em/root/.ssh/authorized_keys
ok "аварийный сервер: render-only отработал, роль emergency, режим файрвола записан" '[[ $rc == 0 && $(cat $R/em/etc/vampn/role) == emergency && $(cat $R/em/etc/vampn/emfw) == none ]]'
ok "аварийный сервер: настройки [Interface] основного сервера на месте, права 600, пиров нет" 'cmp -s $EP/awg0.iface $R/em/etc/amnezia/amneziawg/awg0.conf && [[ $(stat -c %a $R/em/etc/amnezia/amneziawg/awg0.conf) == 600 ]] && ! grep -q "^\[Peer\]" $R/em/etc/amnezia/amneziawg/awg0.conf'
ok "аварийный сервер: ключ homeserv только с одной командой (restrict, vampn remote), чужие ключи root на месте" 'grep -q "^restrict,command=\"/usr/local/sbin/vampn remote\" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEEE.* homeserv-emergency$" $EAK && grep -qF "$K4" $EAK'
ok "аварийный сервер: внешний интерфейс записан (/etc/vampn/wan), скрипт и таймер стоят" '[[ $(cat $R/em/etc/vampn/wan) == ens3 && -x $R/em/usr/local/sbin/vampn ]] && grep -q "OnUnitActiveSec=60" $R/em/etc/systemd/system/vampn.timer'
ok "аварийный сервер: нет своего файрвола, настроек почты и данных пользователей (сервер чужой)" '[[ ! -e $R/em/etc/nftables.conf && ! -e $R/em/etc/vampn/secrets.env && ! -e $R/em/root/vampn && ! -e $R/em/etc/sysctl.d/90-vampn.conf ]] && ! grep -q "sshd_config" <(ls -R $R/em/etc/ssh 2>/dev/null)'
einst >/dev/null
ok "аварийный сервер: повторный запуск без дублей, ключ владельца на месте" '[[ $(grep -c homeserv-emergency $EAK) == 1 ]] && grep -qF "$K4" $EAK'
EK2="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF homeserv-emergency"
WAN_IF=ens3 FAKE_BIN=$R/bin bash "$INS" --render-only --emergency --root "$R/em" --payload "$EP" --em-key "$EK2" >/dev/null 2>&1
ok "аварийный сервер: новый ключ управления заменяет прежний (одна строка homeserv-emergency)" '[[ $(grep -c homeserv-emergency $EAK) == 1 ]] && grep -q "AAAAC3NzaC1lZDI1NTE5AAAAIFFF" $EAK && ! grep -q "AAAAIEEE" $EAK'
efail() { WAN_IF=ens3 FAKE_BIN=$R/bin bash "$INS" --render-only --emergency --root "$R/e2" "$@" 2>&1; }   # вывод отказа: проверяем и причину, не только код
ok "аварийный сервер: без --em-key отказ с объяснением" 'o=$(efail --payload $EP); [[ $? != 0 && $o == *"--em-key: открытый ключ ssh homeserv"* ]]'
ok "аварийный сервер: мусор вместо ключа - отказ" 'o=$(efail --payload $EP --em-key "bash -c evil"); [[ $? != 0 && $o == *"--em-key: открытый ключ ssh homeserv"* ]]'
ok "аварийный сервер: без --payload отказ" 'o=$(efail --em-key "$EK"); [[ $? != 0 && $o == *"--payload DIR"* ]]'
mkdir -p "$R/emp2"; cp "$FILE" "$R/emp2/vampn"; printf '[Interface]\nAddress = 10.77.0.1/22\nListenPort = 41234\nPrivateKey = K=\n\n[Peer]\nPublicKey = P=\n' > "$R/emp2/awg0.iface"
ok "аварийный сервер: в настройках есть пиры - отказ (пользователи придут только при включении)" 'o=$(efail --payload $R/emp2 --em-key "$EK"); [[ $? != 0 && $o == *"не должно быть пиров"* ]]'
printf '[Interface]\nAddress = 10.77.0.1/22\nListenPort = 41234\n' > "$R/emp2/awg0.iface"
ok "аварийный сервер: в настройках нет закрытого ключа - отказ" 'o=$(efail --payload $R/emp2 --em-key "$EK"); [[ $? != 0 && $o == *"не похож на настройки сервера AmneziaWG"* ]]'
rm -f "$R/emp2/vampn"; printf '[Interface]\nAddress = 10.77.0.1/22\nListenPort = 41234\nPrivateKey = K=\n' > "$R/emp2/awg0.iface"
ok "аварийный сервер: в бандле нет скрипта vampn - отказ" 'o=$(efail --payload $R/emp2 --em-key "$EK"); [[ $? != 0 && $o == *"нужны скрипт vampn"* ]]'
rm -rf "$R/r4"; out=$(WAN_IF=ens3 FAKE_BIN=$R/bin bash "$INS" --render-only --root "$R/r4" --payload "$R/pl" --net 10.77.4 --public-ip 203.0.113.7 --key-root "$K1" --key-users "$K2" --key-mirror "$K3" 2>&1)
ok "обычный сервер на Ubuntu: файрвол и NAT смотрят на найденный интерфейс (ens3), а не на eth0" 'grep -q "^define WAN = \"ens3\"" $R/r4/etc/nftables.conf && ! grep -q "eth0" $R/r4/etc/nftables.conf && [[ $(cat $R/r4/etc/vampn/wan) == ens3 ]]'
ok "аварийный режим не ломает обычный: у обычного сервера по-прежнему secrets.env и свой файрвол" '[[ -f $R/r4/etc/vampn/secrets.env && -f $R/r4/etc/nftables.conf ]]'
ok "install.sh: -h печатает справку про Debian и Ubuntu и режим --emergency" 'bash "$INS" -h | grep -q "Ubuntu" && bash "$INS" -h | grep -q -- "--emergency"'

echo "== 23. аварийный сервер: подключение, проба, отключение, статус (homeserv, на заглушках)"
E=$T/em
tg() { echo "tg $*" >> "$CALLS"; }   # выше, в тестах ботов, tg писал в другой журнал
emreset() {
  reset; rm -rf "$E"; mkdir -p "$E/etc" "$E/run" "$E/emj" "$STATE/mirror/clients"
  VAMPN_ETC=$E/etc; EM_ENV=$E/etc/emergency.env; EMJ_DIR=$E/emj; EM_RUN=$E/run
  EM_KEYFILE=$E/etc/emergency.key; EM_KNOWN=$E/etc/emergency.known_hosts; unset EM_HOST EM_SSH_PORT EM_OS EM_FW EM_ADDED
  printf 'SUBNET=10.77.0\n' > "$STATE/mirror/server.env"
  printf 'fake vampn script\n' > "$E/vampn"; SELF=$E/vampn
  unset OS_STUB2 EMCONF_RC PROBE_RC EM_ON_RC EM_OFF_RC EM_STATUS_RC INSTALL_MODE KEYGEN_Y_FAIL EMFW_STUB SECRET_GIVEN; rm -f "$E/inst_n"
  PW_EXPECT='p@ss w0rd!'; KEY_EXPECT=$'-----BEGIN OPENSSH PRIVATE KEY-----\nPRIVATEKEYBODY123\n-----END OPENSSH PRIVATE KEY-----'
}
OLDENV=$'EM_HOST=198.51.100.7\nEM_SSH_PORT=22\n'
jst() { cut -d: -f1 "$EMJ_DIR/job.state" 2>/dev/null; }
# заглушки: ssh (вход по паролю через SSH_ASKPASS или по ключу), установщик, управление аварийным сервером, проба, настройки основного сервера
ssh() { local a="$*" kh="" i prev="" kf=""
  for i in "$@"; do [[ $i == UserKnownHostsFile=* ]] && kh=${i#UserKnownHostsFile=}; [[ $prev == -i ]] && kf=$i; prev=$i; done
  echo "ssh ${a: -70}" >> "$CALLS"
  case $a in
    *PubkeyAuthentication=no*) [[ ${SSH_ASKPASS_REQUIRE:-} == force && -x ${SSH_ASKPASS:-/нет} && $("$SSH_ASKPASS") == "$PW_EXPECT" ]] \
        || { echo "root@192.0.2.10: Permission denied (publickey,password)." >&2; return 255; } ;;
    *IdentitiesOnly=yes*) [[ $(cat "$kf" 2>/dev/null) == "$KEY_EXPECT" ]] || { echo "root@192.0.2.10: Permission denied (publickey)." >&2; return 255; } ;;
  esac
  [[ -n $kh ]] && echo "192.0.2.10 ssh-ed25519 AAAAHOSTKEY" >> "$kh"
  case $a in
    *vampn-ok*) echo vampn-ok ;;
    *os-release*) echo "${OS_STUB2:-debian 13}|Debian GNU/Linux 13 (trixie)" ;;
    *install.sh*) cat > "$E/payload.tar"; printf '%s\n' "$a" > "$E/install.cmd"
       case ${INSTALL_MODE:-ok} in
         refuse) echo "install.sh: на этом сервере уже есть настроенный VPN (роль «server»): аварийным его не делаю" >&2; return 1 ;;
         flaky)  n=$(( $(cat "$E/inst_n" 2>/dev/null || echo 0) + 1 )); echo $n > "$E/inst_n"; (( n <= 2 )) && { echo "E: Temporary failure resolving" >&2; return 1; } ;;
       esac
       echo "[install] x"; echo "VAMPN_EM_PORT=41234"; echo "VAMPN_EM_FW=${EMFW_STUB:-none}"; [[ ${INSTALL_MODE:-ok} == badout ]] || echo "VAMPN_EM_OK=1" ;;
    *) return 0 ;;
  esac; }
em_ssh() { echo "em_ssh[$EM_HOST:${EM_SSH_PORT:-22}|$EM_KEYFILE|$EM_KNOWN] $*" >> "$CALLS"
  case ${1:-} in
    status) if [[ ${EM_STATUS_RC:-0} == 0 ]]; then echo "режим        : обычный (VPN выключен)"; else echo "ssh: connect to host 192.0.2.10 port 22: Connection timed out"; return 255; fi ;;
    on)  cat > "$E/on.tar"; return "${EM_ON_RC:-0}" ;;
    off) return "${EM_OFF_RC:-0}" ;;
    *)   cat > /dev/null ;;
  esac; }
probe_handshake() { echo "probe $*" >> "$CALLS"; return "${PROBE_RC:-0}"; }
remote() { echo "remote $*" >> "$CALLS"
  if [[ $1 == emconf ]]; then
    [[ ${EMCONF_RC:-0} == 0 ]] || { echo "vampn: команда не разрешена: emconf" >&2; return 1; }
    printf '[Interface]\nAddress = 10.77.0.1/22\nListenPort = 41234\nPrivateKey = SRVPRIV=\n'; fi; }
ssh-keygen() { local f="" y=0; while [[ $# -gt 0 ]]; do case $1 in -f) f=$2; shift ;; -y) y=1 ;; esac; shift; done
  if (( y )); then [[ ${KEYGEN_Y_FAIL:-} == 1 ]] && return 1; echo "ssh-ed25519 AAAAPUBOFROOT"; return 0; fi
  echo FAKEEMPRIV > "$f"; echo "ssh-ed25519 AAAAEMPUB homeserv-emergency" > "$f.pub"; }
eval "$(sed -n '/^em_active() /p' "$FILE")"
cell_ids() { echo "1 2"; }; cell_field() { [[ $1 == 2 && $2 == CELL_IP ]] && echo 203.0.113.9; return 0; }
EM_RETRY_WAIT=0
addrun() { # ВИД [ПОРТ] - положить секрет, как это делает команда add, и выполнить задачу подключения
  local kind=$1 sport=${2:-22} sec
  if [[ $kind == key ]]; then sec=${SECRET_GIVEN:-$KEY_EXPECT}; else sec=${SECRET_GIVEN:-$PW_EXPECT}; fi
  mkdir -p "$EM_RUN"; chmod 700 "$EM_RUN"; ( umask 077; printf '%s\n' "$sec" > "$EM_RUN/secret" ); echo "$kind" > "$EM_RUN/kind"
  ( export EM_ADD_HOST=192.0.2.10 EM_ADD_PORT=$sport; em_add_run ) >/dev/null 2>&1
}

echo "-- подключение: пароль root, прежний аварийный сервер заменяется"
emreset; printf '%s' "$OLDENV" > "$EM_ENV"; addrun password
ok "add: сервер подключён, состояние ok" '[[ $(jst) == ok ]]'
ok "add: emergency.env: новый адрес, порт ssh, режим файрвола, система, время; права 600" 'grep -q "^EM_HOST=192.0.2.10$" $EM_ENV && grep -q "^EM_SSH_PORT=22$" $EM_ENV && grep -q "^EM_FW=none$" $EM_ENV && grep -q "^EM_OS=" $EM_ENV && grep -q "^EM_ADDED=" $EM_ENV && [[ $(stat -c %a $EM_ENV) == 600 ]]'
ok "add: прежний аварийный сервер заменён, в журнале запись об этом" '! grep -q 198.51.100.7 $EM_ENV && grep -q "прежний аварийный сервер 198.51.100.7 отключён" $EMJ_DIR/job.log'
ok "add: ключ управления, его открытая часть и отпечаток сервера установлены (ключ 600)" '[[ $(cat $VAMPN_ETC/emergency.key) == FAKEEMPRIV && $(stat -c %a $VAMPN_ETC/emergency.key) == 600 ]] && grep -q "ssh-ed25519 AAAAEMPUB" $VAMPN_ETC/emergency.key.pub && grep -q "^192.0.2.10 ssh-ed25519 AAAAHOSTKEY$" $VAMPN_ETC/emergency.known_hosts'
ok "add: пароль нигде не остался: ни в журнале, ни в состоянии, ни в вызовах, ни в /etc/vampn, ни в /run" '! grep -rq "p@ss" "$EMJ_DIR" "$CALLS" "$VAMPN_ETC" && [[ -z $(ls -A "$EM_RUN") ]]'
ok "add: на сервер ушёл бандл (vampn, install.sh, настройки основного сервера), установка с --emergency и ключом управления" 'tar -tf $E/payload.tar | grep -q "^./vampn$" && tar -tf $E/payload.tar | grep -q "^./install.sh$" && tar -tf $E/payload.tar | grep -q "^./awg0.iface$" && grep -q -- "--emergency" $E/install.cmd && grep -q "AAAAEMPUB" $E/install.cmd'
ok "add: каталог с настройками (в них закрытый ключ сервера) удаляется на сервере после установки" 'grep -qF "rc=\$?; rm -rf /root/vampn-bundle" $E/install.cmd'
ok "add: настройки основного сервера запрошены командой emconf" 'grep -q "^remote emconf" $CALLS && grep -q "^PrivateKey" <(tar -xOf $E/payload.tar ./awg0.iface)'
ok "add: управление проверено новым ключом, VPN пробно включён, рукопожатие ждали 60 с, VPN выключен - именно в таком порядке" 'grep -q "em_ssh\[192.0.2.10:22|.*/em_key|.*/known_hosts\] status" $CALLS && awk "/em_ssh.* on\$/{a=NR} /^probe 192.0.2.10 60\$/{b=NR} /em_ssh.* off\$/{c=NR} END{exit !(a && b && c && a<b && b<c)}" $CALLS'
ok "add: в пробу ушли данные пользователей (server.env и clients)" 'tar -tzf $E/on.tar | grep -q "^server.env$" && tar -tzf $E/on.tar | grep -q "^clients/\?$"'
ok "add: скрипт на сервере считается актуальным, последняя проба успешна" '[[ $(get deployed_em) == $(sha256sum "$SELF" | cut -c1-16) ]] && [[ $(cut -f2 $EMJ_DIR/last_test) == ok ]] && [[ $(get em_ok) == 0 ]]'
ok "add: тревога об успехе ушла в Telegram" 'grep -q "^tg notify alerts.*192.0.2.10 подключён" $CALLS'

echo "-- подключение: отказы, прежнее не портится"
emreset; printf '%s' "$OLDENV" > "$EM_ENV"; SECRET_GIVEN='wrong'; addrun password
ok "add: неверный пароль - отказ с причиной, прежний аварийный сервер на месте, установки не было" '[[ $(jst) == failed ]] && grep -q "не принял пароль root" "$EMJ_DIR/job.state" && [[ $(cat $EM_ENV) == "${OLDENV%$'"'"'\n'"'"'}" ]] && [[ ! -f $E/payload.tar ]]'
ok "add: при отказе пароль и временные файлы убраны, ушла тревога" '[[ -z $(ls -A "$EM_RUN") ]] && ! grep -rq wrong "$EMJ_DIR" "$CALLS" && grep -q "^tg notify alerts.*подключение - сбой" $CALLS'
emreset; addrun key
ok "add: вход по приватному ключу работает, ключ в логах не остался" '[[ $(jst) == ok ]] && ! grep -rq PRIVATEKEYBODY123 "$EMJ_DIR" "$CALLS" "$VAMPN_ETC" && [[ -z $(ls -A "$EM_RUN") ]]'
emreset; SECRET_GIVEN=$'-----BEGIN OPENSSH PRIVATE KEY-----\nOTHER\n-----END OPENSSH PRIVATE KEY-----'; addrun key
ok "add: чужой ключ - отказ с причиной про ключ" '[[ $(jst) == failed ]] && grep -q "не принял этот ключ" "$EMJ_DIR/job.state"'
emreset; KEYGEN_Y_FAIL=1; addrun key
ok "add: ключ не читается (парольная фраза или мусор) - отказ до подключения" '[[ $(jst) == failed ]] && grep -q "не читается" "$EMJ_DIR/job.state" && ! grep -q "^ssh" $CALLS'
emreset; OS_STUB2="debian 11"; addrun password
ok "add: Debian 11 - отказ, ничего на сервере не менялось, к системе не подключён" '[[ $(jst) == failed ]] && grep -q "поддерживаются Debian 12+ и Ubuntu 22.04+" "$EMJ_DIR/job.state" && [[ ! -f $E/payload.tar && ! -f $EM_ENV ]]'
emreset; OS_STUB2="ubuntu 24.04"; addrun password
ok "add: Ubuntu 24.04 принимается" '[[ $(jst) == ok && -f $EM_ENV ]]'
emreset; EMCONF_RC=1; addrun password
ok "add: на основном сервере старая vampn (нет emconf) - отказ с подсказкой про vampn deploy, ничего не ставилось" '[[ $(jst) == failed ]] && grep -q "vampn deploy" "$EMJ_DIR/job.state" && [[ ! -f $E/payload.tar && ! -f $EM_ENV ]]'
emreset; INSTALL_MODE=refuse; addrun password
ok "add: установщик отказал (на сервере уже свой VPN) - причина дословно, без повторов" '[[ $(jst) == failed ]] && grep -q "уже есть настроенный VPN" "$EMJ_DIR/job.state" && ! grep -q "попытка" "$EMJ_DIR/job.log" && [[ ! -f $EM_ENV ]]'
emreset; INSTALL_MODE=flaky; addrun password
ok "add: обрыв связи при установке - повтор, на третьей попытке готово" '[[ $(jst) == ok && $(grep -c "установка, попытка" "$EMJ_DIR/job.log") == 2 ]]'
emreset; INSTALL_MODE=badout; addrun password
ok "add: установщик не подтвердил установку - отказ, к системе не подключён" '[[ $(jst) == failed && ! -f $EM_ENV ]]'
emreset; EMFW_STUB=ufw; addrun password
ok "add: режим файрвола, который выбрал установщик (ufw), записан в emergency.env" 'grep -q "^EM_FW=ufw$" $EM_ENV'
emreset; EMFW_STUB=weird; addrun password
ok "add: установщик вернул непонятный режим файрвола - отказ" '[[ $(jst) == failed && ! -f $EM_ENV ]]'
emreset; printf '%s' "$OLDENV" > "$EM_ENV"; PROBE_RC=1; addrun password
ok "add: рукопожатия нет (UDP не доходит) - отказ, прежний аварийный сервер остаётся, VPN на сервере выключен" '[[ $(jst) == failed ]] && grep -q "рукопожатия нет" "$EMJ_DIR/job.state" && grep -q "прежний аварийный сервер остался" "$EMJ_DIR/job.state" && grep -q "198.51.100.7" $EM_ENV && ! grep -q 192.0.2.10 $EM_ENV && grep -q "em_ssh.* off" $CALLS'
emreset; EM_ON_RC=1; addrun password
ok "add: сервер не смог включить VPN - отказ" '[[ $(jst) == failed ]] && grep -q "сервер не включил VPN" "$EMJ_DIR/job.state" && ! grep -q "^probe" $CALLS'
emreset; EM_OFF_RC=1; addrun password
ok "add: проба прошла, но выключить VPN не удалось - подключено, но в журнале предупреждение" '[[ $(jst) == ok ]] && grep -q "остался включённым" "$EMJ_DIR/job.log"'
emreset; rm -f "$STATE/mirror/server.env"; addrun password
ok "add: нет копии данных пользователей - отказ на пробе" '[[ $(jst) == failed ]] && grep -q "нет копии данных пользователей" "$EMJ_DIR/job.state"'
emreset; touch "$STATE/emergency_on"; addrun password
ok "add: посреди подключения включился аварийный режим - проба отменена, ничего не подключено" '[[ $(jst) == failed && ! -f $EM_ENV ]]'; rm -f "$STATE/emergency_on"
emreset; ( export EM_ADD_HOST=192.0.2.10; em_add_run ) >/dev/null 2>&1
ok "add: нет секрета (задача запущена без пароля) - отказ с понятным текстом" '[[ $(jst) == failed ]] && grep -q "нет пароля или ключа" "$EMJ_DIR/job.state"'
emreset; addrun password 2222
ok "add: нестандартный порт ssh сохраняется и используется для управления" 'grep -q "^EM_SSH_PORT=2222$" $EM_ENV && grep -q "em_ssh\[192.0.2.10:2222|" $CALLS'

echo "-- команда add: проверки перед запуском фоновой задачи"
emreset; emj_start() { echo "emj_start $*" >> "$CALLS"; }
mainf() { ( em_add_main "$@" ) 2>&1; }
ok "add: плохие адреса отклоняются (не IPv4, 127.*, 0.*, мультикаст), задача не стартует" 'n=0; for a in 999.1.1.1 abc 10.0.0.256 127.0.0.1 0.1.2.3 224.0.0.1 1.2.3 1.2.3.4.5 "1.2.3.4;rm" ""; do echo x | mainf "$a" >/dev/null && n=$((n+1)); done; [[ $n == 0 ]] && ! grep -q emj_start $CALLS'
ok "add: плохой адрес - сообщение про IPv4" 'o=$(echo x | mainf abc); [[ $o == *"нужен IPv4-адрес"* ]]'
ok "add: плохой порт и лишний параметр отклоняются" 'n=0; for p in "--port 0" "--port 70000" "--port ab" "--port 22x" "--bogus 1" "--port"; do echo x | mainf 192.0.2.10 $p >/dev/null && n=$((n+1)); done; [[ $n == 0 ]] && ! grep -q emj_start $CALLS'
ok "add: адрес основного VPN-сервера и сервера ячейки 2 - отказ" 'o1=$(echo x | mainf 9.9.9.9); o2=$(echo x | mainf 203.0.113.9); [[ $o1 == *"адрес основного VPN-сервера"* && $o2 == *"ячейки 2"* ]]'
ok "add: пустой stdin и stdin из пробелов - отказ" 'o=$(mainf 192.0.2.10 </dev/null); o2=$(printf "  \n" | mainf 192.0.2.10); [[ $o == *"на stdin пусто"* && $o2 == *"на stdin пусто"* ]]'
ok "add: у ячейки не 1 аварийного сервера нет" 'o=$( ( CELL=2; echo x | em_add_main 192.0.2.10 ) 2>&1 ); [[ $o == *"только у ячейки 1"* ]]'
touch "$STATE/emergency_on"; ok "add: сейчас аварийный режим - отказ" 'o=$(echo x | mainf 192.0.2.10); [[ $o == *"сначала vampn emergency off"* ]]'; rm -f "$STATE/emergency_on"
mv "$STATE/mirror/server.env" "$E/se"; ok "add: нет копии данных пользователей - отказ" 'o=$(echo x | mainf 192.0.2.10); [[ $o == *"нет копии данных пользователей"* ]]'; mv "$E/se" "$STATE/mirror/server.env"
: > "$CALLS"; o=$(printf 'p@ss w0rd!\n' | mainf 192.0.2.10)
ok "add: пароль со stdin: секрет в /run (600), вид password, состояние queued, задача addrun с адресом и портом" '[[ $(cat $EM_RUN/secret) == "p@ss w0rd!" && $(stat -c %a $EM_RUN/secret) == 600 && $(cat $EM_RUN/kind) == password ]] && [[ $(jst) == queued ]] && grep -q "^emj_start addrun EM_ADD_HOST=192.0.2.10 EM_ADD_PORT=22$" $CALLS && [[ $o == *"Ход: vampn emergency status"* ]]'
ok "add: пароль не попал в вызовы и в журнал" '! grep -rq "p@ss" "$CALLS" "$EMJ_DIR" && [[ $o != *"p@ss"* ]]'
printf 'pw1\nextra\n' | mainf 192.0.2.10 >/dev/null
ok "add: у пароля берётся только первая строка" '[[ $(cat $EM_RUN/secret) == pw1 ]]'
printf '%s\r\n' '-----BEGIN OPENSSH PRIVATE KEY-----' 'BODYBODY' '-----END OPENSSH PRIVATE KEY-----' | mainf 192.0.2.10 --port 2222 >/dev/null
ok "add: ключ со stdin (с переводами строк Windows): вид key, три строки без CR, порт 2222 уходит в задачу" '[[ $(cat $EM_RUN/kind) == key && $(wc -l < $EM_RUN/secret) == 3 && ! $(cat $EM_RUN/secret) == *$'"'"'\r'"'"'* ]] && grep -q "EM_ADD_PORT=2222$" $CALLS'
( exec 8>"$EMJ_DIR/lock"; flock -n 8; echo x | mainf 192.0.2.10 > "$E/busy.out" ) ; 
ok "add: подключение или проба уже идут - второй запуск отказ" 'grep -q "уже идёт подключение или проба" $E/busy.out'
unset -f emj_start; eval "$(sed -n '/^emj_start() {/,/^}/p' "$FILE")"
printf '#!/bin/bash\necho "$* host=$EM_ADD_HOST port=$EM_ADD_PORT" > %s/fake.out\n' "$E" > "$E/fakeself"; chmod +x "$E/fakeself"; rm -f "$E/fake.out"
( SELF=$E/fakeself VAMPN_NO_SYSTEMD=1 emj_start addrun EM_ADD_HOST=192.0.2.10 EM_ADD_PORT=22 ); for i in $(seq 50); do [[ -s $E/fake.out ]] && break; command sleep 0.1; done
ok "emj_start без systemd: запускает vampn emergency addrun в фоне с нужными переменными" '[[ $(cat $E/fake.out) == "emergency addrun host=192.0.2.10 port=22" ]]'

echo "-- проба: vampn emergency test"
emreset; printf 'EM_HOST=192.0.2.10\nEM_SSH_PORT=22\nEM_FW=none\nEM_OS=Debian\\ 13\nEM_ADDED=1700000000\n' > "$EM_ENV"; emj_start() { echo "emj_start $*" >> "$CALLS"; }
ok "test: запуск ставит задачу testrun в очередь" 'o=$( (em_test_main) 2>&1 ); grep -q "^emj_start testrun$" $CALLS && [[ $(jst) == queued ]] && [[ $o == *"Ход: vampn emergency status"* ]]'
ok "test: не подключён - отказ" 'mv $EM_ENV $E/envbak; o=$( (em_test_main) 2>&1 ); mv $E/envbak $EM_ENV; [[ $o == *"аварийный сервер не подключён"* ]]'
touch "$STATE/emergency_on"; ok "test: аварийный режим включён - проба не нужна" 'o=$( (em_test_main) 2>&1 ); [[ $o == *"проба не нужна"* ]]'; rm -f "$STATE/emergency_on"
ok "test: идёт другая задача - отказ" '( exec 8>"$EMJ_DIR/lock"; flock -n 8; (em_test_main) > $E/busy.out 2>&1 ); grep -q "уже идёт подключение или проба" $E/busy.out'
: > "$CALLS"; ( em_test_run ) >/dev/null 2>&1
ok "test: проба прошла - состояние ok, последняя проба ok, VPN на сервере включён и выключен, пользователям ничего не ушло" '[[ $(jst) == ok && $(cut -f2 $EMJ_DIR/last_test) == ok ]] && grep -q "^probe 192.0.2.10 60$" $CALLS && grep -q "em_ssh.* on$" $CALLS && grep -q "em_ssh.* off$" $CALLS && ! grep -q "mailpy\|mailsend" $CALLS'
ok "test: успешная проба тревог не шлёт" '! grep -q "^tg notify" $CALLS'
ok "test: проба идёт постоянным ключом и отпечатком из /etc/vampn" 'grep -q "em_ssh\[192.0.2.10:22|$E/etc/emergency.key|$E/etc/emergency.known_hosts\] status" $CALLS'
: > "$CALLS"; PROBE_RC=1; ( em_test_run ) >/dev/null 2>&1
ok "test: рукопожатия нет - failed, проба записана как неудачная, тревога ушла, VPN на сервере выключен" '[[ $(jst) == failed && $(cut -f2 $EMJ_DIR/last_test) == fail ]] && grep -q "^tg notify alerts.*проба - сбой" $CALLS && grep -q "em_ssh.* off$" $CALLS'
: > "$CALLS"; unset PROBE_RC; EM_STATUS_RC=255; ( em_test_run ) >/dev/null 2>&1
ok "test: сервер не отвечает по ssh - failed, до пробы дело не дошло" '[[ $(jst) == failed && $(cut -f2 $EMJ_DIR/last_test) == fail ]] && grep -q "не отвечает по ssh" "$EMJ_DIR/job.state" && ! grep -q "^probe" $CALLS'; unset EM_STATUS_RC

echo "-- отключение: vampn emergency del"
emreset; ok "del: не подключён - отказ" 'o=$( (em_del_main) 2>&1 ); [[ $o == *"не подключён"* ]]'
printf 'EM_HOST=192.0.2.10\nEM_SSH_PORT=22\n' > "$EM_ENV"; touch "$VAMPN_ETC/emergency.key" "$VAMPN_ETC/emergency.key.pub" "$VAMPN_ETC/emergency.known_hosts"
put deployed_em abc; put deploy_try_em 5; put em_ok 2; touch "$STATE/once_em_auto"; printf '1\tok\tx\n' > "$EMJ_DIR/last_test"; echo "ok: x" > "$EMJ_DIR/job.state"
touch "$STATE/emergency_on"; ok "del: аварийный режим включён - отказ, ничего не удалено" 'o=$( (em_del_main) 2>&1 ); [[ $o == *"сначала vampn emergency off"* && -f $EM_ENV && -f $VAMPN_ETC/emergency.key ]]'; rm -f "$STATE/emergency_on"
ok "del: идёт подключение - отказ" '( exec 8>"$EMJ_DIR/lock"; flock -n 8; (em_del_main) > $E/busy.out 2>&1 ); grep -q "идёт подключение или проба" $E/busy.out && [[ -f $EM_ENV ]]'
o=$( (em_del_main) 2>&1 )
ok "del: файлы доступа и состояние раздачи убраны, система больше не считает сервер подключённым" '[[ ! -e $EM_ENV && ! -e $VAMPN_ETC/emergency.key && ! -e $VAMPN_ETC/emergency.key.pub && ! -e $VAMPN_ETC/emergency.known_hosts && ! -e $STATE/deployed_em && ! -e $STATE/deploy_try_em && ! -e $STATE/em_ok && ! -e $STATE/once_em_auto && ! -e $EMJ_DIR/last_test && ! -e $EMJ_DIR/job.state ]] && ! em_connected'
ok "del: сказано, что на самом сервере ничего не удалено" '[[ $o == *"192.0.2.10 отключён от системы"* && $o == *"ничего не удалено"* ]]'
ok "del: после отключения сторож не включает аварийный канал и не ходит на сервер (нет env - нет раздачи, нет автоматического включения)" '! em_connected && ( emergency_on() { :; }; eval "$(sed -n "/^emergency_on() {/,/^}/p" "$FILE")"; o=$( (emergency_on) 2>&1 ); [[ $o == *"аварийный сервер не подключён"* ]] )'

echo "-- статус для приложения: vampn emergency status --json"
emreset; js=$(emergency_status --json)
ok "status --json: сервер не подключён - connected false, пустая задача, пустая проба" 'jq -e ".connected == false and .host == null and .active == false and .job.state == \"idle\" and .last_test == null and .script_current == null" <<<"$js" >/dev/null'
ok "status: текст без подключённого сервера объясняет, как подключить, и что без него всё работает" 'o=$(emergency_status 2>&1); [[ $o == *"не подключён"* && $o == *"vampn emergency add"* && $(head -1 <<<"$o") == "аварийный режим: нет"* ]]'
printf 'EM_HOST=192.0.2.10\nEM_SSH_PORT=2222\nEM_FW=ufw\nEM_OS=Ubuntu\\ 24.04\\ LTS\nEM_ADDED=1700000000\n' > "$EM_ENV"; put deployed_em "$(sha256sum "$SELF" | cut -c1-16)"
js=$(emergency_status --json)
ok "status --json: подключён - адрес, порт ssh, система, файрвол, время, скрипт актуален" 'jq -e ".connected == true and .host == \"192.0.2.10\" and .ssh_port == 2222 and .os == \"Ubuntu 24.04 LTS\" and .firewall == \"ufw\" and .added == 1700000000 and .active == false and .script_current == true" <<<"$js" >/dev/null'
put deployed_em old; ok "status --json: скрипт на сервере ещё старый - script_current false" 'jq -e ".script_current == false" <<<"$(emergency_status --json)" >/dev/null'
touch "$STATE/emergency_on"; ok "status --json: аварийный режим включён - active true" 'jq -e ".active == true" <<<"$(emergency_status --json)" >/dev/null'; rm -f "$STATE/emergency_on"
echo 'running: установка на сервер' > "$EMJ_DIR/job.state"; echo add > "$EMJ_DIR/kind"
ok "status --json: задача идёт (замок держит работающая задача) - running, вид add, шаг в message" '( exec 8>"$EMJ_DIR/lock"; flock -n 8; emergency_status --json > $E/st.json ); jq -e ".job.state == \"running\" and .job.kind == \"add\" and .job.message == \"установка на сервер\"" $E/st.json >/dev/null'
ok "status --json: задача числится идущей, а замка никто не держит - считается прерванной (failed)" 'jq -e ".job.state == \"failed\" and (.job.message | contains(\"прервана\"))" <<<"$(emergency_status --json)" >/dev/null'
echo 'failed: проба: рукопожатия нет за 60 с: "UDP" \ не доходит' > "$EMJ_DIR/job.state"
ok "status --json: неудача - шаг и причина разобраны, кавычки и обратные слэши не ломают JSON" 'jq -e ".job.state == \"failed\" and .job.step == \"проба\" and .job.message == \"рукопожатия нет за 60 с: \\\"UDP\\\" \\\\ не доходит\"" <<<"$(emergency_status --json)" >/dev/null'
echo 'ok: проба прошла' > "$EMJ_DIR/job.state"; printf '1700000100\tok\tрукопожатие есть\n' > "$EMJ_DIR/last_test"
ok "status --json: успех и последняя проба (время, результат, текст)" 'jq -e ".job.state == \"ok\" and .last_test.ts == 1700000100 and .last_test.ok == true and .last_test.message == \"рукопожатие есть\" and (.job.updated | type) == \"number\"" <<<"$(emergency_status --json)" >/dev/null'
printf '1700000200\tfail\tнет рукопожатия\n' > "$EMJ_DIR/last_test"
ok "status --json: неудачная проба - ok false" 'jq -e ".last_test.ok == false" <<<"$(emergency_status --json)" >/dev/null'
ok "status: первая строка текста - «аварийный режим: выключен» (так её разбирает приложение), у отключённого сервера - «аварийный режим: нет»" 'o=$(emergency_status 2>&1); [[ $(head -1 <<<"$o") == "аварийный режим: выключен" ]]'
ok "status: текст для подключённого сервера: адрес, порт, система, файрвол, режим, последняя проба" 'o=$(emergency_status 2>&1); [[ $o == *"192.0.2.10 (ssh-порт 2222)"* && $o == *"Ubuntu 24.04 LTS"* && $o == *"файрвол: ufw"* && $o == *"выключен"* && $o == *"НЕ ПРОШЛА"* ]]'
ok "status: одна строка JSON (приложению удобно разбирать)" '[[ $(emergency_status --json | wc -l) == 1 ]]'

echo "-- сервер: вход em_ssh, режимы файрвола, emconf"
ok "em_ssh: порт, ключ, отпечаток и адрес берутся из настроек (EM_SSH_PORT, EM_KEYFILE, EM_KNOWN)" 'o=$( eval "$(sed -n "/^em_ssh() {/,/^}/p" "$FILE")"; ssh() { echo "$*"; }; EM_HOST=192.0.2.10 EM_SSH_PORT=2222 EM_KEYFILE=/k EM_KNOWN=/kh; em_ssh status ); [[ $o == *"-p 2222"* && $o == *"-i /k"* && $o == *"UserKnownHostsFile=/kh"* && $o == *"IdentitiesOnly=yes"* && $o == *"root@192.0.2.10 status" ]]'
ok "em_ssh: порт по умолчанию 22" 'o=$( eval "$(sed -n "/^em_ssh() {/,/^}/p" "$FILE")"; ssh() { echo "$*"; }; EM_HOST=192.0.2.10 EM_KEYFILE=/k EM_KNOWN=/kh; em_ssh status ); [[ $o == *"-p 22 "* ]]'
emsrv() { ( BASE=$E/srvbase; STATE=$E/srvstate; SRV_CONF=$E/awg0.conf; VAMPN_ETC=$E/srvetc; mkdir -p "$BASE" "$STATE" "$VAMPN_ETC"
   [[ -f $BASE/server.env ]] || printf 'SUBNET=10.77.4\nSUBNET_CIDR=22\n' > "$BASE/server.env"
   printf '[Interface]\nListenPort = 41234\n' > "$SRV_CONF"
   rm -f "$VAMPN_ETC/emfw"; [[ -n ${FWMODE:-} ]] && echo "$FWMODE" > "$VAMPN_ETC/emfw"
   wan_if() { echo ens3; }
   nft() { echo "nft $*" >> "$E/fw.log"; [[ $1 == -f ]] && cat > "$E/nat.nft"; case "$*" in "list table ip vampnem") return "${NAT_PRESENT:-1}" ;; "list set inet filter em_ports") echo "${EMSET:-}" ;; esac; return 0; }
   ufw() { echo "ufw $*" >> "$E/fw.log"; [[ ${1:-} == status ]] && echo "${UFW_LINES:-}"; return 0; }
   iptables() { echo "iptables $*" >> "$E/fw.log"; case "$*" in "-S FORWARD") echo "${IPT_FWD:--P FORWARD ACCEPT}" ;; "-C "*) return 1 ;; esac; return 0; }
   sysctl() { echo "sysctl $*" >> "$E/fw.log"; [[ ${1:-} == -n ]] && echo "${FWD_PREV:-0}"; return 0; }
   systemctl() { echo "systemctl $*" >> "$E/fw.log"; return 0; }
   ip() { [[ $* == "link show awg0" ]] && return "${AWG_LINK:-0}"; return 0; }
   em_log() { :; }
   eval "$(sed -n '/^em_port() {/,/^em_on() {/p' "$FILE" | sed '$d')"
   "$@" ); }
fwl() { cat "$E/fw.log" 2>/dev/null; }
rm -rf "$E/srvbase" "$E/srvstate" "$E/srvetc"; : > "$E/fw.log"
ok "em_fw_mode: нет файла - nftset (прежний аварийный сервер), ufw и none читаются, мусор - nftset" '[[ $(emsrv em_fw_mode) == nftset && $(FWMODE=ufw emsrv em_fw_mode) == ufw && $(FWMODE=none emsrv em_fw_mode) == none && $(FWMODE=bogus emsrv em_fw_mode) == nftset ]]'
: > "$E/fw.log"; emsrv em_up >/dev/null 2>&1
ok "nftset (прежний аварийный сервер): порт в наборе em_ports и больше ничего - ни ufw, ни NAT, ни пересылки" 'grep -q "^nft add element inet filter em_ports { 41234 }" <<<"$(fwl)" && ! grep -q "ufw\|vampnem\|iptables\|ip_forward" <<<"$(fwl)"'
: > "$E/fw.log"; emsrv em_down >/dev/null 2>&1
ok "nftset: при выключении порт убирается из набора, ничего лишнего" 'grep -q "^nft delete element inet filter em_ports { 41234 }" <<<"$(fwl)" && ! grep -q "ufw\|vampnem" <<<"$(fwl)"'
rm -rf "$E/srvstate"; : > "$E/fw.log"; FWMODE=ufw FWD_PREV=0 emsrv em_up >/dev/null 2>&1
ok "ufw: порт открыт правилом ufw allow ПОРТ/udp с пометкой vampn-emergency" 'grep -q "^ufw allow 41234/udp comment vampn-emergency" <<<"$(fwl)"'
ok "ufw: свой NAT (таблица vampnem): подсеть из server.env, внешний интерфейс определён, MSS для awg0" 'grep -q "ip saddr 10.77.4.0/22 oifname \"ens3\" masquerade" $E/nat.nft && grep -q "iifname \"awg0\" tcp flags syn tcp option maxseg size set rt mtu" $E/nat.nft && grep -q "table ip vampnem" $E/nat.nft'
ok "ufw: пересылка включена, прежнее значение запомнено; iptables не трогался (запрета на пересылку нет)" 'grep -q "sysctl -qw net.ipv4.ip_forward=1" <<<"$(fwl)" && [[ $(cat $E/srvstate/ipfwd_prev) == 0 ]] && ! grep -q "iptables -I" <<<"$(fwl)"'
: > "$E/fw.log"; FWMODE=ufw FWD_PREV=0 emsrv em_down >/dev/null 2>&1
ok "ufw: при выключении правило ufw, NAT и пересылка возвращены как были" 'grep -q "^ufw delete allow 41234/udp" <<<"$(fwl)" && grep -q "^nft delete table ip vampnem" <<<"$(fwl)" && grep -q "sysctl -qw net.ipv4.ip_forward=0" <<<"$(fwl)" && [[ ! -e $E/srvstate/ipfwd_prev ]]'
rm -rf "$E/srvstate"; : > "$E/fw.log"; FWMODE=none IPT_FWD="-P FORWARD DROP" emsrv em_up >/dev/null 2>&1
ok "none + запрет пересылки в iptables (Docker): разрешение для awg0 вставлено первым, ufw не вызывался" 'grep -q "^iptables -I FORWARD 1 -i awg0 -j ACCEPT" <<<"$(fwl)" && grep -q "^iptables -I FORWARD 1 -o awg0 -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT" <<<"$(fwl)" && ! grep -q "^ufw" <<<"$(fwl)" && grep -q "vampnem" <<<"$(fwl)"'
: > "$E/fw.log"; FWMODE=none IPT_FWD="-P FORWARD DROP" emsrv em_down >/dev/null 2>&1
ok "none: при выключении разрешения iptables убраны (-D), NAT удалён" 'grep -q "^iptables -D FORWARD -i awg0 -j ACCEPT" <<<"$(fwl)" && grep -q "^iptables -D FORWARD -o awg0" <<<"$(fwl)" && grep -q "^nft delete table ip vampnem" <<<"$(fwl)"'
rm -rf "$E/srvstate"; : > "$E/fw.log"; FWMODE=none emsrv em_up >/dev/null 2>&1
ok "none без запрета пересылки: iptables не трогается вовсе" '! grep -q "iptables -[IA] " <<<"$(fwl)"'
if t=$(type -P nft) && [[ -x $t ]] && "$t" -c -f "$E/nat.nft" >/dev/null 2>&1; then ok "nft принимает правила аварийного сервера (nft -c)" 'true'; else echo "  --   настоящий nft недоступен или без прав, синтаксис правил аварийного сервера не проверялся"; fi
ok "em_port_open: ufw - по строке в ufw status, none - по наличию awg0, nftset - по элементам набора" '[[ $(FWMODE=ufw UFW_LINES="41234/udp                  ALLOW       Anywhere" emsrv em_port_open && echo y || echo n) == y && $(FWMODE=ufw emsrv em_port_open && echo y || echo n) == n && $(FWMODE=none emsrv em_port_open && echo y || echo n) == y && $(FWMODE=none AWG_LINK=1 emsrv em_port_open && echo y || echo n) == n && $(EMSET="elements = { 41234 }" emsrv em_port_open && echo y || echo n) == y && $(emsrv em_port_open && echo y || echo n) == n ]]'
ok "em_route_ok: nftset - всегда да, ufw и none - только если таблица vampnem на месте (иначе check восстановит режим)" '[[ $(emsrv em_route_ok && echo y || echo n) == y && $(FWMODE=none emsrv em_route_ok && echo y || echo n) == n && $(FWMODE=none NAT_PRESENT=0 emsrv em_route_ok && echo y || echo n) == y ]]'
rm -rf "$E/srvbase" "$E/srvstate"; mkdir -p "$E/srvbase"; printf 'PORT=1\n' > "$E/srvbase/server.env"; rm -f "$E/nat.nft"; : > "$E/fw.log"; FWMODE=none emsrv em_up >/dev/null 2>&1
ok "в server.env нет сети VPN - NAT не настраивается наугад" '[[ ! -e $E/nat.nft ]] && ! grep -q "vampnem" <<<"$(fwl)"'
ok "emconf: отдаёт только [Interface] (с закрытым ключом и параметрами), без пиров и пустых строк" 'printf "[Interface]\nAddress = 10.77.0.1/22\nPrivateKey = K=\nJc = 5\n\n[Peer]\n# anna\nPublicKey = P=\nAllowedIPs = 10.77.0.5/32\n" > $E/srv.conf; o=$( SRV_CONF=$E/srv.conf; eval "$(sed -n "/^srv_emconf() {/,/^}/p" "$FILE")"; srv_emconf ); [[ $o == *"PrivateKey = K="* && $o == *"Jc = 5"* && $o != *"[Peer]"* && $o != *"anna"* && $o != *"AllowedIPs"* ]]'
ok "emconf: есть в server_main и среди разрешённых команд ключа users; аварийный сервер его не отдаёт" 'grep -q "emconf)     data_init; srv_emconf" "$FILE" && grep -q "emconf)   exec \"\$SELF\" emconf" "$FILE" && ! sed -n "/^emergency_main() {/,/^}/p" "$FILE" | grep -q emconf'
ok "команды: add, del, test, addrun, testrun, status [--json] есть в диспетчере и справке; слова «Бостон» в скрипте больше нет" 'for w in "add)     shift 2; em_add_main" "del)     em_del_main" "test)    em_test_main" "addrun)  em_add_run" "testrun) em_test_run" "status)  emergency_status"; do grep -q "$w" "$FILE" || exit 1; done; grep -q "vampn emergency add АДРЕС" "$FILE" && grep -q "emergency del" "$FILE" && grep -q "emergency test" "$FILE" && ! grep -q "Бостон" "$FILE"'
ok "check: с подключённого сервера автоматическое включение аварийного канала требует env; без него сообщение о недоступности не обещает аварийный канал" 'grep -q "\[\[ -f \$EM_ENV && -f \$MIRROR/server.env" "$FILE" && grep -q "\$(em_connected && echo \" Через \$EM_AT мин без связи аварийный канал включится сам\")" "$FILE"'

echo; echo "итого: $pass прошло, $failn не прошло"
rm -rf "$T"
[[ $failn == 0 ]]
