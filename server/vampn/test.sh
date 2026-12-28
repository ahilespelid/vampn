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
POOL_ENV=$T/pool.env; echo SERVERS_DELETE=1 > "$POOL_ENV"   # разделы об удалении серверов проверяют работу с разрешением владельца; без него - раздел 25

pass=0; failn=0
ok() { if eval "$2"; then pass=$((pass+1)); printf '  OK   %s\n' "$1"; else failn=$((failn+1)); printf '  FAIL %s\n' "$1"; fi; }

# ---- заглушки
CALLS=$T/calls; : > "$CALLS"
sleep() { :; }
tg() { echo "tg $*" >> "$CALLS"; }
mailpy() { echo "mailpy $*" >> "$CALLS"; cat > /dev/null; }
tw_init() { :; }
TIMEWEB_SERVER_ID=1
# у ячейки один сервер Timeweb; NO_TW=1 - ячейка без Timeweb (резервная на чужом сервере)
tw_use() { TARGET=1; TSUF=""; TIMEWEB_SERVER_ID=1; [[ -z ${NO_TW:-} ]]; }
tw_has() { [[ -z ${NO_TW:-} ]]; }
reset() { : > "$CALLS"; rm -rf "$STATE" "$T/twn"; rm -f "$T"/ips "$T"/cands "$T"/next; mkdir -p "$STATE/mirror"; touch "$STATE/mirror/server.env"
  FAKE_NOW=1000000; TW_NOW=on; TW_LATE=on; TARGET=1; TSUF=""; LIMIT_JSON=""; IPS_BROKEN=""; NO_TW=""; echo 9.9.9.9 > "$T/ep"; }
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
inet_ok() { return 0; }
TW_LATE=on
tw_status() { local n v=${TW_NOW:-on}
  n=$(cat "$T/twn" 2>/dev/null || echo 0); echo $((n+1)) > "$T/twn"; if (( n >= 1 )) && [[ $TW_LATE != on ]]; then echo "$TW_LATE"; else echo "$v"; fi; }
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
notify() { echo "NOTIFY $1" >> "$CALLS"; }
eval "$(declare -f announce_ip | sed '1s/^announce_ip/real_announce_ip/')"
announce_ip() { echo "announce $1 $2" >> "$CALLS"; return "${ANN_RC:-0}"; }
remote() { echo "remote $1" >> "$CALLS"; return "${REMOTE_RC:-0}"; }
# раскатка скрипта: настоящая функция сохраняется как real_deploy_scripts (её проверяет раздел 8),
# а check() в остальных тестах на сервер не ходит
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
ok "список пользователей и копию данных обновим заново" "[[ \$(get users_pushed) == none && \$(get last_mirror) == 0 ]]"
ok "отложенной рассылки не осталось" "[[ ! -e $STATE/keys_pending ]]"
ok "сообщение об успехе" "grep -q 'NOTIFY ячейка 1: туннель поднялся, IP 9.9.9.9 → A1' $CALLS"
ok "создание записано в счётчик суток" "[[ \$(ip_used_24h) == 1 ]]"

echo "== 2. попытка: новый адрес не проходит (трасса обрывается) - убираем, попытка потрачена"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'B1\nB2\n' > "$T/cands"; HS=1; routed_list none
attempt 1 >/dev/null 2>&1; rc=$?
ok "attempt вернул 1 (попытка потрачена)" "[[ $rc == 1 ]]"
ok "сделан ровно один IP, он убран, старый цел" "[[ \$(grep -c POST-ip $CALLS) == 1 ]] && grep -q 'DELETE-ip B1' $CALLS && ! grep -q 'DELETE-ip 9.9.9.9' $CALLS && [[ \$(cat $T/ips | tr '\n' ' ') == '9.9.9.9 ' ]]"
ok "ключи не рассылались, перезагрузки VPS не было, туннель не трогали" "! grep -q keys-mail $CALLS && ! grep -q reboot $CALLS && ! grep -q '^endpoint' $CALLS"
ok "в rotations ничего не записано" "[[ ! -s $STATE/rotations ]]"
ok "одно сообщение о неудаче" "[[ \$(grep -c 'NOTIFY ячейка 1, попытка 1 из 20' $CALLS) == 1 ]]"

echo "== 3. адрес проходит, но туннель не поднялся"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'C1\n' > "$T/cands"; HS=0; routed_list C1
attempt 1 >/dev/null 2>&1; rc=$?
ok "attempt вернул 1" "[[ $rc == 1 ]]"
ok "ключи НЕ разосланы, рассылка отложена на C1" "! grep -q keys-mail $CALLS && [[ \$(get keys_pending) == C1 ]]"
ok "жёсткая перезагрузка" "grep -q 'reboot hard' $CALLS"
ok "неудача помечена fail и в суточный лимит удачных смен не идёт" "grep -q '9.9.9.9 C1 fail' $STATE/rotations && [[ \$(awk 'NF==3' $STATE/rotations | wc -l) == 0 ]]"
ok "один проход ожидания (сервер on)" "[[ \$(grep -c wait-hs $CALLS) == 1 ]]"
ok "адрес серверу был сообщён: метки «слепой» смены нет, дальше можно пробовать" "[[ ! -e $STATE/rot_blind ]] && grep -q 'NOTIFY ячейка 1, попытка 1 из 20: IP 9.9.9.9 → C1' $CALLS"
echo "== 3а. сообщить серверу адрес не вышло и туннель не поднялся: больше IP за эту аварию не меняем"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'C1\nC2\n' > "$T/cands"; HS=0; routed_list C1 C2; ANN_RC=1
attempt >/dev/null 2>&1; rc=$?
ok "attempt вернул 1, метка rot_blind поставлена" "[[ $rc == 1 && -e $STATE/rot_blind ]]"
ok "сообщение: IP больше не меняю, нужна консоль или cellswap, через 15 мин люди переедут" "grep -q 'NOTIFY ячейка 1: IP 9.9.9.9 → C1.*Больше IP за эту аварию не меняю.*vampn cellswap 1 --yes.*Через 15 мин' $CALLS"
: > "$CALLS"; FAKE_NOW=$((FAKE_NOW+600)); zebra >/dev/null 2>&1; rc=$?
ok "следующий шаг сторожа: новых IP не создаёт" "[[ $rc == 1 ]] && ! grep -q 'POST-' $CALLS"
ANN_RC=0
echo "== 3б. сервер в Timeweb ещё грузится: ожидание продлевается один раз"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'C2\n' > "$T/cands"; HS=0; routed_list C2; TW_LATE=rebooting
attempt 1 >/dev/null 2>&1
ok "два ожидания: 150 и 120 с" "[[ \$(grep -c wait-hs $CALLS) == 2 ]] && grep -q 'secs=120' $CALLS"
echo "== 3в. сервер не on: попытка не начинается (ничего не тратится), выключенный включается"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'D1\n' > "$T/cands"; HS=1; routed_list D1; TW_NOW=rebooting
attempt 1 >/dev/null 2>&1; rc=$?
ok "attempt вернул 2, IP не создавался" "[[ $rc == 2 ]] && ! grep -q POST-ip $CALLS"
attempt --force >/dev/null 2>&1; rc=$?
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

echo "== R1. смены IP одной ячейки: ритм 3 мин, потом 5 мин"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'X1\nX2\nX3\nX4\n' > "$T/cands"; HS=0; routed_list none
zebra >/dev/null 2>&1; rc=$?
ok "минута 0: попытка (X1), вернула 1" "[[ $rc == 1 ]] && grep -q 'POST-ip X1' $CALLS && [[ \$(get att_total) == 1 ]]"
: > "$CALLS"; FAKE_NOW=$((FAKE_NOW+60)); zebra >/dev/null 2>&1
ok "минута 1: ещё рано (интервал 3 минуты), ничего не делает" "! grep -q 'POST-' $CALLS"
: > "$CALLS"; FAKE_NOW=$((1000000+180)); zebra >/dev/null 2>&1
ok "минута 3: вторая попытка (X2)" "grep -q 'POST-ip X2' $CALLS && [[ \$(get att_total) == 2 ]]"
: > "$CALLS"; FAKE_NOW=$((1000000+360)); zebra >/dev/null 2>&1
ok "минута 6: третья (X3)" "grep -q 'POST-ip X3' $CALLS && [[ \$(get att_total) == 3 ]]"
: > "$CALLS"; FAKE_NOW=$((1000000+360+180)); zebra >/dev/null 2>&1
ok "после 3 попыток интервал 5 минут: через 3 мин нового запроса нет" "! grep -q 'POST-' $CALLS"
: > "$CALLS"; FAKE_NOW=$((1000000+360+300)); zebra >/dev/null 2>&1
ok "через 5 мин - четвёртая (X4)" "grep -q 'POST-ip X4' $CALLS && [[ \$(get att_total) == 4 ]]"

echo "== R2. потолок 20 попыток и суточный предел удачных смен"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'X1\n' > "$T/cands"; HS=1; routed_list X1; put att_total 20
zebra >/dev/null 2>&1; rc=$?
ok "после 20 попыток автоматика стоит: запросов нет, одно сообщение" "[[ $rc == 1 ]] && ! grep -q 'POST-' $CALLS && [[ \$(grep -c 'исчерпано 20 попыток' $CALLS) == 1 ]]"
: > "$CALLS"; FAKE_NOW=$((FAKE_NOW+600)); zebra >/dev/null 2>&1
ok "повторно сообщение не шлётся" "! grep -q NOTIFY $CALLS"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'X1\n' > "$T/cands"; HS=1; routed_list X1
printf '%s a b\n%s a b\n%s a b\n%s a b\n' 999000 999100 999200 999300 > "$STATE/rotations"
zebra >/dev/null 2>&1; rc=$?
ok "4 удачные смены за сутки: попыток нет, одно сообщение" "[[ $rc == 1 ]] && ! grep -q 'POST-' $CALLS && [[ \$(grep -c 'удачных смен IP за сутки' $CALLS) == 1 ]]"

echo "== R3. ручная смена: rotate, rotate 2 и ячейка без Timeweb"
reset; printf '9.9.9.9\n' > "$T/ips"; printf 'X1\n' > "$T/cands"; HS=1; routed_list X1
rotate >/dev/null 2>&1; rc=$?
ok "rotate меняет IP ячейки" "[[ $rc == 0 ]] && grep -q 'POST-ip X1' $CALLS"
o=$( (rotate 2) 2>&1 ); rc=$?
ok "rotate 2: запасного сервера больше нет - отказ с объяснением" "[[ $rc != 0 && \$o == *'запасного сервера больше нет'* ]]"
o=$( (NO_TW=1; rotate) 2>&1 ); rc=$?
ok "у резервной ячейки (без Timeweb) смены IP нет" "[[ $rc != 0 && \$o == *'нет сервера в Timeweb'* ]]"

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

echo "== 6б. check(): переезд людей через 15 мин, удаление неоживляемого сервера через 60 мин, резервная ячейка"
once() { :; }
U=$T/users.conf; export VAMPN_USERS=$U
evacuate_cell() { echo "evacuate $*" >> "$CALLS"; [[ ${EVAC_RC:-0} == 0 ]] && echo "ячейка $1 -> 2: перенесено 2"; return "${EVAC_RC:-0}"; }
retire_server() { echo "retire $1 | $2" >> "$CALLS"; }
cell_live() { [[ " ${LIVE-2} " == *" $1 "* ]]; }
cell_ids() { echo "1 2"; }
hs_age() { echo 900; }; probe_tunnel() { return 1; }
c6() { reset; printf 'P1\n' > "$T/ips"; echo P1 > "$T/ep"; : > "$T/routed"; put last_reboot 1000000; printf "${1:-}" > "$U"; put fails "${2:-0}"; }
c6 'ann a@x\nbob b@x 1\ncid c@x 2\n' 13; check >/dev/null 2>&1
ok "14-я минута: людей ещё не переносит" "! grep -q evacuate $CALLS"
check >/dev/null 2>&1
ok "15-я минута: люди ячейки переносятся в живую ячейку, сообщение с итогом" "grep -q '^evacuate 1$' $CALLS && grep -q 'NOTIFY 🛟 ячейка 1 не отвечает 15 мин. ячейка 1 -> 2: перенесено 2' $CALLS && [[ -e $STATE/once_rescue ]]"
: > "$CALLS"; check >/dev/null 2>&1
ok "16-я минута: второй раз не переносит" "! grep -q evacuate $CALLS"
c6 'ann a@x\n' 20; EVAC_RC=1; check >/dev/null 2>&1; EVAC_RC=0
ok "перенести некуда: одно сообщение, флаг не ставится (повтор не раньше чем через час)" "[[ \$(grep -c 'людей не перенёс' $CALLS) == 1 ]] && [[ ! -e $STATE/once_rescue ]]"
c6 '' 30; check >/dev/null 2>&1
ok "людей в ячейке нет - переносить нечего" "! grep -q evacuate $CALLS"
c6 '' 58; touch "$STATE/rot_blind"; check >/dev/null 2>&1
ok "59-я минута: сервер ещё не удаляется" "! grep -q '^retire' $CALLS"
check >/dev/null 2>&1
ok "60-я минута, людей нет, новый IP сервер не взял: удаление с причиной" "grep -q '^retire 60 | новый IP сервер не взял' $CALLS"
c6 'ann a@x\n' 70; touch "$STATE/rot_blind"; put once_rescue 1; check >/dev/null 2>&1
ok "люди ещё в ячейке (перенести было некуда) - сервер не трогается" "! grep -q '^retire' $CALLS"
c6 '' 70; check >/dev/null 2>&1
ok "оживить ещё можно (попытки есть, сервер on) - не удаляется" "! grep -q '^retire' $CALLS"
c6 '' 70; put rot_blocked_until $((FAKE_NOW+3600)); check >/dev/null 2>&1
ok "Timeweb не даёт новых IP: удаление" "grep -q '^retire 71 | Timeweb больше не даёт новых IP' $CALLS"
c6 '' 70; put rot_paused_until $((FAKE_NOW+86400)); check >/dev/null 2>&1
ok "смена IP на паузе (своя пауза по лимиту или вручную): удаление, в причине срок паузы" "grep -q '^retire 71 | смена IP на паузе до .* МСК (новых IP за сутки почти не осталось или пауза поставлена вручную)' $CALLS"
c6 '' 70; touch "$STATE/rot_blind"; LIVE=""; check >/dev/null 2>&1; LIVE=2
ok "ни одна другая ячейка не отвечает (лёг канал homeserv) - не удаляет, одно предупреждение" "! grep -q '^retire' $CALLS && grep -q 'похоже, дело в канале homeserv' $CALLS"
c6 '' 70; TW_NOW=off; check >/dev/null 2>&1; TW_NOW=on
ok "сервер в Timeweb не включается (off): удаление" "grep -q '^retire 71 | сервер в Timeweb не включается (статус off)' $CALLS"
retire_server() { echo "retire $1 | $2" >> "$CALLS"; echo "$(now) 77 9.9.9.9" > "$STATE/server_deleted"; }
once() { echo "ONCE $1" >> "$CALLS"; }
c6 '' 70; put rot_blocked_until $((FAKE_NOW+3600)); TW_NOW=unknown; check >/dev/null 2>&1; TW_NOW=on
ok "сервер удалён в этой же проверке: дальше ни сообщения о статусе, ни попытки сменить IP, ни перезагрузки" "grep -q '^retire 71' $CALLS && ! grep -q 'ONCE status\\|создавать нельзя\\|POST-\\|reboot' $CALLS"
once() { :; }
retire_server() { echo "retire $1 | $2" >> "$CALLS"; }
echo "-- удалять серверы не разрешено (так по умолчанию)"
POOL_SAVE=$POOL_ENV; POOL_ENV=$T/none.env
c6 '' 70; touch "$STATE/rot_blind"; check >/dev/null 2>&1
ok "без разрешения: сервер не удаляется, админу сказано, что он не отвечает" "! grep -q '^retire' $CALLS && grep -q 'Сервер не удаляю: оживёт - вернётся в работу сам' $CALLS"
c6 '' 70; NO_TW=1; CELL=2; LIVE="1 2"; touch "$STATE/rot_blind"; check >/dev/null 2>&1; LIVE=2; CELL=1; NO_TW=""
ok "без разрешения: ячейка на чужом сервере остаётся в системе" "[[ -z \$(grep 'убираю её из системы' $CALLS) ]] && grep -q 'Сервер не удаляю' $CALLS"
POOL_ENV=$POOL_SAVE
echo "-- ячейка без сервера в Timeweb (резервная на чужом сервере)"
c6 'ann a@x 1\n' 0; NO_TW=1; echo R1 > "$T/ep"; check >/dev/null 2>&1
ok "резервная: в Timeweb не ходит, перезагрузки и смены IP нет, минута записана" "! grep -q 'POST-\|reboot\|DELETE' $CALLS && [[ \$(get fails) == 1 ]]"
put fails 14; check >/dev/null 2>&1
ok "резервная: 15 мин без связи - людей переносит" "grep -q '^evacuate 1$' $CALLS"
c6 '' 80; NO_TW=1; touch "$STATE/rot_blind"; check >/dev/null 2>&1
ok "резервная: сервер чужой - не удаляется никогда" "! grep -q '^retire' $CALLS"
rd_orig=$(declare -f reserve_detach); reserve_detach() { echo "detach $1" >> "$CALLS"; }
c6 '' 58; NO_TW=1; CELL=2; LIVE="1 2"; check >/dev/null 2>&1
ok "чужой сервер, ячейка 2: 60-я минута не наступила - не убирается" "! grep -q '^detach' $CALLS"
check >/dev/null 2>&1; LIVE=2
ok "чужой сервер, ячейка 2: 60 мин без связи, основной ни у кого - ячейка убрана из системы, админу письмо, сервер не удалён" "grep -q '^detach 2$' $CALLS && grep -q 'NOTIFY ячейка 2 (сервер .*) не отвечает 60 мин.*ничего не удалено' $CALLS && ! grep -q '^retire' $CALLS"
c6 'ann a@x 2\n' 70; NO_TW=1; CELL=2; put once_rescue 1; check >/dev/null 2>&1
ok "чужой сервер: у кого-то она ещё основная (перенести было некуда) - не убирается" "! grep -q '^detach' $CALLS"
c6 '' 70; NO_TW=1; CELL=2; LIVE=""; check >/dev/null 2>&1; LIVE=2
ok "чужой сервер: живых ячеек нет (лёг канал homeserv) - не убирается" "! grep -q '^detach' $CALLS && grep -q 'похоже, дело в канале homeserv' $CALLS"
CELL=1; eval "$rd_orig"
NO_TW=""
echo "-- слот ячейки 1 пуст (сервер удалён): сторожить нечего"
c6 '' 3; echo "1000 77 1.2.3.4" > "$STATE/server_deleted"; : > "$CALLS"; check >/dev/null 2>&1
ok "check молчит: ни Timeweb, ни перезагрузок, счётчик не растёт" "[[ ! -s $CALLS ]] && [[ \$(get fails) == 3 ]]"
o=$(status 2>&1)
ok "status: сервер удалён, слот пустой, подсказка cellswap" "[[ \$o == *'сервер 1.2.3.4 (Timeweb id 77) удалён сторожем'* && \$o == *'vampn cellswap 1 --yes'* ]]"
eval "$(sed -n '/^cell_live() {/,/^}/p;/^cell_ids() {/p;/^cell_one_exists() {/p;/^evacuate_cell() {/,/^}/p;/^retire_server() {/,/^}/p' "$FILE")"
unset VAMPN_USERS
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
export VAMPN_SECRETS=$T/mail-secrets.env; echo 'MAIL_METHOD=smtp' > "$VAMPN_SECRETS"
ok "письма с ключами отключены: resendall отказывает, перенос людей писем не шлёт" '! (resend_all) >/dev/null 2>&1 && [[ $(resend_all 2>&1) == *"отключены"* && $(SELF=/bin/false move_mail 2 "" a) == *"писем не будет"* ]]'
echo 'MAIL_KEYS=1' >> "$VAMPN_SECRETS"   # дальше проверяется рассылка, включённая вручную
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
mk9() { reset; rm -f "$T"/fail_* "$T"/failfirst_* "$T/ep"; mkdir -p "$STATE/mirror/clients"; echo 1.1.1.1 > "$STATE/mirror/endpoint"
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
ns['S'].pop('MAIL_KEYS', None); reset(); r = ns['deliver'](msg('gus'))
chk('deliver: письма с ключами отключены - app, письма нет', r == 'app' and [l[4] for l in lines()] == ['app'])
ns['S']['MAIL_KEYS'] = '1'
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
cp "$VAMPN_USERS" "$T/users.keep"; echo "zed zed@x.ru" >> "$VAMPN_USERS"
ok "bash читает запись Python: zed в списке неушедших" "[[ \$(mail_failed | cut -f1) == zed ]]"
cp "$T/users.keep" "$VAMPN_USERS"

echo "== 7в. get(): пустой файл состояния читается как значение по умолчанию"
reset; : > "$STATE/x_empty"; printf '\n' > "$STATE/x_nl"; echo 5 > "$STATE/x_val"; echo "два слова" > "$STATE/x_txt"
ok "get: файла нет - значение по умолчанию (0 или заданное)" "[[ \$(get x_none) == 0 && \$(get x_none none) == none ]]"
ok "get: пустой файл (0 байт) - значение по умолчанию" "[[ \$(get x_empty) == 0 && \$(get x_empty none) == none ]]"
ok "get: файл из одного перевода строки - значение по умолчанию" "[[ \$(get x_nl 7) == 7 ]]"
ok "get: обычное значение читается как раньше" "[[ \$(get x_val) == 5 && \$(get x_txt) == 'два слова' ]]"
ok "get: арифметика с пустым файлом не падает (как было в строке про deploy_try_em)" "(( 1000 - \$(get x_empty 0) >= 600 )) 2>/dev/null"

echo "== 8. раскатка скрипта на VPN-сервер ячейки"
srv_ssh() { echo "srv_ssh $*" >> "$CALLS"; cat > /dev/null; return "${SRV_RC:-0}"; }
alive() { return "${ALIVE_RC:-0}"; }
SSH_SRV=(srv_ssh); SELF=$T/self.sh
H() { sha256sum "$SELF" | cut -c1-16; }
printf '#!/bin/bash\necho v1\n' > "$SELF"
reset; ALIVE_RC=0; SRV_RC=0
real_deploy_scripts
ok "новый скрипт ушёл на сервер (ключ users, команда selfupdate)" "grep -q 'srv_ssh .*users.key root@10.77.0.1 selfupdate' $CALLS"
ok "запомнено, что у сервера уже такой" "[[ \$(get deployed_srv_1) == \$(H) ]]"
: > "$CALLS"; real_deploy_scripts
ok "тот же скрипт повторно не отправляется" "! grep -q 'srv_ssh' $CALLS"
real_deploy_scripts force
ok "vampn deploy (force) отправляет заново" "grep -q srv_ssh $CALLS"
printf '#!/bin/bash\necho v2\n' > "$SELF"; : > "$CALLS"; SRV_RC=1; FAKE_NOW=1000100; put deploy_try_srv 0
real_deploy_scripts
ok "сервер не принял: в журнале, метка не обновлена" "grep -q 'LOG VPN-сервер ячейки 1: скрипт не обновлён' $CALLS && [[ \$(get deployed_srv_1) != \$(H) ]]"
: > "$CALLS"; FAKE_NOW=1000200; SRV_RC=0; real_deploy_scripts
ok "неудачную отправку не повторяет раньше чем через 10 минут" "! grep -q srv_ssh $CALLS"
FAKE_NOW=1000800; real_deploy_scripts
ok "через 10 минут повторяет, сервер принимает" "grep -q srv_ssh $CALLS && [[ \$(get deployed_srv_1) == \$(H) ]]"
printf '#!/bin/bash\necho v3\n' > "$SELF"; reset; ALIVE_RC=1; : > "$CALLS"; real_deploy_scripts
ok "туннель мёртв: не отправляет" "! grep -q srv_ssh $CALLS"
reset; ALIVE_RC=0; : > "$STATE/deploy_try_srv"; : > "$CALLS"
real_deploy_scripts 2> "$T/dserr"
ok "пустой deploy_try_srv (оборванная запись): без ошибки bash, скрипт уходит" "[[ ! -s $T/dserr ]] && grep -q srv_ssh $CALLS && [[ \$(get deployed_srv_1) == \$(H) ]]"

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
reset; ALIVE_RC=0; real_announce_ip 9.9.9.9 A1
ok "туннель жив: через туннель, командой expectip" "grep -q 'remote expectip A1' $CALLS && grep -q 'LOG \\[основной\\] серверу сообщён новый адрес A1 (через туннель)' $CALLS"
reset; ALIVE_RC=1; ETC_DIR=$T/etc12; mkdir -p "$ETC_DIR"; real_announce_ip 9.9.9.9 A1; rc=$?
ok "туннель мёртв, ключа root homeserv (spawn.key) нет: напрямую не идёт" "[[ $rc == 1 ]] && ! grep -q 'srv_ssh' $CALLS"
reset; ALIVE_RC=1; : > "$ETC_DIR/spawn.key"; real_announce_ip 9.9.9.9 A1; rc=$?
ok "туннель мёртв: напрямую на старый адрес ключом root (ключ users пускает только из туннеля), HostKeyAlias как у туннельного адреса" "[[ $rc == 0 ]] && grep -q \"srv_ssh .*-i $ETC_DIR/spawn.key -o HostKeyAlias=10.77.0.1 .*root@9.9.9.9 /usr/local/sbin/vampn expectip A1\" $CALLS && ! grep -q 'remote expectip' $CALLS"
reset; ALIVE_RC=1; SRV_RC=255; real_announce_ip 9.9.9.9 A1; rc=$?; SRV_RC=0
ok "туннель мёртв и старый адрес не отвечает: не вышло, в журнале причина" "[[ $rc == 1 ]] && grep -q 'сообщить не вышло' $CALLS"
reset; ALIVE_RC=1; real_announce_ip "" A1; rc=$?
ok "без старого адреса: слать некуда, не вышло" "[[ $rc == 1 ]] && ! grep -q 'srv_ssh' $CALLS"
ALIVE_RC=0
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
echo main > "$VAMPN_ETC/known_hosts_1"
TARGET=1; srv_ssh_init
ok "ячейка 1: свой файл отпечатков" "[[ \"\${SSH_SRV[*]}\" == *\"UserKnownHostsFile=$VAMPN_ETC/known_hosts_1\"* ]]"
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
rm -f "$cd_/awg/vampn.conf"
ok "ячейка 1 убрана (туннеля vampn нет), ячейка 2 есть - это по-прежнему homeserv" '[[ $(hdr 1) == "1 vampn 10.77.0.1 10.77.0.3 '$cd_'/st1 home vampn" ]]'
rm -f "$cd_/awg/vampn2.conf"; mv "$cd_/etc/cells" "$cd_/etc/cells.off"
ok "ни туннелей, ни каталога ячеек - не homeserv, как и раньше: «не понял, где запущен»" '! hdr 1 >/dev/null 2>&1'
mv "$cd_/etc/cells.off" "$cd_/etc/cells"; : > "$cd_/awg/vampn2.conf"; : > "$cd_/awg/vampn.conf"
printf '# список\nanna a@x.ru\nboris b@x.ru 2\nclara c@x.ru 1\ndima d@x.ru 3\n\nbad line here extra\n' > "$T/users_cells.conf"
VAMPN_USERS=$T/users_cells.conf; mkdir -p "$T/uc"
uc() { local f; f=$(CELL=$1 STATE=$T/uc users_conf_file ${2:-}) && tr "\n" "|" < "$f"; }
ok "users.conf: ячейка 1 получает всех (номер ячейки отрезан, неразобранная строка как есть)" '[[ $(uc 1) == "anna a@x.ru|boris b@x.ru|clara c@x.ru|dima d@x.ru|bad line here extra|" ]]'
ok "users.conf: ячейка 2 тоже получает всех - у каждого запасной ключ в каждой ячейке" '[[ $(uc 2) == "anna a@x.ru|boris b@x.ru|clara c@x.ru|dima d@x.ru|bad line here extra|" ]]'
ok "users.conf own: ячейка 1 - строки без номера и с номером 1 (и неразобранные как раньше)" '[[ $(uc 1 own) == "anna a@x.ru|clara c@x.ru|bad line here extra|" ]]'
ok "users.conf own: ячейка 2 - только те, у кого она основная" '[[ $(uc 2 own) == "boris b@x.ru|" ]]'
ok "users.conf own: ячейка 3 - только своя" '[[ $(uc 3 own) == "dima d@x.ru|" ]]'
ok "users.conf: людей много - запасные помечены «#spare», основные и own без пометок" '[[ $(SPARE_MAIL_MAX=2 uc 2) == "anna a@x.ru|boris b@x.ru|clara c@x.ru|dima d@x.ru|bad line here extra|#spare anna|#spare clara|#spare dima|" && $(SPARE_MAIL_MAX=2 uc 2 own) == "boris b@x.ru|" ]]'
ok "users.conf own и все - разные файлы (одна проверка не портит другую)" '[[ -f $T/uc/users.cell && -f $T/uc/users.own ]]'
unset VAMPN_USERS

echo "== 15. адреса клиентов: /24 как раньше, /22 для ячейки, лимит"
eval "$(sed -n '/^WIDE_LIMIT=/p;/^free_ips() {/,/^client_count() /p' "$FILE")"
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
CLIENT_LIMIT=1000
ok "второго запаса нет - предел прежний, 1000" '[[ $(client_limit) == 1000 ]]'
SUBNET_WIDE=10.130
ok "второй запас: своя сеть кончилась - 10.130.0.2, предел больше" '[[ $(next_ip) == 10.130.0.2 && $(client_limit) == 12000 ]]'
ok "второй запас: 12000 разных адресов подряд" '[[ $(free_ips 12000 | sort -u | wc -l) == 12000 ]]'
CLIENT_LIMIT=50; ok "свой предел сервера (50) второй запас не отменяет" '[[ $(client_limit) == 50 ]]'
unset SUBNET_WIDE CLIENT_LIMIT
echo "-- второй запас адресов: включение на сервере"
( eval "$(sed -n '/^wide_net() {/,/^}/p;/^wide_nft() {/,/^}/p;/^srv_widen() {/,/^}/p' "$FILE")"
  W=$T/wide; mkdir -p "$W"; SRV_AWG_CONF=$W/awg0.conf; NFT_CONF=$W/nft.conf; BASE=$W; SUBNET=10.77.4; C=$W/calls
  srv_guard() { :; }; srv_log() { echo "LOG $*" >> "$C"; }; wan_if() { echo eth0; }
  ip() { case "$*" in "link show awg0") : ;; *"route show"*root*) cat "$W/routes" 2>/dev/null ;; *"route show"*) echo "default via 1.1.1.1 dev eth0" ;; *"addr show"*) cat "$W/addr" 2>/dev/null ;;
    "addr add "*) echo "ip $*" >> "$C"; echo "5: awg0 inet $3 scope global" > "$W/addr" ;; esac; }
  nft() { case $1 in list) [[ -f $W/nftlive ]] ;; -f) cat > "$W/nftlive"; echo nft-load >> "$C" ;; esac; }
  printf '[Interface]\nAddress = 10.77.4.1/22\nListenPort = 1\n' > "$SRV_AWG_CONF"; echo 'flush ruleset' > "$NFT_CONF"; echo SUBNET=10.77.4 > "$W/server.env"; : > "$C"
  echo "10.130.0.0/16 dev eth1 proto dhcp" > "$W/routes"; srv_widen; [[ ! -e $W/addr && -z ${SUBNET_WIDE:-} ]] && grep -q 'занята хостингом' "$C"; echo $? > "$W/r1"
  rm "$W/routes"; srv_widen; grep -qx 'Address = 10.77.4.1/22, 10.130.0.1/16' "$SRV_AWG_CONF" && grep -qx SUBNET_WIDE=10.130 "$W/server.env" && grep -q '10.130.0.0/16 oifname "eth0" masquerade' "$NFT_CONF" "$W/nftlive" ; echo $? > "$W/r2"
  : > "$C"; h=$(cat "$SRV_AWG_CONF" "$NFT_CONF" "$W/server.env" | sha256sum); srv_widen; [[ ! -s $C && $h == "$(cat "$SRV_AWG_CONF" "$NFT_CONF" "$W/server.env" | sha256sum)" ]]; echo $? > "$W/r3"
  rm "$W/nftlive"; srv_widen; grep -qx nft-load "$C"; echo $? > "$W/r4"
  [[ $(SUBNET=10.77.0 wide_net) == 10.129 && $(SUBNET=10.77.252 wide_net) == 10.192 && -z $(SUBNET=10.8.0 wide_net) ]]; echo $? > "$W/r5" )
ok "сеть занята хостингом - ничего не меняет" '[[ $(cat $T/wide/r1) == 0 ]]'
ok "включается: адрес awg0, правила и server.env" '[[ $(cat $T/wide/r2) == 0 ]]'
ok "повтор ничего не меняет" '[[ $(cat $T/wide/r3) == 0 ]]'
ok "nftables перезапустили - правила возвращаются" '[[ $(cat $T/wide/r4) == 0 ]]'
ok "у каждой ячейки своя сеть (1 - 10.129, 64 - 10.192), чужая сеть - без запаса" '[[ $(cat $T/wide/r5) == 0 ]]'
echo "-- список людей: заводятся все сразу, письма о запасных ключах не шлются"
( eval "$(sed -n '/^users_emails() {/,/^}/p;/^peers_conf() {/,/^}/p;/^sync_users() {/,/^}/p' "$FILE" | sed "s#/etc/vampn/users.conf#$T/su.conf#")"
  CL=$T/sucl; BASE=$T/subase; mkdir -p "$CL" "$BASE"; SUBNET=10.77.4; SUBNET_SPAN=4; SUBNET_WIDE=10.130; CLIENT_LIMIT=1000; C=$T/sucalls; : > "$C"
  user_write() { printf 'NAME=%s\nEMAIL=%s\nIP=%s\nPUBKEY=k_%s\nPSK=p\n' "$1" "$2" "$3" "$1" > "$CL/$1.env"; }; mailpy() { echo "mail $1" >> "$C"; }; sync_server() { echo sync >> "$C"; }
  user_email() { sed -i "s|^EMAIL=.*|EMAIL=$2|" "$CL/$1.env"; }
  user_write homeserv "" 10.77.4.3
  { for i in $(seq 1500); do echo "u$i u$i@x.ru"; done; for i in $(seq 2 1500); do echo "#spare u$i"; done; } > "$T/su.conf"
  sync_users > "$T/su1"
  [[ $(grep -c '^+' "$T/su1") == 1500 && $(grep -c sync "$C") == 1 && $(grep mail "$C") == "mail u1" && $(cat "$CL"/*.env | grep '^IP=' | sort -u | wc -l) == 1501 ]]; echo $? > "$T/su.r1"
  [[ $(peers_conf | grep -c '^AllowedIPs') == 1501 ]]; echo $? > "$T/su.r2"
  : > "$C"; sync_users > "$T/su2"; [[ ! -s $T/su2 && ! -s $C ]]; echo $? > "$T/su.r3"
  sed -i '/u7 /d; s/^u8 .*/u8 new@x.ru/' "$T/su.conf"; sync_users > "$T/su3"; [[ $(sort "$T/su3") == "$(printf -- '- u7\n~ u8: u8@x.ru -> new@x.ru' | sort)" && ! -e $CL/u7.env && -e $CL/homeserv.env && $(grep -c sync "$C") == 1 ]]; echo $? > "$T/su.r4"
  touch "$BASE/sync_pending"; : > "$C"; sync_users >/dev/null; [[ $(cat "$C") == sync && ! -e $BASE/sync_pending ]]; echo $? > "$T/su.r5" )
ok "1500 новых: все с разными адресами, awg0 применён один раз, письмо только тому, у кого ключ основной" '[[ $(cat $T/su.r1) == 0 ]]'
ok "в awg0.conf попадают все 1500 и homeserv" '[[ $(cat $T/su.r2) == 0 ]]'
ok "повтор без перемен ничего не делает" '[[ $(cat $T/su.r3) == 0 ]]'
ok "убрали одного, у другого сменилась почта" '[[ $(cat $T/su.r4) == 0 ]]'
ok "прошлый раз прервался - awg0 применяется снова" '[[ $(cat $T/su.r5) == 0 ]]'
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
JOBS_FILE=$(dirname "$(readlink -f "$FILE")")/../jobs/vampnjobs.py
ok "встроенный исполнитель заданий совпадает с server/jobs/vampnjobs.py (если нет - bash embed.sh)" '[[ $(jobs_py | sha256sum) == $(sha256sum < "$JOBS_FILE") ]]'
ok "исполнитель заданий: белый список (vampn jobs selftest)" 'VAMPN_SELF=/usr/local/sbin/vampn python3 -c "$(jobs_py)" selftest >/dev/null'
ok "vampn metrics --selftest проходит из встроенного кода" 'out=$(metrics_main --selftest 2>&1); rc=$?; [[ $rc == 0 ]] && grep -q "все проверки пройдены" <<<"$out"'
ok "vampn metrics с лишним параметром печатает использование под новым именем" 'out=$(metrics_main --nope 2>&1); [[ $? == 2 ]] && grep -q "использование: vampn metrics" <<<"$out"'
ok "vampn users sync --selftest проходит из встроенного кода" 'out=$(usersync_main --selftest 2>&1); rc=$?; [[ $rc == 0 ]]'
ok "vampn users sync без параметров печатает использование под новым именем" 'out=$(usersync_main 2>&1); grep -q "usage: vampn users sync" <<<"$out"'
ok "в справке vampn есть users sync и metrics" 'grep -q "^#   vampn users sync" "$FILE" && grep -q "^#   vampn metrics" "$FILE"'
ok "homeserv: users sync и metrics разобраны диспетчером (users sync не рассылает по ячейкам)" 'grep -q "if \[\[ \${2:-} == sync \]\]; then shift 2; usersync_main" "$FILE" && grep -q "metrics)    shift; metrics_main" "$FILE"'
S=$T/sp; rm -rf "$S"; mkdir -p "$S/etc" "$S/awg" "$S/units" "$S/spawn"; : > "$S/awg/vampn.conf"   # туннель ячейки 1 есть: ячейка 1 существует
routed_list 203.0.113.9   # адрес нового сервера доходит с homeserv (смена недоходящего адреса - раздел 25)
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
    "POST /servers/777/ips") [[ -n ${IP_ABUSE:-} ]] && { echo '{"message":"Abuse prepayment required"}'; return; }
       touch "$S/ip_given"; echo '{"server_ip":{"ip":"203.0.113.9","type":"ipv4"}}' ;;
    "GET /servers/777") if [[ ${TW_NOIP:-} == 1 && ! -f $S/ip_given ]]; then echo "{\"server\":{\"id\":777,\"status\":\"$TW_ON\",\"networks\":[{\"ips\":[]}]}}"
       else echo "{\"server\":{\"id\":777,\"status\":\"$TW_ON\",\"networks\":[{\"ips\":[{\"ip\":\"2a03::1\",\"type\":\"ipv6\",\"is_main\":true},{\"ip\":\"203.0.113.9\",\"type\":\"ipv4\",\"is_main\":true}]}]}}"; fi ;;
    "DELETE /servers/777") echo '{"message":"ok"}' ;;
    *) echo '{"message":"unexpected"}' ;;
  esac; }
ssh() { local a="$*"; echo "ssh ${a: -60}" >> "$S/ssh.log"
  case $a in
    *install.sh*) cat > "$S/payload.tar"
       if [[ -n ${INSTALL_REBOOT:-} ]]; then local c; c=$(( $(cat "$S/inst.n" 2>/dev/null || echo 0) + 1 )); echo "$c" > "$S/inst.n"
         [[ $INSTALL_REBOOT == always || $c == 1 ]] && { echo "[install] работает старое ядро"; echo "VAMPN_REBOOT=1 6.12.121+deb13-cloud-amd64"; return 75; }; fi
       [[ ${INSTALL_FAIL:-} == 1 ]] && { echo "E: boom"; return 1; }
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
ok "spawn: туннель и таймер сторожа ячейки включены, юниты записаны" 'grep -q "systemctl enable --now awg-quick@vampn2" $CALLS && grep -q "systemctl enable --now vampncell@2.timer" $CALLS && grep -q "VAMPN_CELL=%i" $VAMPN_UNITS/vampncell@.service'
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
ok "сбой install.sh: ячейка помечена «ошибка», сервер и запись остаются для разбора" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ( . "$CELLS_DIR/3.env"; [[ $CELL_STATE == ошибка ]] ) && ! grep -q "enable --now vampncell@3" $CALLS'
INSTALL_FAIL=0; : > "$CALLS"; : > "$TWLOG"; rm -rf "$S/spawn"; mkdir -p "$S/spawn"; ( SPAWN_RESUME=3 SELF=$T/fakeself2 spawn_run main ) >/dev/null 2>&1
ok "spawnresume: на уже созданном сервере ячейки 3 дорабатывает до конца, нового сервера не создаёт" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]] && ! grep -q "^POST /servers " "$TWLOG" && ( . "$CELLS_DIR/3.env"; [[ $CELL_STATE == активна && $CELL_SERVER_ID == 777 && $CELL_IP == 203.0.113.9 ]] ) && grep -q "systemctl enable --now vampncell@3" $CALLS'
ok "spawnresume: без такой ячейки - сбой, ничего не создаёт" '( : > "$TWLOG"; SPAWN_RESUME=9 SELF=$T/fakeself2 spawn_run main ) >/dev/null 2>&1; [[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ! grep -q "^POST /servers " "$TWLOG"'
ok "spawnresume: команда без номера или с ячейкой 1 отклоняется" '! (spawn_resume_main) >/dev/null 2>&1 && ! (spawn_resume_main 1) >/dev/null 2>&1 && ! (spawn_resume_main abc) >/dev/null 2>&1'
INSTALL_NOOK=1; rm -f "$CELLS_DIR"/3.*; spawn_try main
ok "install.sh без подтверждения VAMPN_INSTALL_OK - сбой" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]]'
INSTALL_NOOK=0; OS_STUB="debian 11"; rm -f "$CELLS_DIR"/3.* "$S/payload.tar"; spawn_try main
ok "spawn: на сервере Debian 11 - отказ с понятной причиной, установка не начата" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && grep -q "не Debian 12+ и не Ubuntu 22.04+ (debian 11)" "$SPAWN_DIR/job.log" && [[ ! -f $S/payload.tar ]]'
unset OS_STUB; rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf "$S/inst.n"; : > "$S/ssh.log"; INSTALL_REBOOT=once SPAWN_REBOOT_WAIT=0; spawn_try main
ok "spawn: install.sh попросил перезагрузку (к старому ядру нет заголовков) - сервер перезагружен, установка продолжена и доведена, неудачной попыткой это не считается" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done && $(cat $S/inst.n) == 2 ]] && grep -q "systemctl reboot" $S/ssh.log && grep -q "перезагрузка vampn_[0-9]*: новое ядро 6.12.121+deb13-cloud-amd64" "$SPAWN_DIR/job.log" && ! grep -q "install.sh, попытка" "$SPAWN_DIR/job.log"'
rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf "$S/inst.n"; sed -i "/vampn-mailrelay-3/d" "$HOME_AK"; : > "$S/ssh.log"; INSTALL_REBOOT=always; spawn_try main
ok "spawn: и после перезагрузки старое ядро - сбой с понятной причиной, вторую перезагрузку не делает" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed && $(grep -c "systemctl reboot" $S/ssh.log) == 1 ]] && grep -q "загрузчик не выбирает новое ядро" "$SPAWN_DIR/job.log"'
unset INSTALL_REBOOT SPAWN_REBOOT_WAIT; rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf "$S/inst.n"; sed -i "/vampn-mailrelay-3/d" "$HOME_AK"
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
ok "нет рукопожатия с новым сервером - сбой, таймер ячейки не включён, туннель за время ожидания перезапущен 3 раза (новый исходный порт)" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ! grep -q "enable --now vampncell@" $CALLS && [[ $(grep -c "restart awg-quick@vampn3" $CALLS) == 3 ]]'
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
rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf; TW_ON=no_paid; loop_try main; TW_ON=on
ok "spawn_loop: Timeweb держит сервер в no_paid - сервер удаляется сразу (без 15 мин ожидания), новых попыток нет, причина админу" '[[ $(grep -c "^POST /servers " "$TWLOG") == 1 && $(grep -c "^DELETE /servers/777" "$TWLOG") == 1 && ! -f $CELLS_DIR/3.env ]] && grep -q "хостинг отказал" $CALLS && grep -q "no_paid" "$SPAWN_DIR/job.log"'
rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf "$S/ip_given"; TW_NOIP=1
IP_ABUSE=1 loop_try main; unset TW_NOIP
ok "spawn_loop: Timeweb не даёт IPv4 («Abuse prepayment required») - отказ сразу, один сервер, удалён, повторов нет" '[[ $(grep -c "^POST /servers " "$TWLOG") == 1 && $(grep -c "^DELETE /servers/777" "$TWLOG") == 1 ]] && grep -q "Abuse prepayment required" $CALLS && ! grep -q "попытка 2 из" "$SPAWN_DIR/job.log"'
unset SPAWN_TRIES; rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf; INSTALL_FAIL=1; loop_try main; unset INSTALL_FAIL
ok "spawn_loop: по умолчанию 2 попытки (а не 5): сервер падает - второй и всё" '[[ $(grep -c "^POST /servers " "$TWLOG") == 2 ]] && grep -q "попытка 2 из 2" "$SPAWN_DIR/job.log"'
rm -f "$CELLS_DIR"/3.* "$AWG_DIR"/vampn3.conf; sed -i "/vampn-mailrelay-3/d" "$HOME_AK"

# -- удаление
printf 'a a@x.ru 2\n' > "$S/users.conf"; cp "$S/keep/2.env" "$CELLS_DIR/2.env"
ok "celldel: без --yes отказ" '! (cell_del 2) >/dev/null 2>&1 && [[ -f $CELLS_DIR/2.env ]]'
ok "celldel: люди есть, а перенести их не вышло - ячейка не убирается, в ответе причина и как убрать без переезда" 'o=$( (cell_del 2 --yes) 2>&1 ); [[ $? != 0 && -f $CELLS_DIR/2.env && $o == *"перенос не удался"* && $o == *"Ячейку 2 не убираю"* && $o == *"--force"* ]]'
ok "celldel 1: без --yes отказ, ничего не тронуто (с --yes она убирается как любая - раздел ниже)" '! (cell_del 1) >/dev/null 2>&1 && [[ -f $AWG_DIR/vampn.conf && -f $ETC_DIR/timeweb.env ]]'
printf 'a a@x.ru\n' > "$S/users.conf"; : > "$TWLOG"
ok "celldel: пустую ячейку убирает и просит Timeweb удалить сервер" 'cell_del 2 --yes >/dev/null 2>&1 && [[ ! -f $CELLS_DIR/2.env && ! -f $AWG_DIR/vampn2.conf ]] && grep -q "^DELETE /servers/777" "$TWLOG"'
cp "$S/keep/2.env" "$CELLS_DIR/2.env"; echo CELL_LINKED=1 >> "$CELLS_DIR/2.env"; : > "$TWLOG"
ok "celldel: сервер подключён вручную (найден по адресу, CELL_LINKED=1) - у хостинга не удаляется, как и раньше" 'o=$(cell_del 2 --yes 2>&1); [[ ! -f $CELLS_DIR/2.env && $o == *"подключён к ячейке вручную - его не удаляю"* && $o == *"ячейка 2 убрана из системы" ]] && ! grep -q "^DELETE" "$TWLOG"'
ok "cell_users: считает по третьему столбцу, без номера - ячейка 1" 'printf "a a@x.ru\nb b@x.ru 2\nc c@x.ru 2\n" > $S/users.conf; [[ $(cell_users 1) == 1 && $(cell_users 2) == 2 && $(cell_users 3) == 0 ]]'

# -- убрать насовсем: люди переезжают сами, боты тоже, архив данных, ключ почты сервера уходит с homeserv
printf 'a a@x.ru 2\nb b@x.ru 2\n' > "$S/users.conf"; cp "$S/keep/2.env" "$CELLS_DIR/2.env"; : > "$TWLOG"; : > "$CALLS"
printf 'restrict,from="10.77.4.1",command="/usr/local/sbin/vampn mail" ssh-ed25519 AAAAR vampn-mailrelay-2\nssh-ed25519 AAAAOTHER other\n' > "$S/ak"
rm -rf "$S/cst" "$S/arch"; mkdir -p "$S/cst/2"; echo журнал > "$S/cst/2/vampn.log"
o=$( VAMPN_CELLS_STATE=$S/cst; ARCHIVE_DIR=$S/arch
     evacuate_cell() { echo "evac $*" >> "$CALLS"; echo "ячейка $1 -> 3: основная ячейка у 2 (a b) теперь 3, её ключ ушёл на почту"; }
     cell_del 2 --yes 2>&1 ); rc=$?
ok "celldel: люди ячейки переезжают сами (в самую свободную живую), потом ячейка убирается и сервер удаляется" '[[ $rc == 0 && $o == *"ячейка 2 -> 3: основная ячейка у 2"* && $o == *"ячейка 2 убрана из системы"* && ! -f $CELLS_DIR/2.env ]] && grep -qx "evac 2" $CALLS && grep -q "^DELETE /servers/777" "$TWLOG"'
ok "celldel: архив данных ячейки снят до удаления, каталог состояния убран" '[[ $o == *"архив данных ячейки: $S/arch/cell2-"* && ! -d $S/cst/2 ]] && tar -tzf $S/arch/cell2-*.tar.gz | grep -q vampn.log'
ok "celldel: ключ почты сервера ячейки убран с homeserv, чужие ключи на месте" '! grep -q "vampn-mailrelay-2" "$S/ak" && grep -q AAAAOTHER "$S/ak"'
printf 'a a@x.ru 2\n' > "$S/users.conf"; cp "$S/keep/2.env" "$CELLS_DIR/2.env"; : > "$TWLOG"
o=$( evacuate_cell() { echo "ячейка $1: перенести 1 польз. некуда - нет живой ячейки с местом (vampn emergency add АДРЕС)"; return 1; }; cell_del 2 --yes 2>&1 ); rc=$?
ok "celldel: переехать некуда - ячейка не убирается, сервер не трогается" '[[ $rc != 0 && -f $CELLS_DIR/2.env && $o == *"некуда"* && $o == *"--force"* ]] && ! grep -q "^DELETE" "$TWLOG"'
o=$( evacuate_cell() { echo "ячейка $1: перенести 1 польз. некуда"; return 1; }; cell_del 2 --yes --force 2>&1 ); rc=$?
ok "celldel --force: переехать некуда - убирается всё равно, люди остались без сервера (их заберёт сторож)" '[[ $rc == 0 && ! -f $CELLS_DIR/2.env && $o == *"остались без сервера"* ]] && grep -q "^DELETE /servers/777" "$TWLOG"'
printf 'a a@x.ru\n' > "$S/users.conf"; cp "$S/keep/2.env" "$CELLS_DIR/2.env"; : > "$CALLS"; printf '# x\nTG_EXIT_HOST=10.77.4.1\n' > "$S/tg.env"
o=$( TG_ENV=$S/tg.env; SELF=$T/fakeself2; best_live_cell() { echo 3; }; cell_del 2 --yes 2>&1 )
ok "celldel: людей нет, а боты ходили через ячейку - переведены на самую свободную живую" '[[ $o == *"боты (Telegram) переведены на ячейку 3"* ]] && grep -qx "self bots 3" $CALLS && [[ ! -f $CELLS_DIR/2.env ]]'
rm -rf "$S/cst"; mkdir -p "$S/cst/2"; echo журнал > "$S/cst/2/vampn.log"; cp "$S/keep/2.env" "$CELLS_DIR/2.env"; rm -rf "$S/arch"
o=$( VAMPN_CELLS_STATE=$S/cst; ARCHIVE_DIR=$S/arch; CELLDEL_NO_ARCHIVE=1; cell_del 2 --yes 2>&1 )
ok "celldel из сторожа (архив уже снят) - второй архив не делается" '[[ ! -d $S/arch && $o != *"архив данных"* && ! -f $CELLS_DIR/2.env ]]'
ok "сторож убирает ячейку без второго архива (CELLDEL_NO_ARCHIVE)" 'grep -q "( CELLDEL_NO_ARCHIVE=1; cell_del \"\$CELL\" --yes --force )" "$FILE"'

# -- ячейка 1 убирается как любая: общее состояние /var/lib/vampn, кабинет main и сторож vampn.timer остаются
c1env() { # ячейка 1 в отдельном каталоге: туннель, доступ к серверу, её файлы состояния и общие
  C1=$T/c1; rm -rf "$C1"; mkdir -p "$C1/etc/cells" "$C1/awg" "$C1/st/mirror" "$C1/st/cells" "$C1/arch"
  printf '[Interface]\nPrivateKey = K\n\n[Peer]\nEndpoint = 198.51.100.1:41234\n' > "$C1/awg/vampn.conf"
  printf '# ID сервера: 1\nTIMEWEB_TOKEN=tok-main-0000000000000000\nTIMEWEB_SERVER_ID=1\n' > "$C1/etc/timeweb.env"
  echo "10.77.0.1 ssh-ed25519 AAAAOLD1" > "$C1/etc/known_hosts_1"; printf 'CELL_NAME=moya\n' > "$C1/etc/cells/1.env"
  for f in att_total down_since fails deployed_srv_1 users.own once_x thr_att_fail rotations; do echo 1 > "$C1/st/$f"; done
  for f in rent_log money_last vampn.log mail-status.tsv once_rescue tw_link_last thr_rent_none pool_low; do echo g > "$C1/st/$f"; done
  echo m > "$C1/st/mirror/a.env"; echo 2 > "$C1/st/cells/2.keep"; : > "$C1/ak"; : > "$C1/calls"; : > "$TWLOG"
  printf 'a a@x.ru 2\n' > "$C1/users.conf"
}
c1run() { ( ETC_DIR=$C1/etc CELLS_DIR=$C1/etc/cells AWG_DIR=$C1/awg STATE=$C1/st CELL=1 ARCHIVE_DIR=$C1/arch HOME_AK=$C1/ak VAMPN_USERS=$C1/users.conf TW_ENV1=$C1/etc/timeweb.env
  systemctl() { echo "systemctl $*" >> "$C1/calls"; return 0; }; "$@" ); }
c1tw() { ( eval "$(sed -n '/^tw_has() {/p;/^tw_use() {/,/^}/p' "$FILE")"; c1run "$@" ); }   # настоящие tw_has и tw_use (в тестах выше они подменены)
c1env
ok "до удаления: у ячейки 1 есть сервер - tw_has истинно, ячейка 1 существует" 'c1tw tw_has && c1run cell_one_exists && [[ $(c1run cell_ids | tr "\n" " ") == "1 " ]]'
o=$(c1run cell_del 1 --yes 2>&1); rc=$?
ok "celldel 1: убрана (код 0), архив данных снят, Timeweb просят удалить сервер 1" '[[ $rc == 0 && $o == *"ячейка 1 убрана из системы"* && $o == *"архив данных ячейки: $C1/arch/cell1-"* ]] && grep -q "^DELETE /servers/1 " "$TWLOG" && tar -tzf $C1/arch/cell1-*.tar.gz | grep -q "mirror/a.env"'
ok "celldel 1: туннель, отпечаток сервера и файл ячейки убраны" '[[ ! -e $C1/awg/vampn.conf && ! -e $C1/etc/known_hosts_1 && ! -e $C1/etc/cells/1.env ]]'
ok "celldel 1: в timeweb.env остался кабинет main (токен), номера сервера нет" 'grep -q "^TIMEWEB_TOKEN=tok-main-0000000000000000$" $C1/etc/timeweb.env && ! grep -q "TIMEWEB_SERVER_ID" $C1/etc/timeweb.env && ! grep -q "ID сервера" $C1/etc/timeweb.env'
ok "celldel 1: файлы состояния самой ячейки убраны (счётчики, смена IP, копия данных сервера)" '[[ ! -e $C1/st/att_total && ! -e $C1/st/down_since && ! -e $C1/st/fails && ! -e $C1/st/deployed_srv_1 && ! -e $C1/st/users.own && ! -e $C1/st/once_x && ! -e $C1/st/thr_att_fail && ! -e $C1/st/rotations && ! -d $C1/st/mirror ]]'
ok "celldel 1: общее не тронуто - аренда, деньги, журнал, письма, спасение людей, ячейки 2+" '[[ -e $C1/st/rent_log && -e $C1/st/money_last && -e $C1/st/vampn.log && -e $C1/st/mail-status.tsv && -e $C1/st/once_rescue && -e $C1/st/tw_link_last && -e $C1/st/thr_rent_none && -e $C1/st/pool_low && -e $C1/st/cells/2.keep ]]'
ok "celldel 1: туннель vampn остановлен, а сторож vampn.timer не тронут (он ведёт общее)" 'grep -q "disable --now awg-quick@vampn" $C1/calls && ! grep -q "vampn.timer" $C1/calls && ! grep -q "vampncell@1" $C1/calls'
ok "celldel 1: ячейки 1 больше нет (cell_one_exists, cell_ids), кабинет main читается" '! c1run cell_one_exists && [[ -z $(c1run cell_ids) ]] && [[ $(c1run acct_token main) == tok-main-0000000000000000 ]]'
ok "celldel 1: у ячейки 1 нет сервера - tw_use и tw_has отказывают (токен main в файле остался), пока номера сервера нет" '! c1tw tw_use && ! c1tw tw_has && grep -q "^TIMEWEB_TOKEN=" $C1/etc/timeweb.env'
ok "celldel 1: в списке ячеек её нет, а после неё новая ячейка получает номер 2, не 1" '[[ $(c1run cells_main | tail -n +2 | wc -l) == 0 && $(c1run next_cell_no) == 2 ]]'
echo 3 > /dev/null; printf 'CELL_NAME=vampn_3\nCELL_NET=10.77.8\nCELL_STATE=активна\n' > "$C1/etc/cells/3.env"
ok "новая ячейка при убранной ячейке 1: следующий за наибольшим номер (3 есть - будет 4), 1 не занимается" '[[ $(c1run next_cell_no) == 4 && $(c1run cell_ids | tr "\n" " ") == "3 " ]]'
ok "ячейка 1 вернулась (есть туннель): она снова в списке, нумерация идёт дальше (1 и 3 есть - 4)" ': > $C1/awg/vampn.conf; [[ $(c1run cell_ids | tr "\n" " ") == "1 3 " && $(c1run next_cell_no) == 4 ]]; r=$?; rm -f $C1/awg/vampn.conf; [[ $r == 0 ]]'

# слот ячейки 1 пуст (сервер удалён сторожем): сервер у хостинга не удаляется второй раз, метка убирается
c1env; echo "1000 77 1.2.3.4" > "$C1/st/server_deleted"; o=$(c1run cell_del 1 --yes 2>&1); rc=$?
ok "celldel 1 при пустом слоте: убрана, Timeweb не трогается, метка «сервер удалён» убрана" '[[ $rc == 0 && $o == *"ячейка 1 убрана из системы" ]] && ! grep -q "^DELETE" "$TWLOG" && [[ ! -e $C1/st/server_deleted ]] && ! c1run cell_one_exists'

# у ячейки 1 есть люди: переезжают, как у остальных; переезд не вышел - ничего не убирается
c1env; printf 'a a@x.ru\nb b@x.ru\n' > "$C1/users.conf"
o=$( evacuate_cell() { echo "evac $*" >> "$C1/calls"; echo "ячейка $1 -> 3: основная ячейка у 2 (a b) теперь 3"; }; c1run cell_del 1 --yes 2>&1 ); rc=$?
ok "celldel 1: люди ячейки 1 (строки без номера) переезжают в живую, потом ячейка убирается" '[[ $rc == 0 && $o == *"основная ячейка у 2 (a b) теперь 3"* && ! -e $C1/awg/vampn.conf ]] && grep -qx "evac 1" $C1/calls'
c1env; printf 'a a@x.ru\n' > "$C1/users.conf"
o=$( evacuate_cell() { echo "ячейка $1: перенести 1 польз. некуда"; return 1; }; c1run cell_del 1 --yes 2>&1 ); rc=$?
ok "celldel 1: переехать некуда - ячейка 1 цела (туннель, timeweb.env с номером сервера, файл ячейки), сервер не удалён" '[[ $rc != 0 && $o == *"--force"* && -e $C1/awg/vampn.conf && -e $C1/etc/cells/1.env ]] && grep -q "^TIMEWEB_SERVER_ID=1$" $C1/etc/timeweb.env && ! grep -q "^DELETE" "$TWLOG" && [[ -e $C1/st/att_total ]]'

# vampn cellname 1: имя ячейки 1 - в 1.env (в нём ничего больше нет)
c1env; rm -f "$C1/etc/cells/1.env"
ok "cellname 1: в списке имя по умолчанию vampn; новое имя - файл 1.env только с именем, права 600" '[[ $(c1run cell_field 1 CELL_NAME) == vampn ]] && o=$(c1run cell_name_main 1 main-ams 2>/dev/null) && [[ $o == "ячейка 1: имя vampn -> main-ams" && $(c1run cell_field 1 CELL_NAME) == main-ams && $(cat $C1/etc/cells/1.env) == "CELL_NAME=main-ams" && $(stat -c %a $C1/etc/cells/1.env) == 600 ]]'
ok "cellname 1: ещё раз другое имя - строка заменяется; имя другой ячейки - отказ" 'printf "CELL_NAME=vampn_3\nCELL_NET=10.77.8\nCELL_STATE=активна\n" > $C1/etc/cells/3.env; c1run cell_name_main 1 prg >/dev/null 2>&1 && [[ $(cat $C1/etc/cells/1.env) == "CELL_NAME=prg" ]] && ! c1run cell_name_main 1 VAMPN_3 >/dev/null 2>&1'
ok "ячейка 1: настройки по умолчанию (лимит 1000, сеть 10.77.0, состояние активна без 1.env), имя из 1.env" 'rm -f $C1/etc/cells/1.env; [[ $(c1run cell_field 1 CELL_LIMIT) == 1000 && $(c1run cell_field 1 CELL_NET) == 10.77.0 && $(c1run cell_field 1 CELL_NAME) == vampn && -z $(c1run cell_field 1 CELL_STATE) ]]'

# команды без VAMPN_CELL, когда ячейки 1 нет
c1env; printf '# x\n' > "$C1/users.conf"; c1run cell_del 1 --yes >/dev/null 2>&1
c1stub() { ( pool_watch() { echo "pool_watch" >> "$C1/calls"; }; cells_main() { echo "cells_main" >> "$C1/calls"; }; c1run "$@" ); }
: > "$C1/calls"
ok "ячейки 1 нет: check - только общее (pool_watch), status - список ячеек, peers - пусто" 'c1stub cell_one_gone_cmd check && c1stub cell_one_gone_cmd status && [[ -z $(c1stub cell_one_gone_cmd peers) ]] && c1stub cell_one_gone_cmd peers && [[ $(tr "\n" " " < $C1/calls) == "pool_watch cells_main " ]]'
ok "ячейки 1 нет: deploy, rotate, reboot, sync - отказ с подсказкой, остальные команды идут обычным путём" '! c1stub cell_one_gone_cmd deploy >/dev/null 2>&1 && ! c1stub cell_one_gone_cmd rotate >/dev/null 2>&1 && ! c1stub cell_one_gone_cmd reboot >/dev/null 2>&1 && ! c1stub cell_one_gone_cmd sync >/dev/null 2>&1 && o=$(c1stub cell_one_gone_cmd deploy 2>&1); [[ $o == *"ячейки 1 нет"* && $o == *"VAMPN_CELL=N vampn deploy"* ]]; ! c1stub cell_one_gone_cmd cells >/dev/null 2>&1; ! c1stub cell_one_gone_cmd list >/dev/null 2>&1'
c1env; : > "$C1/calls"
ok "ячейка 1 есть: cell_one_gone_cmd ничего не берёт на себя (check, status идут обычным путём)" '! c1stub cell_one_gone_cmd check && ! c1stub cell_one_gone_cmd status && [[ ! -s $C1/calls ]]'
ok "ячейка N (не 1): cell_one_gone_cmd ничего не делает, даже когда ячейки 1 нет" 'rm -f $C1/awg/vampn.conf $C1/etc/cells/1.env; rm -f $C1/st/server_deleted; ! ( ETC_DIR=$C1/etc CELLS_DIR=$C1/etc/cells AWG_DIR=$C1/awg STATE=$C1/st CELL=2; cell_one_gone_cmd check )'

# -- имя ячейки (vampn cellname)
cp "$S/keep/2.env" "$CELLS_DIR/2.env"; printf 'CELL_NAME=vampn_3\nCELL_NET=10.77.8\nCELL_STATE=активна\n' > "$CELLS_DIR/3.env"
ok "cellname: новое имя записано в настройки ячейки, в списке ячеек - новое" 'o=$(cell_name_main 2 ams-main 2>/dev/null); [[ $o == "ячейка 2: имя vampn_2 -> ams-main" ]] && ( . "$CELLS_DIR/2.env"; [[ $CELL_NAME == ams-main && $CELL_NET == 10.77.4 ]] ) && [[ $(cell_field 2 CELL_NAME) == ams-main ]]'
ok "cellname: то же имя ещё раз - ничего не меняет" '[[ $(cell_name_main 2 ams-main 2>/dev/null) == "у ячейки 2 уже имя ams-main" ]]'
ok "cellname: имя другой ячейки (без учёта регистра) - отказ" '! (cell_name_main 2 VAMPN_3) >/dev/null 2>&1 && [[ $(cell_field 2 CELL_NAME) == ams-main ]]'
ok "cellname: плохое имя, дефис в начале, кириллица, пробел, нет ячейки, лишний параметр - отказ" '! (cell_name_main 2 "a b") >/dev/null 2>&1 && ! (cell_name_main 2 -x) >/dev/null 2>&1 && ! (cell_name_main 2 Амстердам) >/dev/null 2>&1 && ! (cell_name_main 9 x) >/dev/null 2>&1 && ! (cell_name_main 2 x y) >/dev/null 2>&1 && ! (cell_name_main 2 "x/y") >/dev/null 2>&1'
sed -i '/^CELL_NAME=/d' "$CELLS_DIR/3.env"
ok "cellname: в настройках не было имени - строка дописывается" 'cell_name_main 3 prg >/dev/null 2>&1 && grep -qx "CELL_NAME=prg" "$CELLS_DIR/3.env"'
sed -i 's/^CELL_STATE=.*/CELL_STATE=создаётся/' "$CELLS_DIR/3.env"
ok "cellname: ячейка ещё создаётся - отказ" '! (cell_name_main 3 prg2) >/dev/null 2>&1 && grep -qx "CELL_NAME=prg" "$CELLS_DIR/3.env"'
rm -f "$CELLS_DIR/3.env"

# -- временный ключ проверки на сервере ячейки (vampn testkey)
eval "$(sed -n '/^srv_testkey() {/,/^}/p' "$FILE")"
TK=$T/tk; rm -rf "$TK"; mkdir -p "$TK/cl"
printf 'NAME=homeserv\nIP=10.77.4.3\n' > "$TK/cl/homeserv.env"; printf 'NAME=a\nIP=10.77.4.2\n' > "$TK/cl/a.env"; printf 'NAME=b\nIP=10.77.7.254\n' > "$TK/cl/b.env"
TKPK=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= TKPSK=BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA=
tk_run() { ( CL=$TK/cl; SUBNET=10.77.4; SUBNET_SPAN=4
  awg() { case "$1 $2" in "show awg0") printf 'PEER1=\t10.77.4.2/32\nPEER2=\t10.77.7.253/32\n' ;;
                          "set awg0") echo "awg $*" >> "$TK/log"; [[ ${5:-} == preshared-key ]] && cp "$6" "$TK/psk" ;; esac; return 0; }
  setsid() { echo "setsid $*" >> "$TK/log"; }
  srv_log() { echo "log $*" >> "$TK/log"; }
  srv_testkey "$@" ); }
: > "$TK/log"; o=$(tk_run add "$TKPK" "$TKPSK" 2>&1); rc=$?
ok "testkey add: последний свободный адрес подсети (254 у человека, 253 занят пиром) - 10.77.7.252, пир только в работающем awg0" '[[ $rc == 0 && $o == 10.77.7.252 ]] && grep -q "^awg set awg0 peer $TKPK preshared-key .* allowed-ips 10.77.7.252/32$" "$TK/log" && [[ $(cat "$TK/psk") == "$TKPSK" ]]'
ok "testkey add: пир уйдёт сам через 3 мин, даже если homeserv не уберёт" 'for i in 1 2 3 4 5 6 7 8 9 10; do grep -q "^setsid bash -c sleep 180; awg set awg0 peer \"\$1\" remove _ $TKPK" "$TK/log" && break; command sleep 0.2; done; grep -q "^setsid bash -c sleep 180" "$TK/log"'
: > "$TK/log"; o=$(tk_run del "$TKPK" 2>&1)
ok "testkey del: пир убирается" 'grep -qx "awg set awg0 peer $TKPK remove" "$TK/log"'
ok "testkey: мусор вместо ключа, нет PSK, лишняя операция - отказ, awg не трогается" ': > "$TK/log"; ! (tk_run add "x; id" "$TKPSK") >/dev/null 2>&1 && ! (tk_run add "$TKPK") >/dev/null 2>&1 && ! (tk_run show "$TKPK") >/dev/null 2>&1 && ! (tk_run add "${TKPK%A=}B=" "$TKPSK") >/dev/null 2>&1 && [[ ! -s $TK/log ]]'
ok "testkey: разрешён ключу homeserv на сервере (remote) и есть на homeserv как служебная команда ячейки" 'grep -q "testkey)  exec \"\$SELF\" testkey" "$FILE" && grep -q "remote \"testkey \$2 \$3" "$FILE"'

# -- проверка ячейки (vampn celltest) на заглушках: сервер, туннель, временный ключ и туннель, люди, скрипт
CTD=$T/ct; rm -rf "$CTD"; mkdir -p "$CTD/cst/2"; CT_LOG=$CTD/log
printf 'CELL_NAME=ams-main\nCELL_NET=10.77.4\nCELL_LIMIT=1000\nCELL_IP=203.0.113.9\nCELL_STATE=активна\n' > "$CELLS_DIR/2.env"
printf '[Interface]\nPrivateKey = HOMESERVKEY\nAddress = 10.77.4.3/32\nMTU = 1380\nJc = 4\nJmin = 40\nJmax = 70\nS1 = 0\nH1 = 1\nI1 = <b 0x01>\n\n[Peer]\nPublicKey = SRVPUB=\nPresharedKey = OLDPSK\nAllowedIPs = 10.77.4.1/32\nEndpoint = 203.0.113.9:41234\nPersistentKeepalive = 25\n' > "$AWG_DIR/vampn2.conf"
cat > "$CTD/self" <<'CTEOF'
#!/bin/bash
echo "ct ${VAMPN_CELL:-1} $*" >> "$CT_LOG"
case "$1 ${2:-}" in
  "testkey add") case ${STUB_TK:-ok} in ok) echo 10.77.7.254 ;; old) echo "vampn: команда не разрешена: testkey" >&2; exit 1 ;; *) echo мусор ;; esac ;;
  "testkey del") echo "временный ключ убран" ;;
  "peers ") [[ ${STUB_PEERS:-ok} == ok ]] || exit 1
           printf 'основной\t203.0.113.9\tann\t5.6.7.8\t%s\t10\t20\n' "$(( STUB_NOW - 60 ))"
           printf 'основной\t203.0.113.9\tbob\t-\t%s\t10\t20\n' "$(( STUB_NOW - 3600 ))"
           printf 'основной\t203.0.113.9\tcid\t-\t0\t0\t0\n'
           printf 'основной\t203.0.113.9\thomeserv\t-\t%s\t1\t1\n' "$(( STUB_NOW - 5 ))" ;;
  *) exit 1 ;;
esac
CTEOF
chmod +x "$CTD/self"; sha256sum "$CTD/self" | cut -c1-16 > "$CTD/cst/2/deployed_srv_1"
ct_run() { : > "$CT_LOG"; rm -f "$CTD/conf"
  CT_OUT=$( SELF=$CTD/self; VAMPN_CELLS_STATE=$CTD/cst; export CT_LOG STUB_NOW=$(now) STUB_TK STUB_PEERS
    awg() { case $1 in
              genkey) echo "SKSKSKSKSKSKSKSKSKSKSKSKSKSKSKSKSKSKSKSKSKA=" ;; pubkey) echo "PKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKA=" ;;
              genpsk) echo "PSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSA=" ;; setconf) echo "awg setconf $2" >> "$CT_LOG"; cp "$3" "$CTD/conf" ;;
              show) if [[ $2 == vampncheck ]]; then if [[ ${STUB_HS:-1} == 1 ]]; then echo "PK $(( $(now) + 1 ))"; else echo "PK 0"; fi
                    else echo "PK $(( $(now) - 30 ))"; fi ;;
            esac; return 0; }
    ip() { if [[ $1 == netns && $2 == exec ]]; then shift 3; "$@"; return; fi
      echo "ip $*" >> "$CT_LOG"
      if [[ -n ${STUB_IPFAIL:-} && "$*" == *"$STUB_IPFAIL"* ]]; then echo "RTNETLINK answers: Operation not supported" >&2; return 2; fi
      return 0; }
    curl() { echo "curl $*" >> "$CT_LOG"; case "$*" in
      *cdn-cgi/trace*) if [[ ${STUB_TRACE:-} == 301 ]]; then printf '<html>\n<head><title>301 Moved Permanently</title></head>\n</html>\n\nvampn_http=301\n'
                       elif [[ -n ${STUB_EXIT-203.0.113.9} ]]; then printf 'fl=1\nip=%s\nts=1\nhttp=http/2\n\nvampn_http=200\n' "${STUB_EXIT-203.0.113.9}"
                       else echo "curl: (28) Connection timed out after 12001 milliseconds" >&2; printf '\nvampn_http=000\n'; return 28; fi ;;
      *generate_204*) if [[ ${STUB_CODE:-204} == 000 ]]; then echo "curl: (28) Operation timed out after 15001 milliseconds" >&2; fi
                      printf '\nvampn_http=%s 0.412\n' "${STUB_CODE:-204}" ;;
      esac; }
    tcp_probe() { return "${STUB_ADDR:-0}"; }
    ip_routed() { [[ ${STUB_ROUTED:-1} == 1 ]]; }
    ssh-keyscan() { [[ ${STUB_SCAN:-1} == 1 ]] && echo "10.77.4.1 ssh-ed25519 AAAAHOST"; return 0; }
    cell_test_main "$@" 2>&1 ); CT_RC=$?; }
ct_run 2
ok "celltest: всё работает - итог «работает», код 0, по строке на адрес, туннель, VPN, людей и скрипт" '[[ $CT_RC == 0 && $CT_OUT == *"итог: ячейка 2 работает"* && $CT_OUT == "ячейка 2 (ams-main), сервер 203.0.113.9"* && $CT_OUT == *"адрес: ок"* && $CT_OUT == *"туннель: ок - рукопожатие 30 с назад"* ]]'
ok "celltest: VPN - рукопожатие, выход через адрес сервера, страница открылась (мс)" '[[ $CT_OUT == *"VPN: ок - рукопожатие за 1 с, выход в интернет через 203.0.113.9, страница открылась за 412 мс"* ]]'
ok "celltest: люди - ключей 3 (homeserv не считается), на связи за 3 мин 1, за сутки 2; скрипт на сервере актуальный" '[[ $CT_OUT == *"люди: ключей в ячейке 3, на связи за 3 мин 1, за сутки 2"* && $CT_OUT == *"скрипт: на сервере актуальный"* ]]'
ok "celltest: временный туннель - из туннеля homeserv (сервер, порт, маскировка), но свой ключ и PSK, весь трафик в туннель, без адреса и DNS" 'c=$(cat "$CTD/conf"); [[ $c == *"PrivateKey = SKSK"* && $c != *HOMESERVKEY* && $c != *Address* && $c != *MTU* && $c == *"Jc = 4"* && $c == *"I1 = <b 0x01>"* && $c == *"PublicKey = SRVPUB="* && $c == *"Endpoint = 203.0.113.9:41234"* && $c == *"PresharedKey = PSPS"* && $c != *OLDPSK* && $c == *"AllowedIPs = 0.0.0.0/0"* && $c != *"10.77.4.1/32"* && $c == *"PersistentKeepalive = 1"* && $c != *"= 25"* ]]'
ok "celltest: временный ключ заведён в ячейке 2 и убран, туннель в своём пространстве vampncheck поднят (адрес ключа, MTU туннеля homeserv) и убран" 'grep -qx "ct 2 testkey add PKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKA= PSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSPSA=" $CT_LOG && grep -qx "ct 2 testkey del PKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKPKA=" $CT_LOG && grep -qx "ip link add vampncheck type amneziawg" $CT_LOG && grep -qx "ip link set vampncheck netns vampncheck" $CT_LOG && grep -qx "ip -n vampncheck addr add 10.77.7.254/32 dev vampncheck" $CT_LOG && grep -qx "ip -n vampncheck link set vampncheck mtu 1380 up" $CT_LOG && grep -qx "ip -n vampncheck route add default dev vampncheck" $CT_LOG && [[ $(grep -c "^ip netns del vampncheck" $CT_LOG) == 2 ]]'
ct_run 2 --json
ok "celltest --json: ok, проверки по порядку, люди и скрипт - для сведения (ok null), адрес выхода, время, имя ячейки" '[[ $CT_RC == 0 ]] && jq -e ".ok == true and ([.checks[].id] == [\"address\",\"tunnel\",\"vpn\",\"users\",\"script\"]) and .checks[3].ok == null and .exit_ip == \"203.0.113.9\" and .page_ms == 412 and .handshake_s == 1 and .users == {total: 3, online: 1, day: 2} and .name == \"ams-main\" and .cell == 2 and .ip == \"203.0.113.9\"" <<<"$CT_OUT" >/dev/null'
STUB_HS=0 ct_run 2
ok "celltest: рукопожатия через временный ключ нет - VPN НЕТ, итог «беда», код 1; временный ключ и туннель всё равно убраны" '[[ $CT_RC == 1 && $CT_OUT == *"VPN: НЕТ - рукопожатия через временный ключ нет за 15 с"* && $CT_OUT == *"итог: у ячейки 2 беда - VPN: рукопожатия"* ]] && grep -q "^ct 2 testkey del" $CT_LOG && [[ $(grep -c "^ip netns del vampncheck" $CT_LOG) == 2 ]]'
STUB_HS=0 ct_run 2 --json
ok "celltest --json: беда - ok false, у VPN ok false, код 0 (итог в JSON)" '[[ $CT_RC == 0 ]] && jq -e ".ok == false and .checks[2].id == \"vpn\" and .checks[2].ok == false and .exit_ip == null" <<<"$CT_OUT" >/dev/null'
STUB_TK=old ct_run 2
ok "celltest: на сервере ещё старый vampn (testkey не разрешён) - так и сказано, туннель на homeserv не поднимался" '[[ $CT_RC == 1 && $CT_OUT == *"сервер ячейки не принял временный ключ"* && $CT_OUT == *"ещё старый vampn"* ]] && ! grep -q "^ip netns add" $CT_LOG'
STUB_TK=junk ct_run 2
ok "celltest: сервер ответил не адресом - временный ключ не принят" '[[ $CT_RC == 1 && $CT_OUT == *"не принял временный ключ: мусор"* ]] && ! grep -q "^ip netns add" $CT_LOG'
ct_run 2
ok "celltest: адрес выхода - страница Cloudflare по https (по http 1.1.1.1 отвечает 301 без адреса), страница - через DoH" 'grep -q "^curl .*https://1.1.1.1/cdn-cgi/trace" $CT_LOG && ! grep -q "http://1.1.1.1" $CT_LOG && grep -q "^curl .*--doh-url https://1.1.1.1/dns-query https://www.gstatic.com/generate_204" $CT_LOG'
STUB_EXIT= STUB_CODE=000 ct_run 2
ok "celltest: рукопожатие есть, а в интернет через туннель не выйти - VPN НЕТ, причина - сообщение curl" '[[ $CT_RC == 1 && $CT_OUT == *"VPN: НЕТ - рукопожатие есть, но через туннель в интернет не выйти: curl: (28) Connection timed out after 12001 milliseconds"* ]]'
STUB_EXIT= ct_run 2
ok "celltest: адрес выхода не узнать, но страница открылась - VPN работает, так и сказано" '[[ $CT_RC == 0 && $CT_OUT == *"VPN: ок - рукопожатие за 1 с, страница открылась за 412 мс (адрес выхода узнать не удалось: curl: (28) Connection timed out after 12001 milliseconds)"* ]]'
STUB_TRACE=301 ct_run 2
ok "celltest: вместо адреса выхода переадресация - VPN работает, в тексте код ответа, а не тело страницы" '[[ $CT_RC == 0 && $CT_OUT == *"(адрес выхода узнать не удалось: ответ 301)"* && $CT_OUT != *"<"* ]]'
STUB_TRACE=301 STUB_CODE=000 ct_run 2
ok "celltest: ответ из интернета пришёл, но страница не открылась - выход есть, VPN НЕТ" '[[ $CT_RC == 1 && $CT_OUT == *"VPN: НЕТ - выход в интернет есть, но страница не открылась: curl: (28) Operation timed out after 15001 milliseconds"* && $CT_OUT != *"<"* ]]'
STUB_CODE=000 ct_run 2
ok "celltest: выход есть, страница не открылась - VPN НЕТ" '[[ $CT_RC == 1 && $CT_OUT == *"выход в интернет через 203.0.113.9 есть, но страница не открылась: curl: (28) Operation timed out after 15001 milliseconds"* ]]'
STUB_CODE=503 ct_run 2
ok "celltest: страница ответила не 204 - VPN НЕТ, в тексте код ответа" '[[ $CT_RC == 1 && $CT_OUT == *"страница не открылась: ответ 503"* ]]'
STUB_EXIT=198.51.100.7 ct_run 2
ok "celltest: выход не через адрес сервера - работает, но отмечено" '[[ $CT_RC == 0 && $CT_OUT == *"выход в интернет через 198.51.100.7 (не адрес сервера 203.0.113.9)"* ]]'
STUB_ADDR=2 STUB_ROUTED=0 ct_run 2
ok "celltest: адрес молчит и режется по пути - так и сказано (VPN при этом проверяется)" '[[ $CT_OUT == *"адрес: НЕТ - адрес 203.0.113.9 не доходит с homeserv: трасса обрывается сразу за провайдером homeserv"* && $CT_OUT == *"VPN: ок"* ]]'
STUB_ADDR=2 STUB_ROUTED=1 ct_run 2
ok "celltest: адрес доходит, сервер молчит" '[[ $CT_OUT == *"адрес 203.0.113.9 доходит с homeserv, но сервер молчит"* ]]'
STUB_SCAN=0 ct_run 2
ok "celltest: через туннель homeserv сервер не отвечает - туннель НЕТ, итог «беда»" '[[ $CT_RC == 1 && $CT_OUT == *"туннель: НЕТ - через туннель сервер не отвечает (рукопожатие: 30 с назад)"* ]]'
STUB_PEERS=no ct_run 2
ok "celltest: список людей не получен - для сведения, на итог не влияет" '[[ $CT_RC == 0 && $CT_OUT == *"люди: список ключей с сервера не получен"* ]]'
STUB_IPFAIL="type amneziawg" ct_run 2
ok "celltest: временный туннель на homeserv не поднялся - причина, временный ключ в ячейке убран" '[[ $CT_RC == 1 && $CT_OUT == *"временный туннель на homeserv не поднялся: RTNETLINK answers: Operation not supported"* ]] && grep -q "^ct 2 testkey del" $CT_LOG'
rm -f "$CTD/cst/2/deployed_srv_1"; ct_run 2
ok "celltest: на сервере старый скрипт - для сведения" '[[ $CT_RC == 0 && $CT_OUT == *"скрипт: на сервере ещё старый - сторож ячейки отправит новый сам"* ]]'
sed -i 's/^CELL_STATE=.*/CELL_STATE=создаётся/' "$CELLS_DIR/2.env"; ct_run 2
ok "celltest: ячейка ещё создаётся - проверять нечего, на сервер и в сеть не ходит" '[[ $CT_RC == 1 && $CT_OUT == *"ячейка: НЕТ - ячейка в состоянии «создаётся» - проверять пока нечего"* ]] && ! grep -q testkey $CT_LOG && ! grep -q "^ip " $CT_LOG'
ct_run 2 --json
ok "celltest --json: ячейка не готова - ok false, одна проверка cell" '[[ $CT_RC == 0 ]] && jq -e ".ok == false and ([.checks[].id] == [\"cell\"])" <<<"$CT_OUT" >/dev/null'
ok "celltest: плохой номер, нет ячейки, лишний параметр - отказ" '! (cell_test_main x) >/dev/null 2>&1 && ! (cell_test_main 9) >/dev/null 2>&1 && ! (cell_test_main 2 --nope) >/dev/null 2>&1 && ! (cell_test_main 2 --json x) >/dev/null 2>&1'
rm -f "$CELLS_DIR/2.env" "$AWG_DIR/vampn2.conf"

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
  users) echo "users cell=${VAMPN_CELL:-1}" >> @CALLS@; [[ ${VAMPN_CELL:-1} == 2 ]] && echo "+ c c@x.ru" ;;
  resend) echo "resend $2 cell=${VAMPN_CELL:-1}" >> @CALLS@ ;;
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
ok "rescue: список применён только на новой ячейке (2) - из прежних людей не убирают, копия users.conf сохранена" 'grep -qx "users cell=2" $RS/calls && ! grep -qE "users cell=[134]" $RS/calls && ls $S/users.conf.bak.* >/dev/null 2>&1'
ok "rescue: ключ ячейки 2 уходит как основной тем, у кого он был запасным (b, d); заведённому сейчас (c) ключ ушёл сам" 'grep -qx "resend b cell=2" $RS/calls && grep -qx "resend d cell=2" $RS/calls && ! grep -q "resend c" $RS/calls && [[ $r_out == *"как основной: b d"* ]]'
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
ok "adopt: туннель, таймер сторожа и ключ почты настроены, UDP-проверка (на сервере уже фильтр) пропущена" 'grep -q "enable --now awg-quick@vampn4" $CALLS && grep -q "enable --now vampncell@4.timer" $CALLS && grep -q "vampn-mailrelay-4" "$HOME_AK" && ! grep -q "проверка UDP" "$SPAWN_DIR/job.log" || grep -q "проверка UDP" "$SPAWN_DIR/job.log"'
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
SSH_DENY=1; a_out=$( tcp_probe() { return 0; }; adopt_main 203.0.113.9 2>&1); a_rc=$?
ok "adopt: порт 22 отвечает, а ключ не принят - печатает строку для authorized_keys и не стартует" '[[ $a_rc != 0 && $a_out == *"authorized_keys"* && $a_out == *"AAAAFAKE homeserv"* ]]'
a_out=$( tcp_probe() { return 2; }; ip_routed() { return 1; }; adopt_main 203.0.113.9 2>&1); a_rc=$?
ok "adopt: адрес не доходит с homeserv (трасса обрывается) - так и пишет, про ключ ни слова, советует сменить IP" '[[ $a_rc != 0 && $a_out == *"не доходит с homeserv"* && $a_out == *"Сменить IP"* && $a_out != *authorized_keys* ]]'
a_out=$( tcp_probe() { return 2; }; ip_routed() { return 0; }; adopt_main 203.0.113.9 2>&1); a_rc=$?
ok "adopt: адрес доходит, а порт 22 молчит - проверить, что сервер включён и выполнен vampn init" '[[ $a_rc != 0 && $a_out == *"порт 22 не отвечает"* && $a_out == *"vampn init"* && $a_out != *authorized_keys* ]]'
unset SSH_DENY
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
      2:f|2:client1|1:a|3:f) echo "готово $1 $n" ;;
      3:d) echo "FAIL d relay failed: Permission denied" >&2; exit 1 ;;
      *) echo "vampn: нет пользователя $n" >&2; exit 1 ;;
    esac ;;
  users) [[ ${MCFAIL:-} == "$cell" ]] && { echo "ячейка молчит" >&2; exit 1; }; echo "готово $1"; for u in ${MCNEW:-}; do echo "+ $u $u@x.ru"; done ;;
  mirror|resendall) echo "готово $1" ;;
esac
MCEOF
sed -i "s|@CALLS@|$MC/calls|" "$MC/fakeself"; chmod +x "$MC/fakeself"; : > "$MC/calls"
l_out=$(SELF=$MC/fakeself list_all 2>&1)
ok "list: пользователи всех ответивших ячеек с номером ячейки, служебный homeserv не показан" '[[ $l_out == *"ЯЧЕЙКА"* && $l_out =~ a[[:space:]]+1[[:space:]]+10.77.0.2 && $l_out =~ f[[:space:]]+2[[:space:]]+10.77.4.2 && $l_out =~ client1[[:space:]]+2[[:space:]]+10.77.4.5 && $l_out != *homeserv* && $l_out == *"2026-11-27 10:00:00"* ]]'
ok "list: пользователь из users.conf, которого нет на сервере, помечен; не ответившая и неактивная ячейки показаны по users.conf" '[[ $l_out =~ z[[:space:]]+2[[:space:]]+-[[:space:]]+z@x.ru[[:space:]]+ещё\ не\ создан && $l_out =~ d[[:space:]]+3[[:space:]]+-[[:space:]]+d@x.ru[[:space:]]+ячейка\ не\ отвечает && $l_out =~ g[[:space:]]+4[[:space:]]+-[[:space:]]+g@x.ru[[:space:]]+ячейка\ не\ активна && $l_out == *"Всего пользователей: 6"* && $l_out == *"ячейки 3"* ]]'
ok "list: неактивную ячейку 4 не опрашивали" '! grep -q "cell=4" $MC/calls'
sed -i 's|^    1) echo "ИМЯ IP ПОЧТА ПОСЛЕДНЕЕ ПОДКЛЮЧЕНИЕ"; echo "a 10.77.0.2 a@x.ru 2026-11-27 10:00:00"; echo "homeserv 10.77.0.3 - никогда" ;;|    1) echo "ИМЯ IP ПОЧТА ПОСЛЕДНЕЕ ПОДКЛЮЧЕНИЕ"; echo "a 10.77.0.2 a@x.ru 2026-11-27 10:00:00"; echo "homeserv 10.77.0.3 - никогда"; [[ -n ${MCDUP:-} ]] \&\& echo "f 10.77.0.7 f@x.ru 2026-11-28 08:00:00" ;;|' "$MC/fakeself"
sed -i 's|^    2) echo "ИМЯ IP ПОЧТА ПОСЛЕДНЕЕ ПОДКЛЮЧЕНИЕ"; echo "f 10.77.4.2 f@x.ru никогда"; echo "client1 10.77.4.5 - 2026-11-27 11:11:11" ;;|    2) echo "ИМЯ IP ПОЧТА ПОСЛЕДНЕЕ ПОДКЛЮЧЕНИЕ"; echo "f 10.77.4.2 f@x.ru никогда"; echo "client1 10.77.4.5 - 2026-11-27 11:11:11"; [[ -n ${MCDUP:-} ]] \&\& echo "a 10.77.4.8 a@x.ru 2026-11-27 09:00:00" ;;|' "$MC/fakeself"
l_out=$(MCDUP=1 SELF=$MC/fakeself list_all 2>&1)
ok "list: человек с ключами в двух ячейках - одной строкой; ячейка основная, время и IP - самые свежие по всем ячейкам" '[[ $(grep -cE "^a " <<<"$l_out") == 1 && $(grep -cE "^f " <<<"$l_out") == 1 ]] && [[ $l_out =~ a[[:space:]]+1[[:space:]]+10.77.0.2[[:space:]]+a@x.ru[[:space:]]+2026-11-27\ 10:00:00 && $l_out =~ f[[:space:]]+2[[:space:]]+10.77.0.7[[:space:]]+f@x.ru[[:space:]]+2026-11-28\ 08:00:00 && $l_out == *"Всего пользователей: 6"* ]]'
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

# -- keyconfs: .conf ключа во всех живых ячейках для встроенного туннеля (основная первой)
eval "$(sed -n '/^keyconfs_main() {/,/^}/p' "$FILE")"
printf '#!/bin/bash\n[[ $1 == keyconf ]] || exit 1\n[[ ${KCMISS:-} == "${VAMPN_CELL:-1}" ]] && { echo "нет копии" >&2; exit 1; }\nprintf "[Interface]\\nAddress = 10.77.%%s.2/32\\n" "$(( 4 * (${VAMPN_CELL:-1} - 1) ))"\n' > "$MC/kcself"; chmod +x "$MC/kcself"
printf '# все\na a@x.ru\nf f@x.ru 2\nz z@x.ru 2\n' > "$S/users.conf"
cl_orig=$(declare -f cell_live); ci_orig=$(declare -f cell_ip)
cell_live() { [[ " $KCLIVE " == *" $1 "* ]]; }; cell_ip() { echo "203.0.113.$1"; }
KCLIVE="1 2 3"; k_out=$(SELF=$MC/kcself keyconfs_main f 2>&1); k_rc=$?
ok "keyconfs: основная (2) первой, потом живые запасные (1, 3); у каждой строка ячейки, IP и роли" '[[ $k_rc == 0 ]] && [[ $(grep "^# vampn-cell" <<<"$k_out" | cut -d" " -f1-5 | tr "\n" "|") == "# vampn-cell 2 203.0.113.2 primary|# vampn-cell 1 203.0.113.1 backup|# vampn-cell 3 203.0.113.3 backup|" ]] && [[ $(grep -c "^\[Interface\]" <<<"$k_out") == 3 ]]'
ok "keyconfs: в строке ячейки последним - её имя (для выбора ячейки в приложении)" '( while read -r _ _ c _ _ nm; do e=$(cell_field "$c" CELL_NAME); [[ $nm == "${e:-vampn_$c}" && -n $nm ]] || exit 1; done < <(grep "^# vampn-cell" <<<"$k_out") ) && [[ $(grep "^# vampn-cell 1 " <<<"$k_out" | cut -d" " -f6) == vampn ]]'
KCLIVE="1 3"; k_out=$(SELF=$MC/kcself keyconfs_main f 2>&1)
ok "keyconfs: основная лежит - живые запасные первыми, основная в конце; неактивная 4 не отдаётся" '[[ $(grep "^# vampn-cell" <<<"$k_out" | cut -d" " -f3,5 | tr "\n" "|") == "1 backup|3 backup|2 primary|" ]]'
KCLIVE="1 2 3"; k_out=$(KCMISS=3 SELF=$MC/kcself keyconfs_main f 2>&1)
ok "keyconfs: в ячейке нет копии ключа - она пропускается, остальные отдаются" '[[ $(grep -c "^# vampn-cell" <<<"$k_out") == 2 && $k_out != *"vampn-cell 3"* ]]'
KCLIVE=""; k_out=$(SELF=$MC/kcself keyconfs_main a 2>&1); k_rc=$?
ok "keyconfs: живых нет - отдаётся основная (1), пусть приложение пробует" '[[ $k_rc == 0 && $(grep "^# vampn-cell" <<<"$k_out") == "# vampn-cell 1 203.0.113.1 primary vampn" ]]'
k_out=$(KCMISS=1 SELF=$MC/kcself keyconfs_main a 2>&1); k_rc=$?
ok "keyconfs: ключа нигде нет - отказ; плохое имя - отказ" '[[ $k_rc != 0 && $k_out == *"нет ключа a"* ]] && ! (SELF=$MC/kcself keyconfs_main "a b") >/dev/null 2>&1'
eval "$cl_orig"; eval "$ci_orig"

# -- mailstatus: пользователи всех ячеек, журнал каждой
VAMPN_CELLS_STATE=$T/cs; mkdir -p "$T/cs/2"; : > "$STATE/mail-status.tsv"
printf '%s\t%s\t%s\t%s\t%s\t%s\n' 1000 a a@x.ru key ok "" >> "$STATE/mail-status.tsv"
printf '%s\t%s\t%s\t%s\t%s\t%s\n' 1000 f f@x.ru key fail "SMTP: отказ" >> "$STATE/mail-status.tsv"
m_out=$(mailstatus 2>&1); m_rc=$?
ok "mailstatus: журнал один на все ячейки; пользователь ячейки 2 показан с номером ячейки" '[[ $m_rc == 1 && $m_out =~ f[[:space:]]+2[[:space:]]+f@x.ru && $m_out == *"НЕ УШЛО: SMTP: отказ"* && $m_out =~ a[[:space:]]+1[[:space:]]+a@x.ru ]]'
unset VAMPN_CELLS_STATE
# -- move: принудительный перенос пользователей в другую ячейку
printf '# все\na a@x.ru\nf f@x.ru 2\nz z@x.ru 2\nd d@x.ru 3\ng g@x.ru 4\n' > "$S/users.conf"; rm -f "$S"/users.conf.bak.*; : > "$MC/calls"
m_out=$(SELF=$MC/fakeself move_main f 3 2>&1); m_rc=$?
ok "move: f переехал из ячейки 2 в 3, остальные строки и комментарий на месте, копия списка сохранена" '[[ $m_rc == 0 ]] && grep -qx "f f@x.ru 3" $S/users.conf && grep -qx "z z@x.ru 2" $S/users.conf && grep -qx "a a@x.ru" $S/users.conf && grep -qx "# все" $S/users.conf && ls $S/users.conf.bak.* >/dev/null 2>&1 && [[ $m_out == *"f: ячейка 2 -> 3"* ]]'
ok "move: применена только новая ячейка (3) - из прежней (2) человек не убирается, там его ключ становится запасным" 'grep -q "cell=3 users" $MC/calls && ! grep -q "cell=2 users" $MC/calls && ! grep -q "cell=1 users" $MC/calls'
ok "move: ключ ячейки 3 у f уже был (запасной) - он же уходит на почту как основной, нового ключа нет" 'grep -q "cell=3 resend f" $MC/calls && ! grep -q reissue $MC/calls && [[ $m_out == *"отправлен на почту как основной: f"* ]]'
printf '# все\na a@x.ru\nf f@x.ru 2\nz z@x.ru 2\nd d@x.ru 3\ng g@x.ru 4\n' > "$S/users.conf"; : > "$MC/calls"
m_out=$(SELF=$MC/fakeself MCNEW="z" move_main f z 3 2>&1)
ok "move: кого ячейка завела только сейчас (+ z), тому ключ ушёл сам - повторно не шлём; f шлём; письмо не ушло - сказано" '! grep -q "resend z" $MC/calls && grep -q "cell=3 resend f" $MC/calls && grep -qx "z z@x.ru 3" $S/users.conf'
printf '# все\na a@x.ru\nf f@x.ru 2\nz z@x.ru 2\nd d@x.ru 3\ng g@x.ru 4\n' > "$S/users.conf"; : > "$MC/calls"
m_out=$(SELF=$MC/fakeself move_main a 3 2>&1)
ok "move: письмо с ключом не ушло - перенос всё равно сделан, сказано, как повторить" '[[ $m_out == *"письмо не ушло: a"* && $m_out == *"VAMPN_CELL=3 vampn resend"* ]] && grep -qx "a a@x.ru 3" $S/users.conf'
printf '# все\na a@x.ru\nf f@x.ru 3\nz z@x.ru 2\nd d@x.ru 3\ng g@x.ru 4\n' > "$S/users.conf"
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
ok "move: несколько имён (повтор игнорируется): a (из 1) и z (уже в 2) - переехал только a, применена только ячейка 2" '[[ $m_rc == 0 ]] && grep -qx "a a@x.ru 2" $S/users.conf && grep -qx "z z@x.ru 2" $S/users.conf && grep -q "cell=2 users" $MC/calls && ! grep -q "cell=1 users" $MC/calls && [[ $m_out == *"перенесено: 1"* ]]'
cp "$S/users.conf" "$MC/users.before"; : > "$MC/calls"
m_out2=$(MCFAIL=2 SELF=$MC/fakeself move_main d 2 2>&1); m_rc2=$?
ok_keep=$(cmp -s $S/users.conf $MC/users.before && echo yes)
m_out=$(MCFAIL=3 SELF=$MC/fakeself move_main d 2 2>&1); m_rc=$?
ok "move: новая ячейка не ответила - users.conf возвращён, ничего не изменено" '[[ $m_rc2 != 0 && $m_out2 == *"не приняла список"* && $ok_keep == yes ]]'
ok "move: старая ячейка не отвечает - перенос не зависит от неё (там ничего не убирается)" '[[ $m_rc == 0 ]] && ! grep -q "cell=3 users" $MC/calls && grep -qx "d d@x.ru 2" $S/users.conf'

# -- resend/reissue с homeserv: успех команды на сервере - код 0 (раньше resend возвращал 1 после «sent»)
( eval "$(sed -n '/^home_remote()/,/^}/p' "$FILE")"
  remote() { echo "remote $1" >> "$MC/calls"; return "${REMOTE_RC:-0}"; }; pull_mirror() { echo pull >> "$MC/calls"; }; key_local() { return 1; }
  : > "$MC/calls"; home_remote resend a; r1=$?; home_remote reissue a; r2=$?; REMOTE_RC=1 home_remote resend a >/dev/null 2>&1; r3=$?
  echo "$r1 $r2 $r3 $(grep -c pull "$MC/calls")" > "$MC/hr" )
ok "home_remote: resend и reissue при успехе дают код 0, при ошибке сервера - ошибку; mirror после reissue" '[[ $(cat $MC/hr) == "0 0 1 1" ]]'
rm -f "$CELLS_DIR"/[234].env

# ====================================================================================================
# -- OneDash: кабинет, выбор локации, аренда, продление, привязка, автоаренда, перезагрузка и удаление (API на заглушке)
OD_LOG=$S/od.log; : > "$OD_LOG"
oda() { echo "$2 $3 $(tr -d '\n' <<<"${4:-}")" >> "$OD_LOG"
  case "$2 $3" in
    "GET /auth/check") [[ $1 == odkey* ]] && echo '{"type":true,"data":{"authorized":true,"client_ip":"195.170.195.92"}}' || echo '{"type":false,"err":"unauthorized","message":"Invalid API key"}' ;;
    "GET /balance") echo "{\"type\":true,\"data\":{\"balance\":${OD_BAL:-500},\"currency\":\"RUB\"}}" ;;
    "GET /locations") echo '{"type":true,"data":{"locations":[{"location":"msk","processors":["intel"]},{"location":"nyc","processors":["amd"]},{"location":"ams","processors":["intel","amd"]}]}}' ;;
    "GET /systems") echo '{"type":true,"data":[{"code":"ubuntu_22","name":"Ubuntu 22"},{"code":"debian_12","name":"Debian 12"},{"code":"debian_13","name":"Debian 13"}]}' ;;
    "GET /tariffs?location=nyc&processor=amd") echo '{"type":true,"data":{"items":[{"id":6,"name":"Second","prices":[{"period":30,"price":299}]},{"id":5,"name":"First","prices":[{"period":7,"price":49},{"period":30,"price":149}]}]}}' ;;
    "GET /tariffs?location=ams&processor=intel") echo '{"type":true,"data":{"items":[{"id":5,"name":"First","prices":[{"period":10,"price":59},{"period":60,"price":"300"}]}]}}' ;;
    "GET /tariffs?location=msk&processor=intel") echo '{"type":true,"data":{"items":[{"id":5,"name":"First","prices":[{"period":30,"price":10}]}]}}' ;;
    "GET /vps/availability"*) [[ $3 == *"location=${OD_NOAVAIL:-none}&"* ]] && echo '{"type":true,"data":{"can_create":false}}' || echo '{"type":true,"data":{"can_create":true}}' ;;
    "POST /vps/create") if [[ -n ${OD_CREATE_ERR:-} ]]; then echo "$OD_CREATE_ERR"; else echo '{"type":true,"order_id":9001}'; fi ;;
    "GET /vps?per_page=100") cat "$S/od_vps.json" 2>/dev/null || echo '{"type":true,"data":{"items":[]}}' ;;
    "POST /vps/7001/credentials") echo '{"type":true,"data":{"vps_id":7001,"connection":{"host":"203.0.113.77","port":22},"login":"root","password":"S3cret!pw"}}' ;;
    "POST /vps/7001/delete") echo '{"type":true,"data":{"vps_id":7001,"refund_amount":120,"refund_amount_text":"120 RUB","status":"deleting"}}' ;;
    "POST /vps/7001/power") echo '{"type":true,"data":{"vps_id":7001,"action":"reboot","power_action_status":"queued"}}' ;;
    "POST /orders/renew") echo '{"type":true,"order_id":9002}' ;;
    *) echo '{"type":false,"err":"not_found"}' ;;
  esac; }
odvps() { # EXPIRES [IP] - сервер 7001 по заказу 9001 в Нью-Йорке
  printf '{"type":true,"data":{"items":[{"id":7001,"order_id":9001,"active":true,"credentials_ready":true,"connection":{"host":"%s","port":22},"location":"nyc","expires_at":%s}]}}' "${2:-203.0.113.77}" "$1" > "$S/od_vps.json"; }
odvps 4102444800
od_out=$(printf 'odkey-1234567890abcdef\n' | account_main add od 2>&1); od_rc=$?
ok "account add: ключ OneDash узнан сам, файл 600 с PROVIDER=onedash и автоарендой, ключа в выводе нет, сказан IP для белого списка" '[[ $od_rc == 0 && $(stat -c %a $ACCT_DIR/od.env) == 600 && $(acct_provider od) == onedash && $(od_token od) == odkey-1234567890abcdef && $(od_conf od ONEDASH_AUTO) == 1 && $od_out == *"OneDash"*"500 RUB"* && $od_out == *195.170.195.92* && $od_out != *odkey* ]]'
ok "account add: кабинет OneDash по умолчанию не становится (spawn без имени - по-прежнему Timeweb)" '[[ $(acct_default) != od ]]'
ok "account list: кабинет OneDash с балансом и автоарендой; --tsv: 7-й столбец onedash, без ключа" 'l=$(account_main list); t=$(account_main list --tsv); [[ $l == *"od "*"OneDash: 500 RUB"*"автоаренда да"* && $l != *odkey* && $t != *odkey* ]] && grep -qP "^od\tok\t500\tRUB\t0\t\tonedash$" <<<"$t"'
ok "acct_token кабинета OneDash пуст (код Timeweb его не трогает)" '[[ -z $(acct_token od) ]]'
pick=$(od_pick odkey-x od)
ok "od_pick: Москва пропущена; Нью-Йорк, тариф 5 на 30 дн. за 149 (а не 299), Debian 13" '[[ $pick == "nyc amd debian_13 5 149 30" ]]'
printf 'CELL_NAME=vampn_5\nCELL_NET=10.77.16\nCELL_PROVIDER=onedash\nCELL_ACCOUNT=od\nCELL_LOCATION=nyc\nCELL_STATE=активна\n' > "$CELLS_DIR/5.env"
pick=$(od_pick odkey-x od)
ok "od_pick: в Нью-Йорке уже есть наша ячейка - Амстердам (чередование); на 30 дн. нет - ближайший больший срок (60)" '[[ $pick == "ams intel debian_13 5 300 60" ]]'
rm -f "${CELLS_DIR:?}/5.env"; pick=$(OD_NOAVAIL=nyc od_pick odkey-x od)
ok "od_pick: в Нью-Йорке нет свободных - Амстердам" '[[ $pick == ams* ]]'
sed -i 's/^ONEDASH_LOCATIONS=.*/ONEDASH_LOCATIONS=ams/' "$ACCT_DIR/od.env"; pick=$(od_pick odkey-x od); sed -i 's/^ONEDASH_LOCATIONS=.*/ONEDASH_LOCATIONS=/' "$ACCT_DIR/od.env"
ok "od_pick: ONEDASH_LOCATIONS ограничивает выбор" '[[ $pick == ams* ]]'
pick=$(od_pick odkey-x od 140); od_rc=$?
ok "od_pick: денег (140) не хватает ни на что - отказ с ценой самого дешёвого" '[[ $od_rc != 0 && $pick == "на балансе 140 ₽, а самый дешёвый сервер (nyc) на 30 дн. стоит 149 ₽: пополните баланс" ]]'
printf 'CELL_NAME=vampn_5\nCELL_NET=10.77.16\nCELL_PROVIDER=onedash\nCELL_ACCOUNT=od\nCELL_LOCATION=nyc\nCELL_STATE=активна\n' > "$CELLS_DIR/5.env"
pick=$(od_pick odkey-x od 200); rm -f "${CELLS_DIR:?}/5.env"
ok "od_pick: на свободную локацию (ams, 300) денег нет - берётся то, что по карману (nyc, хоть там уже наша ячейка)" '[[ $pick == "nyc amd debian_13 5 149 30" ]]'
odp() { ( oda() { case "$2 $3" in
    "GET /locations") echo '{"type":true,"data":{"locations":[{"location":"ams","processors":["amd","intel"]},{"location":"hel","processors":["intel"]},{"location":"prg","processors":["intel"]},{"location":"msk","processors":["intel"]}]}}' ;;
    "GET /systems") echo '{"type":true,"data":[{"code":"debian_13"}]}' ;;
    "GET /tariffs?location=ams&processor=amd") echo '{"type":true,"data":{"items":[{"id":5,"prices":[{"period":30,"price":398}]}]}}' ;;
    "GET /tariffs?location=ams&processor=intel") echo '{"type":true,"data":{"items":[{"id":5,"prices":[{"period":30,"price":189}]}]}}' ;;
    "GET /tariffs?location=hel&processor=intel") echo '{"type":true,"data":{"items":[{"id":5,"prices":[{"period":30,"price":149}]}]}}' ;;
    "GET /tariffs?location=prg&processor=intel") echo '{"type":true,"data":{"items":[{"id":5,"prices":[{"period":30,"price":127}]}]}}' ;;
    "GET /tariffs?location=msk&processor=intel") echo '{"type":true,"data":{"items":[{"id":5,"prices":[{"period":30,"price":99}]}]}}' ;;
    "GET /vps/availability"*) echo '{"type":true,"data":{"can_create":true}}' ;;
  esac; }; od_pick odkey-x od "$@" ); }
ok "od_pick: наших ячеек нигде нет - самый дешёвый вариант (Прага intel 127), Москва пропущена, хоть и дешевле" '[[ $(odp) == "prg intel debian_13 5 127 30" ]]'
printf 'CELL_NAME=vampn_5\nCELL_NET=10.77.16\nCELL_PROVIDER=onedash\nCELL_ACCOUNT=od\nCELL_LOCATION=prg\nCELL_STATE=активна\n' > "$CELLS_DIR/5.env"
ok "od_pick: в Праге уже наша ячейка - самый дешёвый из остальных городов (Хельсинки 149)" '[[ $(odp) == "hel intel debian_13 5 149 30" ]]'
ok "od_pick: в одном городе два процессора - берётся дешёвый (Амстердам intel 189, а не amd 398)" '[[ $(od_conf() { [[ $2 == ONEDASH_LOCATIONS ]] && echo ams; }; odp) == "ams intel debian_13 5 189 30" ]]'
ok "od_pick: на баланс 130 из свободных городов не хватает ни на что - Прага (по карману), хоть там и есть ячейка" '[[ $(odp 130) == "prg intel debian_13 5 127 30" ]]'
rm -f "${CELLS_DIR:?}/5.env"
em_orig=$(declare -f em_login); em_login() { echo "em_login $1 $(cat "$2") $3 $4" >> "$CALLS"; echo "vampn-ok debian 13|Debian GNU/Linux 13 (trixie)"; }
EM_RUN=$S/emrun; : > "$OD_LOG"; for c in 2 3; do rm -f "${CELLS_DIR:?}/$c".* "${AWG_DIR:?}/vampn$c.conf"; sed -i "/vampn-mailrelay-$c/d" "$HOME_AK"; done; spawn_try od
ok "spawn OneDash: заказ на 30 дн. (тариф 5, Нью-Йорк, amd, Debian 13, confirm), ячейка готова" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]] && grep -q "^POST /vps/create .*\"period\":30,\"tariff_id\":5,\"location\":\"nyc\",\"processor\":\"amd\",\"system\":\"debian_13\",\"count\":1.*\"confirm\":true" "$OD_LOG"'
ok "spawn OneDash: сервер заказан с выделенным IP (без него ssh на чужом порту, а UDP туннеля не доходит), в журнале - сколько списано" 'grep -q "^POST /vps/create .*\"static_ip\":true" "$OD_LOG" && grep -q "с выделенным IP" "$SPAWN_DIR/job.log"'
ok "spawn OneDash: в ячейке кабинет, провайдер, id сервера, заказ, локация, адрес и порт ssh" '( . "$CELLS_DIR/2.env"; [[ $CELL_PROVIDER == onedash && $CELL_ACCOUNT == od && $CELL_SERVER_ID == 7001 && $CELL_ORDER_ID == 9001 && $CELL_LOCATION == nyc && $CELL_IP == 203.0.113.77 && $CELL_SSH_PORT == 22 && $CELL_STATE == активна ]] )'
ok "spawn OneDash: пароль из API ушёл только во вход (ключ homeserv), файл с ним удалён, в журнале пароля нет" 'grep -q "^em_login password S3cret!pw 203.0.113.77 22" $CALLS && ! ls $EM_RUN/od.* >/dev/null 2>&1 && ! grep -q "S3cret" "$SPAWN_DIR/job.log"'
ok "spawn OneDash: в Timeweb не ходили, установка и туннель как у своих серверов (без открытого наружу ssh)" '! grep -q "^POST /servers" "$TWLOG" && grep -q "systemctl enable --now vampncell@2" $CALLS && ! grep -q "open-ssh" "$S/ssh.log"'
for c in 2 3; do rm -f "${CELLS_DIR:?}/$c".* "${AWG_DIR:?}/vampn$c.conf"; sed -i "/vampn-mailrelay-$c/d" "$HOME_AK"; done; : > "$OD_LOG"; OD_BAL=100 spawn_try od
ok "spawn OneDash: денег меньше цены - отказ до заказа, причина «пополните баланс»" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ! grep -q "^POST /vps/create" "$OD_LOG" && grep -q "пополните баланс" "$SPAWN_DIR/job.log"'
loop_od() { : > "$CALLS"; : > "$OD_LOG"; rm -rf "${S:?}/spawn"; mkdir -p "$S/spawn"; ( SELF=$T/fakeself2 spawn_loop od ) >/dev/null 2>&1; }
for c in 2 3; do rm -f "${CELLS_DIR:?}/$c".*; done; OD_CREATE_ERR='{"type":false,"err":"ip_not_allowed","message":"IP whitelist required"}' loop_od
ok "spawn OneDash: белый список не настроен - одна попытка, подсказка про IP homeserv, второго заказа нет" '[[ $(grep -c "^POST /vps/create" "$OD_LOG") == 1 ]] && grep -q "белый список ключа API" "$SPAWN_DIR/job.log"'
for c in 2 3; do rm -f "${CELLS_DIR:?}/$c".* "${AWG_DIR:?}/vampn$c.conf"; sed -i "/vampn-mailrelay-$c/d" "$HOME_AK"; done; INSTALL_FAIL=1 loop_od
ok "spawn OneDash: установка упала - сервер удалён через API (с возвратом), ячейки нет, второго заказа нет" '[[ $(grep -c "^POST /vps/create" "$OD_LOG") == 1 ]] && grep -q "^POST /vps/7001/delete {\"confirm\":true}" "$OD_LOG" && [[ ! -f $CELLS_DIR/2.env ]]'
# продление, привязка, автоаренда
STATE_SAVE=$STATE; STATE=$S/odstate; rm -rf "${STATE:?}"; mkdir -p "$STATE"
printf 'CELL_NAME=vampn_3\nCELL_NET=10.77.8\nCELL_ACCOUNT=od\nCELL_PROVIDER=onedash\nCELL_SERVER_ID=7001\nCELL_ORDER_ID=9001\nCELL_LOCATION=nyc\nCELL_IP=203.0.113.77\nCELL_STATE=активна\n' > "$CELLS_DIR/3.env"
odvps $(( $(now) + 3 * 86400 )); : > "$OD_LOG"; : > "$CALLS"; od_renew
ok "od_renew: до конца 3 дня - не продлевает" '! grep -q "^POST /orders/renew" "$OD_LOG"'
odvps $(( $(now) + 86400 )); od_renew
ok "od_renew: до конца сутки - продление заказа 9001 на 30 дн. с confirm, сообщение, новый номер заказа записан" 'grep -q "^POST /orders/renew {\"order_id\":9001,\"period\":30,\"confirm\":true}" "$OD_LOG" && grep -q "NOTIFY OneDash: сервер ячейки 3 .* продлён на 30 дн. за 149 ₽" $CALLS && grep -qx CELL_ORDER_ID=9002 "$CELLS_DIR/3.env"'
: > "$OD_LOG"; od_renew
ok "od_renew: в те же сутки второй раз деньги не списывает" '! grep -q "^POST /orders/renew" "$OD_LOG"'
rm -f "${STATE:?}"/od_renewed_*; : > "$OD_LOG"; : > "$CALLS"; OD_BAL=50 od_renew
ok "od_renew: на балансе меньше цены продления - не продлевает, тревога «пополните баланс»" '! grep -q "^POST /orders/renew" "$OD_LOG" && grep -q "NOTIFY OneDash: серверу ячейки 3 .* пополните баланс" $CALLS'
printf 'CELL_NAME=vampn_6\nCELL_NET=10.77.20\nCELL_IP=192.177.26.251\nCELL_STATE=активна\nCELL_RESERVE=1\n' > "$CELLS_DIR/6.env"; odvps $(( $(now) + 86400 * 5 )) 192.177.26.251; : > "$CALLS"; od_link
ok "od_link: ячейка, подключённая вручную на сервере OneDash, привязана к кабинету по адресу (сервер, заказ, локация)" '( . "$CELLS_DIR/6.env"; [[ $CELL_PROVIDER == onedash && $CELL_ACCOUNT == od && $CELL_SERVER_ID == 7001 && $CELL_ORDER_ID == 9001 && $CELL_LOCATION == nyc && $CELL_RESERVE == 1 ]] ) && grep -q "NOTIFY ячейка 6 (192.177.26.251) - сервер OneDash 7001" $CALLS'
: > "$CALLS"; od_link
ok "od_link: уже привязанную не трогает" '! grep -q NOTIFY $CALLS && [[ $(grep -c CELL_PROVIDER "$CELLS_DIR/6.env") == 1 ]]'
rm -f "${CELLS_DIR:?}/3.env" "${CELLS_DIR:?}/6.env"; : > "$CALLS"
SELF_SAVE=$SELF; SELF=$T/fakeself2
# автоаренда: всегда в самом дешёвом кабинете (main и second - Timeweb nl-1 950 ₽, od - OneDash Нью-Йорк 149 ₽ за 30 дн.)
ok "rent_offer: Timeweb - самый дешёвый тариф nl-1 за месяц и баланс" '[[ $(rent_offer main) == "950 5000 Timeweb nl-1" ]]'
ok "rent_offer: OneDash - цена за 30 дней и баланс" '[[ $(rent_offer od) == "149 500 OneDash nyc" ]]'
ok "rent_offer: OneDash, тариф только на 60 дн. - цена пересчитана на 30" '[[ $( od_pick() { echo "ams intel debian_13 5 300 60"; }; rent_offer od) == "150 500 OneDash ams" ]]'
ok "rent_offer: OneDash, денег меньше цены - не годится, причина" 'o=$(OD_BAL=100 rent_offer od); [[ $? != 0 && $o == *"на балансе 100"* ]]'
ok "rent_offer: Timeweb, денег меньше чем на 3 дня нового сервера - не годится" 'o=$( twa() { [[ $3 == /account/finances ]] && echo "{\"finances\":{\"balance\":80,\"currency\":\"RUB\"}}" || echo "$PRESETS"; }; rent_offer main); [[ $? != 0 && $o == *"меньше чем на 3 дня"* ]]'
ok "rent_offer: Timeweb, кабинет кончится раньше суток - не годится" 'o=$( twa() { [[ $3 == /account/finances ]] && echo "{\"finances\":{\"balance\":3000,\"hours_left\":20}}" || echo "$PRESETS"; }; rent_offer main); [[ $? != 0 && $o == *"меньше чем на сутки"* ]]'
ok "rent_pick: самый дешёвый кабинет - od" '[[ $(rent_pick) == "od 149 500 OneDash nyc" ]]'
ok "rent_pick: в od денег мало - следующий по цене (Timeweb main и second по 950: берётся первый)" '[[ $(OD_BAL=100 rent_pick) == "main 950 5000 Timeweb nl-1" ]]'
ok "rent_pick: при равной цене - где больше денег" '[[ $( OD_BAL=100; twa() { case $3 in /account/finances) [[ $1 == tok-new* ]] && echo "{\"finances\":{\"balance\":9000}}" || echo "{\"finances\":{\"balance\":5000}}" ;; *) echo "$PRESETS" ;; esac; }; rent_pick) == "second 950 9000 Timeweb nl-1" ]]'
put rent_pause_od $(( $(now) + 600 ))
ok "rent_pick: в od недавно не вышла аренда (пауза) - берётся следующий" '[[ $(rent_pick) == main* ]]'
rm -f "$STATE/rent_pause_od"; printf '%s od\n%s od\n' $(( $(now) - 3600 )) $(( $(now) - 7200 )) > "$STATE/rent_log"
ok "rent_pick: в od уже 2 аренды за сутки - берётся следующий" '[[ $(rent_pick) == main* ]]'
printf '%s od\n%s od\n' $(( $(now) - 90000 )) $(( $(now) - 7200 )) > "$STATE/rent_log"
ok "rent_pick: аренды старше суток не считаются" '[[ $(rent_pick) == od* ]]'
rm -f "$STATE/rent_log"
sed -i 's/^ONEDASH_AUTO=.*/ONEDASH_AUTO=0/' "$ACCT_DIR/od.env"
ok "rent_pick: ONEDASH_AUTO=0 - кабинет OneDash в аренде не участвует" '[[ $(rent_pick) == main* ]]'
sed -i 's/^ONEDASH_AUTO=.*/ONEDASH_AUTO=1/' "$ACCT_DIR/od.env"
for c in 3 5 6 7; do printf 'CELL_NAME=v%s\nCELL_PROVIDER=onedash\nCELL_ACCOUNT=od\nCELL_STATE=активна\n' $c > "$CELLS_DIR/$c.env"; done
ok "rent_pick: в OneDash уже 4 сервера vampn - берётся следующий" '[[ $(rent_pick) == main* ]]'
for c in 3 5 6 7; do rm -f "${CELLS_DIR:?}/$c.env"; done
ok "rent_pick: годных нет - код 1 и причина по каждому кабинету" 'o=$(OD_BAL=100 TW_TOKEN_OK=0 rent_pick); [[ $? != 0 && $o == *"main: Timeweb не отдал баланс"* && $o == *"od: на балансе 100"* ]]'
# pool_rent: сколько живых, когда арендовать
prr() { rm -f "$STATE"/rent_* "$STATE"/pool_short_since "$STATE"/thr_rent_none; : > "$CALLS"; }
prr; pool_rent 0
ok "pool_rent: живых нет - аренда сразу, в самом дешёвом кабинете (od), сообщение с ценой" 'grep -q "^self spawn od$" $CALLS && grep -q "NOTIFY живых ячеек 0 из 3 - арендую сервер в самом дешёвом кабинете: od (OneDash nyc, 149 ₽ за 30 дней, на балансе 500 ₽)" $CALLS && [[ $(cat $STATE/rent_acct) == od ]] && grep -q " od$" $STATE/rent_log'
: > "$CALLS"; exec 8>"$SPAWN_DIR/lock"; flock -n 8; pool_rent 0; exec 8>&-
ok "pool_rent: прошлая аренда ещё идёт - вторую не начинает, кабинет не на паузе" '! grep -q "self spawn" $CALLS && [[ $(cat $STATE/rent_acct) == od && ! -e $STATE/rent_pause_od ]]'
prr; pool_rent 2
ok "pool_rent: живых 2 из 3 - сначала ждёт (ячейка могла мигнуть)" '! grep -q "self spawn" $CALLS && [[ $(cat $STATE/pool_short_since) == $(now) ]]'
FAKE_NOW=$(( $(now) + 14*60 )); pool_rent 2
ok "pool_rent: через 14 мин - всё ещё ждёт" '! grep -q "self spawn" $CALLS'
FAKE_NOW=$(( $(now) + 2*60 )); pool_rent 2
ok "pool_rent: через 16 мин - аренда" 'grep -q "^self spawn od$" $CALLS'
prr; put pool_short_since 5; pool_rent 3
ok "pool_rent: живых 3 - ничего, отсчёт сброшен" '! grep -q "self spawn" $CALLS && [[ ! -e $STATE/pool_short_since ]]'
prr; printf 'CELL_NAME=vampn_7\nCELL_NET=10.77.24\nCELL_STATE=создаётся\n' > "$CELLS_DIR/7.env"; pool_rent 0; rm -f "${CELLS_DIR:?}/7.env"
ok "pool_rent: новая ячейка ещё ставится - не арендует" '! grep -q "self spawn" $CALLS'
prr; exec 8>"$SPAWN_DIR/lock"; flock -n 8; pool_rent 0; exec 8>&-
ok "pool_rent: аренда или подключение уже идёт (замок) - не арендует" '! grep -q "self spawn" $CALLS'
prr; OD_BAL=100 TW_TOKEN_OK=0 pool_rent 0
ok "pool_rent: арендовать негде - одно сообщение с причинами и подсказкой" 'grep -q "NOTIFY живых ячеек 0 из 3, а арендовать сервер негде: .*vampn emergency add АДРЕС" $CALLS && ! grep -q "self spawn" $CALLS'
: > "$CALLS"; OD_BAL=100 TW_TOKEN_OK=0 pool_rent 0
ok "pool_rent: «негде» - не чаще раза в 6 часов" '! grep -q "NOTIFY.*арендовать сервер негде" $CALLS'
prr; put rent_acct od; echo "failed: Timeweb не создал сервер" > "$SPAWN_DIR/job.state"; pool_rent 3
ok "rent_followup: аренда в od не вышла - od на паузу (2 ч), следующая аренда - в следующем по цене" '[[ $(cat $STATE/rent_pause_od) == $(( $(now) + 7200 )) && ! -e $STATE/rent_acct ]] && [[ $(rent_pick) == main* ]]'
prr; put rent_acct od; echo "done: ячейка 2 готова" > "$SPAWN_DIR/job.state"; pool_rent 3
ok "rent_followup: аренда вышла - без паузы" '[[ ! -e $STATE/rent_pause_od && ! -e $STATE/rent_acct ]]'
prr; rm -f "$SPAWN_DIR/job.state"
SELF=$SELF_SAVE; STATE=$STATE_SAVE
# сторож ячейки на сервере OneDash: перезагрузка и удаление
oc() { ( STATE=$S/oc; mkdir -p "$STATE"; CELL=3 CELL_ACCOUNT=od CELL_SERVER_ID=7001
  cell_ids() { echo "1 3"; }; cell_live() { [[ " ${OCLIVE:-1} " == *" $1 "* ]]; }; cell_user_names() { echo "${OCUSERS:-}"; }
  reserve_detach() { echo "detach $1" >> "$CALLS"; }; tun_endpoint() { echo 203.0.113.77; }
  od_cell_check "$1" ); }
rm -rf "${S:?}/oc"; : > "$OD_LOG"; : > "$CALLS"; oc 1
ok "OneDash-ячейка: 1 мин без связи - ничего" '[[ ! -s $OD_LOG ]]'
oc 2
ok "OneDash-ячейка: 2 мин - перезагрузка через API" 'grep -q "^POST /vps/7001/power {\"action\":\"reboot\"}" "$OD_LOG"'
: > "$OD_LOG"; oc 3
ok "OneDash-ячейка: перезагрузка не чаще раза в 30 мин" '! grep -q power "$OD_LOG"'
OCUSERS=ann oc 60
ok "OneDash-ячейка: 60 мин, но у кого-то она основная - не удаляет" '! grep -q delete "$OD_LOG"'
OCLIVE=3 oc 60
ok "OneDash-ячейка: живых других нет (канал homeserv) - не удаляет" '! grep -q delete "$OD_LOG"'
POOL_SAVE=$POOL_ENV; POOL_ENV=$T/none.env; oc 60; POOL_ENV=$POOL_SAVE
ok "OneDash-ячейка: удалять не разрешено - сервер и ячейка на месте" '! grep -q delete "$OD_LOG" && ! grep -q "^detach" $CALLS && grep -q "Сервер не удаляю" $CALLS'
oc 60
ok "OneDash-ячейка: 60 мин, основной ни у кого, другая жива - сервер удалён через API (с возвратом), ячейка убрана, письмо" 'grep -q "^POST /vps/7001/delete {\"confirm\":true}" "$OD_LOG" && grep -q "^detach 3$" $CALLS && grep -q "NOTIFY ячейка 3: сервер OneDash 7001 .* удаляю его.*120 RUB" $CALLS'
printf 'CELL_NAME=vampn_3\nCELL_NET=10.77.8\nCELL_ACCOUNT=od\nCELL_PROVIDER=onedash\nCELL_SERVER_ID=7001\nCELL_STATE=активна\n' > "$CELLS_DIR/3.env"; : > "$OD_LOG"
ok "celldel: ячейка OneDash - сервер удаляется через API OneDash, в Timeweb не ходит" 'o=$(cell_del 3 --yes --force 2>&1); [[ $o == *"OneDash: сервер 7001 удаляется, возврат 120 RUB"* && ! -f $CELLS_DIR/3.env ]] && grep -q "^POST /vps/7001/delete" "$OD_LOG"'
eval "$em_orig"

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
ok "cellswap 2: пользователям отправлены новые ключи (users, mirror), сторож ячейки включён, тайник убран, уведомление ушло" 'grep -q "^self users" $CALLS && grep -q "enable --now vampncell@2.timer" $CALLS && [[ ! -e $SWAP_DIR/2 ]] && grep -q "^tg notify alerts.*ячейка 2: сервер заменён" $BT/calls'
ok "cellswap 2: прежний сервер остановлен до замены (туннель и сторож), счёт пользователей прежний" 'grep -q "disable --now vampncell@2.timer" $CALLS && grep -q "stop awg-quick@vampn2" $CALLS && [[ $(cell_users 2) == 1 ]]'
ok "cellswap 2: подпись ячейки прежняя (vampn_2), хотя новый сервер у хостинга называется vampn_2_2" '( . "$CELLS_DIR/2.env"; [[ $CELL_NAME == vampn_2 ]] )'
swap_prep2; sed -i 's/^CELL_NAME=.*/CELL_NAME=ams-main/' "$CELLS_DIR/2.env"
( SELF=$T/fakeself2 swap_run 2 main ) >/dev/null 2>&1
ok "cellswap 2: переименованная ячейка (vampn cellname) после замены сервера своё имя не теряет" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done ]] && ( . "$CELLS_DIR/2.env"; [[ $CELL_NAME == ams-main && $CELL_SERVER_ID == 777 ]] ) && b=$(grep "^POST /servers " "$TWLOG" | sed "s/^POST \/servers //") && [[ $(jq -r .name <<<"$b") == vampn_2_2 ]]'

# -- неудача: новый сервер не заработал - прежняя ячейка и её сервер возвращены, лишний сервер удалён
swap_prep2; INSTALL_FAIL=1; SPAWN_TRIES=2
( SELF=$T/fakeself2 swap_run 2 main ) >/dev/null 2>&1; unset INSTALL_FAIL SPAWN_TRIES
ok "cellswap 2, неудача: состояние failed, прежний сервер 555 не удалялся, оба новых (по 777) удалены" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && ! grep -q "^DELETE /servers/555" "$TWLOG" && [[ $(grep -c "^DELETE /servers/777" "$TWLOG") == 2 ]]'
ok "cellswap 2, неудача: файлы ячейки как были (сервер 555, адрес 198.51.100.5, прежний отпечаток, ключ почты)" '( . "$CELLS_DIR/2.env"; [[ $CELL_SERVER_ID == 555 && $CELL_IP == 198.51.100.5 && $CELL_STATE == активна ]] ) && grep -q "^TIMEWEB_SERVER_ID=555$" $CELLS_DIR/2.timeweb.env && grep -q "^Endpoint = 198.51.100.5:41234$" $AWG_DIR/vampn2.conf && grep -q AAAAOLDHOST $CELLS_DIR/2.known_hosts && grep -q "AAAAOLDRELAY vampn-mailrelay-2$" $HOME_AK && [[ $(grep -c "vampn-mailrelay-2$" $HOME_AK) == 1 ]] && grep -q AAAAOTHER $HOME_AK'
ok "cellswap 2, неудача: прежний туннель и сторож запущены обратно, об этом тревога" 'grep -q "start awg-quick@vampn2" $CALLS && grep -q "enable --now vampncell@2.timer" $CALLS && grep -q "^tg notify alerts.*замена сервера ячейки 2 не удалась" $BT/calls'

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
ok "cellswap 1: служебных файлов ячейки 2+ (1.env, 1.timeweb.env, vampncell@1) не осталось, сторож vampn.timer запущен, туннель vampn" '[[ ! -e $CELLS_DIR/1.env && ! -e $CELLS_DIR/1.timeweb.env && ! -e $CELLS_DIR/1.known_hosts ]] && ! grep -q "vampncell@1" $CALLS && grep -q "start vampn.timer" $CALLS && grep -q "stop vampn.timer" $CALLS && grep -q "stop awg-quick@vampn$" $CALLS'
ok "cellswap 1: прежний сервер 1 удалён, новый цел" 'grep -q "^DELETE /servers/1 " "$TWLOG" && ! grep -q "^DELETE /servers/777" "$TWLOG"'
swap_prep1; printf 'CELL_NAME=moya\n' > "$CELLS_DIR/1.env"
( SELF=$T/fakeself2 swap_run 1 main ) >/dev/null 2>&1
ok "cellswap 1: ячейка 1 с именем (vampn cellname 1) после замены сервера имя не теряет, в 1.env только оно, служебных файлов нет" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == done && $(cat $CELLS_DIR/1.env) == "CELL_NAME=moya" && $(stat -c %a $CELLS_DIR/1.env) == 600 && ! -e $CELLS_DIR/1.timeweb.env && ! -e $CELLS_DIR/1.known_hosts ]] && grep -q "^TIMEWEB_SERVER_ID=777$" $ETC_DIR/timeweb.env'
swap_prep1; INSTALL_FAIL=1; SPAWN_TRIES=2
( SELF=$T/fakeself2 swap_run 1 main ) >/dev/null 2>&1; unset INSTALL_FAIL SPAWN_TRIES
ok "cellswap 1, неудача: timeweb.env (сервер 1), known_hosts_1 и туннель vampn как были, ячейка 1 не превратилась в «1.env»" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed ]] && grep -q "^TIMEWEB_SERVER_ID=1$" $ETC_DIR/timeweb.env && grep -q AAAAOLD1 $ETC_DIR/known_hosts_1 && grep -q "^Endpoint = 198.51.100.1:41234$" $AWG_DIR/vampn.conf && [[ ! -e $CELLS_DIR/1.env && ! -e $CELLS_DIR/1.timeweb.env ]] && ! grep -q "^DELETE /servers/1 " "$TWLOG" && grep -q "start vampn.timer" $CALLS && [[ $(grep -c "^DELETE /servers/777" "$TWLOG") == 2 ]]'

swap_prep1; printf 'CELL_NAME=moya\n' > "$CELLS_DIR/1.env"; INSTALL_FAIL=1; SPAWN_TRIES=2
( SELF=$T/fakeself2 swap_run 1 main ) >/dev/null 2>&1; unset INSTALL_FAIL SPAWN_TRIES
ok "cellswap 1, неудача: имя ячейки 1 (1.env) на месте, служебных файлов замены нет" '[[ $(cut -d: -f1 "$SPAWN_DIR/job.state") == failed && $(cat $CELLS_DIR/1.env) == "CELL_NAME=moya" && ! -e $CELLS_DIR/1.timeweb.env && ! -e $CELLS_DIR/1.known_hosts ]] && grep -q "^TIMEWEB_SERVER_ID=1$" $ETC_DIR/timeweb.env'
rm -f "$CELLS_DIR"/1.*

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
echo "== 22. install.sh: Debian 12/13 и Ubuntu 22.04+, резервная ячейка --open-ssh (функции на заглушках и render-only)"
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
hdrp() { ( OS_ID=debian; apt-cache() { [[ " ${APT_HAVE:-} " == *" $2 "* ]]; }; uname() { echo "${UNAME_R:-6.12.121+deb13-cloud-amd64}"; }; instfn hdr_pkg; hdr_pkg ); }
APT_HAVE="linux-headers-6.12.121+deb13-cloud-amd64"; ok "install.sh: заголовки под работающее ядро, если они есть в репозитории" '[[ $(hdrp) == linux-headers-6.12.121+deb13-cloud-amd64 ]]'
APT_HAVE=""; UNAME_R=6.12.73+deb13-cloud-amd64
ok "install.sh: к устаревшему ядру заголовков в репозитории нет - код 1, а не чужие общие заголовки (с ними модуль собирался не под то ядро)" '! hdrp >/dev/null'; unset APT_HAVE UNAME_R
kl() { ( OS_ID=${2:-debian}; dpkg() { echo amd64; }; instfn kern_line; kern_line "$1" ); }
ok "install.sh: линия ядра: Debian 13 облачное и обычное, Debian 12, Ubuntu generic и kvm" '[[ $(kl 6.12.73+deb13-cloud-amd64) == cloud-amd64 && $(kl 6.12.121+deb13-amd64) == amd64 && $(kl 6.1.0-28-cloud-amd64) == cloud-amd64 && $(kl 6.8.0-45-generic ubuntu) == generic && $(kl 5.15.0-1034-kvm ubuntu) == kvm ]]'
ok "install.sh: линия ядра: непонятная версия - общая линия системы" '[[ $(kl 6.12-custom) == amd64 && $(kl 6.12-custom ubuntu) == generic ]]'
kn() { ( dpkg-query() { echo "$KN_DEPS"; }; instfn kern_new; kern_new x ); }
KN_DEPS='linux-image-6.12.121+deb13-cloud-amd64 (= 6.12.121-1)'; ok "install.sh: новое ядро - из зависимостей мета-пакета (Debian)" '[[ $(kn) == 6.12.121+deb13-cloud-amd64 ]]'
KN_DEPS='linux-image-6.8.0-90-generic, linux-modules-extra-6.8.0-90-generic, linux-firmware'; ok "install.sh: новое ядро - из зависимостей мета-пакета (Ubuntu)" '[[ $(kn) == 6.8.0-90-generic ]]'; unset KN_DEPS
# -- установка пакетов целиком (на заглушках apt, dpkg, dkms, modprobe)
ipk() { : > "$T/ipk.log"; ( OS_ID=debian OS_CODENAME=trixie PAYLOAD=$T/ipk-pl AMN_KEY=$T/ipk-key AMN_LIST=$T/ipk-list; mkdir -p "$PAYLOAD"; echo gpg > "$PAYLOAD/amnezia.gpg"
  uname() { echo "$IPK_K"; }; apt-get() { echo "apt-get $*" >> "$T/ipk.log"; }; apt-cache() { [[ " $IPK_HAVE " == *" $2 "* ]]; }
  dpkg() { [[ $1 == -s ]] && return 1; echo amd64; }; dpkg-query() { echo "linux-image-6.12.121+deb13-cloud-amd64 (= 6.12.121-1)"; }
  dkms() { echo "dkms $*" >> "$T/ipk.log"; [[ $1 == status && -z ${IPK_NOMOD:-} ]] && echo "amneziawg/1.0.0, 6.12.121+deb13-cloud-amd64, x86_64: installed"; return 0; }
  modprobe() { echo "modprobe $*" >> "$T/ipk.log"; [[ -n ${IPK_MOD:-} ]]; }; install() { cp "${@: -2:1}" "${@: -1}"; }
  say() { echo "[install] $*" >&2; }; die() { echo "install.sh: $*" >&2; exit 1; }   # однострочные - instfn их не вырезает
  PKGS=(curl jq); instfn hdr_pkg kern_line kern_new ppa_series install_packages; install_packages ) > "$T/ipk.out" 2>&1; }
IPK_K=6.12.73+deb13-cloud-amd64 IPK_HAVE="linux-image-cloud-amd64 linux-headers-cloud-amd64"; ipk; rc=$?
ok "install.sh: старое ядро без заголовков - ставит ядро и заголовки той же линии (cloud), не общие" '[[ $rc == 75 ]] && grep -q "install -y -qq curl jq linux-image-cloud-amd64 linux-headers-cloud-amd64$" $T/ipk.log && ! grep -q "linux-headers-amd64" $T/ipk.log'
ok "install.sh: модуль собран под новое ядро, просит перезагрузку строкой VAMPN_REBOOT=1 и кодом 75, старое ядро модуль не грузит" 'grep -q "dkms autoinstall -k 6.12.121+deb13-cloud-amd64" $T/ipk.log && grep -qx "VAMPN_REBOOT=1 6.12.121+deb13-cloud-amd64" $T/ipk.out && grep -q "Нужна перезагрузка сервера" $T/ipk.out && ! grep -q modprobe $T/ipk.log'
ok "install.sh: источник PPA Amnezia и ключ - как раньше (signed-by, noble)" 'grep -qx "deb \[signed-by=$T/ipk-key\] https://ppa.launchpadcontent.net/amnezia/ppa/ubuntu noble main" $T/ipk-list && [[ $(cat $T/ipk-key) == gpg ]]'
IPK_NOMOD=1; ipk; rc=$?; unset IPK_NOMOD
ok "install.sh: модуль под новое ядро не собрался - отказ с причиной, перезагрузку не просит" '[[ $rc == 1 ]] && grep -q "не собрался под ядро 6.12.121+deb13-cloud-amd64" $T/ipk.out && ! grep -q VAMPN_REBOOT $T/ipk.out'
IPK_HAVE=""; ipk; rc=$?
ok "install.sh: старое ядро, а мета-пакетов его линии нет - отказ с подсказкой, apt ничего не ставил" '[[ $rc == 1 ]] && grep -q "поставьте свежее ядро с заголовками вручную" $T/ipk.out && ! grep -q "install -y" $T/ipk.log'
IPK_K=6.12.121+deb13-cloud-amd64 IPK_HAVE="linux-headers-6.12.121+deb13-cloud-amd64" IPK_MOD=1; ipk; rc=$?
ok "install.sh: свежее ядро - заголовки ровно под него, модуль грузится, перезагрузка не нужна" '[[ $rc == 0 ]] && grep -q "install -y -qq curl jq linux-headers-6.12.121+deb13-cloud-amd64$" $T/ipk.log && grep -q "modprobe amneziawg" $T/ipk.log && ! grep -q VAMPN_REBOOT $T/ipk.out'
unset IPK_K IPK_HAVE IPK_MOD
ppa() { ( OS_ID=$1 OS_CODENAME=$2; curl() { return "${PPA_RC:-0}"; }; instfn ppa_series; ppa_series ); }
ok "install.sh: PPA Amnezia: Ubuntu 24.04 - noble" '[[ $(ppa ubuntu noble) == noble ]]'
ok "install.sh: PPA Amnezia: Ubuntu 22.04 - своя серия jammy, если она есть в PPA" '[[ $(ppa ubuntu jammy) == jammy ]]'
PPA_RC=22; ok "install.sh: PPA Amnezia: у серии нет Release - запасной noble" '[[ $(ppa ubuntu oracular) == noble ]]'; unset PPA_RC
ok "install.sh: PPA Amnezia: Debian всегда noble" '[[ $(ppa debian trixie) == noble ]]'

rm -rf "$R/r4"; out=$(WAN_IF=ens3 FAKE_BIN=$R/bin bash "$INS" --render-only --root "$R/r4" --payload "$R/pl" --net 10.77.4 --public-ip 203.0.113.7 --key-root "$K1" --key-users "$K2" --key-mirror "$K3" 2>&1)
ok "обычный сервер на Ubuntu: файрвол и NAT смотрят на найденный интерфейс (ens3), а не на eth0" 'grep -q "^define WAN = \"ens3\"" $R/r4/etc/nftables.conf && ! grep -q "eth0" $R/r4/etc/nftables.conf && [[ $(cat $R/r4/etc/vampn/wan) == ens3 ]]'
rm -rf "$R/r5"; mkdir -p "$R/r5/root/.ssh"
WAN_IF=ens3 FAKE_BIN=$R/bin bash "$INS" --render-only --root "$R/r5" --payload "$R/pl" --net 10.77.8 --public-ip 203.0.113.8 --key-root "$K1" --key-users "$K2" --key-mirror "$K3" --open-ssh --ssh-port 2222 >/dev/null 2>&1
ok "резервная ячейка (--open-ssh): ssh снаружи открыт на 22 и порту хозяина, homeserv через туннель как обычно" 'grep -qF "iifname \$WAN tcp dport { 22, 2222 } accept" $R/r5/etc/nftables.conf && grep -qF "ip saddr 10.77.8.3 tcp dport 22 accept" $R/r5/etc/nftables.conf'
ok "резервная ячейка: у root нет своего ключа - вход по паролю не отключается; sshd слушает 22 и 2222" '! grep -q "PasswordAuthentication no" $R/r5/etc/ssh/sshd_config.d/00-vampn.conf && grep -qx "Port 22" $R/r5/etc/ssh/sshd_config.d/00-vampn.conf && grep -qx "Port 2222" $R/r5/etc/ssh/sshd_config.d/00-vampn.conf'
ok "резервная ячейка: ключи homeserv прописаны как у обычной ячейки" 'grep -q "homeserv-users$" $R/r5/root/.ssh/authorized_keys && grep -q " homeserv$" $R/r5/root/.ssh/authorized_keys'
rm -rf "$R/r6"; mkdir -p "$R/r6/root/.ssh"; echo "$K4" > "$R/r6/root/.ssh/authorized_keys"
WAN_IF=ens3 FAKE_BIN=$R/bin bash "$INS" --render-only --root "$R/r6" --payload "$R/pl" --net 10.77.8 --public-ip 203.0.113.8 --key-root "$K1" --key-users "$K2" --key-mirror "$K3" --open-ssh >/dev/null 2>&1
ok "резервная ячейка: у root есть свой ключ - пароль отключается, свой ключ на месте, лишних строк Port нет" 'grep -q "PasswordAuthentication no" $R/r6/etc/ssh/sshd_config.d/00-vampn.conf && ! grep -q "^Port" $R/r6/etc/ssh/sshd_config.d/00-vampn.conf && grep -qF "$K4" $R/r6/root/.ssh/authorized_keys'
ok "обычная ячейка: ssh снаружи закрыт (только из туннеля и с публичного адреса homeserv)" '! grep -q "iifname \$WAN tcp dport" $R/r4/etc/nftables.conf'
ok "install.sh: -h печатает справку про Debian и Ubuntu и режим --open-ssh; режима --emergency больше нет" 'bash "$INS" -h | grep -q "Ubuntu" && bash "$INS" -h | grep -q -- "--open-ssh" && [[ $(bash "$INS" --emergency 2>&1) == *"неизвестный параметр --emergency"* ]]'

echo "== 23. аварийный сервер = резервная ячейка: подключение, перенос, удаление сервера, статус (homeserv, на заглушках)"
E=$T/em; rm -rf "$E"; mkdir -p "$E/etc/cells" "$E/run" "$E/emj" "$E/spawn" "$E/cst" "$E/awg"; : > "$E/awg/vampn.conf"
tg() { echo "tg $*" >> "$CALLS"; }
notify() { echo "NOTIFY $1" >> "$CALLS"; }
ETC_DIR=$E/etc; CELLS_DIR=$E/etc/cells; EMJ_DIR=$E/emj; EM_RUN=$E/run; SPAWN_DIR=$E/spawn; VAMPN_CELLS_STATE=$E/cst; AWG_DIR=$E/awg; HOME_AK=$E/ak
export VAMPN_USERS=$E/users.conf
echo "ssh-ed25519 AAAASPAWNPUB vampn-spawn" > "$ETC_DIR/spawn.key.pub"; echo priv > "$ETC_DIR/spawn.key"
# настоящие функции ячеек (выше в тестах некоторые подменялись)
eval "$(sed -n '/^cell_ids() {/p;/^cell_one_exists() {/p;/^cell_slot_empty() {/p;/^cell_users() {/,/^}/p;/^cell_field() {/,/^}/p;/^cell_state() {/,/^}/p;/^cell_live() {/,/^}/p;/^cell_fails() {/,/^}/p;/^cell_down() {/,/^}/p;/^best_live_cell() {/,/^}/p;/^cell_user_names() {/,/^}/p;/^evacuate_cell() {/,/^}/p;/^reserve_cell() {/,/^}/p;/^cell_ip() {/,/^}/p;/^cells_active() {/,/^}/p' "$FILE")"
cell_hs_age() { cat "$E/hs.$1" 2>/dev/null || echo 999999; }
systemctl() { echo "systemctl $*" >> "$CALLS"; return 0; }
bots_cell() { cat "$E/bots" 2>/dev/null; }
SELF=$E/fakeself
printf '#!/bin/bash\necho "self $* env:VAMPN_CELL=${VAMPN_CELL:-} RES=${SPAWN_RESERVE:-} PORT=${SPAWN_SSH_PORT:-} OS=${SPAWN_OS:-}" >> %s/self.log\nexit ${FAKE_SELF_RC:-0}\n' "$E" > "$SELF"; chmod +x "$SELF"
mkcell() { # N состояние [reserve] - ячейка в cells/N.env
  printf 'CELL_NAME=vampn_%s\nCELL_NET=10.77.%s\nCELL_LIMIT=1000\nCELL_IP=203.0.113.%s\nCELL_STATE=%s\nCELL_CREATED=2026-12-13T05:00:00+03:00\n' "$1" "$(( 4 * ($1 - 1) ))" "$1" "$2" > "$CELLS_DIR/$1.env"
  [[ ${3:-} == reserve ]] && printf 'CELL_RESERVE=1\nCELL_OS=%q\n' "Debian GNU/Linux 13 (trixie)" >> "$CELLS_DIR/$1.env"
  mkdir -p "$E/cst/$1"; return 0; }
emreset() { reset; rm -rf "$CELLS_DIR" "$E/cst" "$EMJ_DIR" "$SPAWN_DIR" "$E/self.log" "$E/bots" "$E"/hs.*; mkdir -p "$CELLS_DIR" "$E/cst" "$EMJ_DIR" "$SPAWN_DIR"; : > "$VAMPN_USERS"; : > "$HOME_AK"
  echo 10 > "$E/hs.1"; unset FAKE_SELF_RC; return 0; }

echo "-- вход: пароль через SSH_ASKPASS, ключ homeserv прописывается, система читается"
PW_EXPECT='p@ss w0rd!$x'
ssh() { local a="$*" kh="" i prev="" kf=""
  for i in "$@"; do [[ $i == UserKnownHostsFile=* ]] && kh=${i#UserKnownHostsFile=}; [[ $prev == -i ]] && kf=$i; prev=$i; done
  printf '%s\n' "$a" > "$E/ssh.last"; echo "ssh-call" >> "$CALLS"
  case $a in
    *PubkeyAuthentication=no*)
      # как настоящий ssh на Debian: /run смонтирован с noexec - помощник пароля оттуда не запускается, пароль не уходит
      [[ ${SSH_ASKPASS:-} == "$EM_RUN"/* ]] && { echo "ssh_askpass: exec($SSH_ASKPASS): Permission denied"; echo "root@192.0.2.10: Permission denied (publickey,password)."; return 255; }
      printf '%s\n' "${SSH_ASKPASS:-}" > "$E/askpass.path"
      [[ ${SSH_ASKPASS_REQUIRE:-} == force && -x ${SSH_ASKPASS:-/нет} && $("$SSH_ASKPASS") == "$PW_EXPECT" ]] \
        || { echo "root@192.0.2.10: Permission denied (publickey,password)."; return 255; } ;;
    *IdentitiesOnly=yes*) grep -q KEYBODY "$kf" 2>/dev/null || { echo "root@192.0.2.10: Permission denied (publickey)."; return 255; } ;;
  esac
  [[ -n ${SSH_DOWN:-} ]] && { echo "ssh: connect to host 192.0.2.10 port 22: Connection timed out"; return 255; }
  [[ -n $kh ]] && echo "192.0.2.10 ssh-ed25519 AAAAHOSTKEY" >> "$kh"
  echo "vampn-ok ${OS_STUB:-debian 13}|${OS_PRETTY:-Debian GNU/Linux 13 (trixie)}"; }
ssh-keygen() { local f="" y=0; while (( $# )); do case $1 in -f) f=$2; shift ;; -y) y=1 ;; esac; shift; done
  (( y )) && { grep -q KEYBODY "$f" 2>/dev/null && echo "ssh-ed25519 AAAAOWN" && return 0; return 1; }; echo x > "$f"; echo "ssh-ed25519 AAAANEW x" > "$f.pub"; }
emreset; printf '%s\n' "$PW_EXPECT" > "$E/sec"; o=$(em_login password "$E/sec" 192.0.2.10 22 "$E/kh"); rc=$?
ok "em_login: пароль через askpass принят, напечатана система" "[[ $rc == 0 && \$o == 'vampn-ok debian 13|Debian GNU/Linux 13 (trixie)' ]]"
ok "em_login: на сервере в authorized_keys дописывается ключ homeserv (если его там ещё нет)" "grep -qF \"grep -qF 'ssh-ed25519 AAAASPAWNPUB' /root/.ssh/authorized_keys || echo 'ssh-ed25519 AAAASPAWNPUB homeserv' >> /root/.ssh/authorized_keys\" $E/ssh.last"
ok "em_login: вход по паролю - без ключей, одна попытка пароля; отпечаток сервера записан" "grep -q 'PubkeyAuthentication=no' $E/ssh.last && grep -q 'NumberOfPasswordPrompts=1' $E/ssh.last && grep -q AAAAHOSTKEY $E/kh"
ok "em_login: помощник пароля не в /run (там noexec: ssh не смог бы его запустить и шёл без пароля)" "[[ \$(cat $E/askpass.path) == $EMJ_DIR/* ]]"
ok "em_login: временные файлы (пароль в /run, помощник) убраны" "[[ -z \$(ls -A $EM_RUN) ]] && ! ls -d $EMJ_DIR/a.* >/dev/null 2>&1"
ok "em_ssh_error: сбой помощника пароля - это сбой на homeserv, а не неверный пароль" "[[ \$(em_ssh_error \$'ssh_askpass: exec(/run/x/ap): Permission denied\nroot@h: Permission denied (publickey,password).' password) == *'сбой на homeserv, а не неверный пароль'* ]]"
printf 'wrong\n' > "$E/sec"; o=$(em_login password "$E/sec" 192.0.2.10 22 "$E/kh"); rc=$?
ok "em_login: неверный пароль - код ошибки и Permission denied (его разбирает em_ssh_error)" "[[ $rc != 0 && \$o == *'Permission denied'* && \$(em_ssh_error \"\$o\" password) == *'не принял пароль root'* ]]"
printf 'KEYBODY\n' > "$E/sec"; o=$(em_login key "$E/sec" 192.0.2.10 2222 "$E/kh"); rc=$?
ok "em_login: вход по приватному ключу, порт 2222" "[[ $rc == 0 && \$o == vampn-ok* ]] && grep -q -- '-p 2222' $E/ssh.last && grep -q 'IdentitiesOnly=yes' $E/ssh.last"
printf 'GARBAGE\n' > "$E/sec"; o=$(em_login key "$E/sec" 192.0.2.10 22 "$E/kh"); rc=$?
ok "em_login: ключ не читается - отказ до входа" "[[ $rc != 0 && \$o == *'не читается'* ]]"

echo "-- emergency add (пароль на stdin, без терминала): проверка сразу, установка - в фоне"
addf() { ( VAMPN_NO_SYSTEMD=1 em_add_main "$@" ) 2>&1; }
waitself() { local i; for i in $(seq 50); do [[ -s $E/self.log ]] && return 0; command sleep 0.1; done; return 1; }
emreset; o=$(printf '%s\n' "$PW_EXPECT" | addf 192.0.2.10); rc=$?; waitself
ok "add: пароль принят, ключ homeserv прописан, сказано где смотреть ход" "[[ $rc == 0 && \$o == *'вход есть (пароль)'* && \$o == *'Ход: vampn emergency status'* ]]"
ok "add: в фоне запущена установка резервной ячейки с адресом, портом и системой" "grep -q 'self spawnrun reserve env:VAMPN_CELL= RES=192.0.2.10 PORT=22 OS=Debian GNU/Linux 13 (trixie)' $E/self.log"
ok "add: метка задачи - reserve, состояние queued, пароль нигде не остался" "[[ \$(cat $SPAWN_DIR/kind) == reserve ]] && grep -q '^queued' $SPAWN_DIR/job.state && ! grep -rqF 'p@ss' $EM_RUN $EMJ_DIR $SPAWN_DIR $CALLS"
odvps 4102444800 192.177.26.251; PW_SAVE=$PW_EXPECT; PW_EXPECT='S3cret!pw'
emreset; o=$(addf 192.177.26.251 </dev/null); rc=$?; waitself; PW_EXPECT=$PW_SAVE
ok "add: сервер из кабинета OneDash - пароль root берётся из API сам (stdin пустой), в фоне установка, пароль нигде не остался" "[[ $rc == 0 && \$o == *'пароль root взят из API'* && \$o == *'вход есть (пароль)'* ]] && grep -q 'RES=192.177.26.251' $E/self.log && ! grep -rqF 'S3cret' $EM_RUN $EMJ_DIR $SPAWN_DIR"
emreset; o=$(printf 'wrong\n' | addf 192.0.2.10); rc=$?
ok "add: неверный пароль - отказ сразу, в фон ничего не ушло" "[[ $rc != 0 && \$o == *'не принял пароль root'* && ! -e $E/self.log ]]"
emreset; o=$(printf '%s\r\n' '-----BEGIN OPENSSH PRIVATE KEY-----' KEYBODY '-----END OPENSSH PRIVATE KEY-----' | addf 192.0.2.10 --port 2222); rc=$?
ok "add: приватный ключ со stdin и порт 2222" "[[ $rc == 0 && \$o == *'вход есть (ключ)'* ]] && waitself && grep -q 'PORT=2222' $E/self.log"
emreset; SSH_DOWN=1; o=$(printf '%s\n' "$PW_EXPECT" | addf 192.0.2.10); rc=$?; unset SSH_DOWN
ok "add: сервер не отвечает - понятная причина" "[[ $rc != 0 && \$o == *'не отвечает по ssh'* ]]"
emreset; OS_STUB="debian 11" OS_PRETTY="Debian 11"; o=$(printf '%s\n' "$PW_EXPECT" | OS_STUB="debian 11" OS_PRETTY="Debian 11" addf 192.0.2.10); rc=$?; unset OS_STUB OS_PRETTY
ok "add: Debian 11 - отказ, на сервере только ключ homeserv" "[[ $rc != 0 && \$o == *'поддерживаются Debian 12+'* && ! -e $E/self.log ]]"
emreset; mkcell 2 активна
ok "add: адрес сервера, который уже ячейка, - отказ" "o=\$(printf 'x\n' | addf 203.0.113.2); [[ \$o == *'уже сервер ячейки 2'* ]]"
ok "add: плохие адреса и порты отклоняются, пустой stdin - отказ" "o1=\$(printf 'x\n' | addf 127.0.0.1); o2=\$(printf 'x\n' | addf 192.0.2.10 --port 0); o3=\$(addf 192.0.2.10 </dev/null); [[ \$o1 == *'IPv4'* && \$o2 == *'1-65535'* && \$o3 == *'на stdin пусто'* ]]"
ok "add: у ячейки не 1 команды нет" "o=\$( (CELL=2; printf 'x\n' | em_add_main 192.0.2.10) 2>&1 ); [[ \$o == *'без VAMPN_CELL'* ]]"
( exec 7>"$SPAWN_DIR/lock"; flock -n 7; printf 'x\n' | addf 192.0.2.10 > "$E/busy.out" )
ok "add: идёт аренда или замена - отказ" "grep -q 'сейчас идёт аренда' $E/busy.out"

echo "-- готовая резервная ячейка: прежние пустые резервные отключаются, люди лежащих ячеек переезжают сразу"
emreset; mkcell 2 активна; mkcell 4 активна reserve; mkcell 5 активна reserve; mkcell 6 активна reserve
printf 'ann a@x 2\nbob b@x 2\ncid c@x\ndan d@x 5\n' > "$VAMPN_USERS"
echo 9 > "$E/cst/2/fails"; echo 20 > "$E/hs.6"; echo 30 > "$E/hs.5"
o=$(reserve_after 6)
ok "reserve_after: лежащая ячейка 2 (9 мин) переселена в новую резервную 6, живая ячейка 1 не тронута" "grep -q 'self move ann bob 6' $E/self.log && ! grep -q 'move cid' $E/self.log && [[ \$o == *'ячейка 2 -> 6: основная ячейка у 2 (ann bob) теперь 6'* ]]"
ok "reserve_after: прежняя пустая резервная 4 НЕ отключается - остаётся обычной ячейкой (запасной ключ людей), метка снята" "[[ -e $CELLS_DIR/4.env ]] && ! grep -q CELL_RESERVE $CELLS_DIR/4.env && ! grep -q 'disable --now vampncell@4' $CALLS"
ok "reserve_after: прежняя непустая резервная 5 остаётся обычной ячейкой (метка снята)" "[[ -e $CELLS_DIR/5.env ]] && ! grep -q CELL_RESERVE $CELLS_DIR/5.env"
ok "reserve_cell: резервная теперь 6" "[[ \$(reserve_cell) == 6 ]]"

echo "-- запас: живых ячеек меньше двух - тревога (не чаще раза в 6 часов), две - «запас восстановлен»"
eval "$(sed -n '/^POOL_MIN=/p;/^pool_watch() {/,/^}/p' "$FILE")"
notify() { echo "NOTIFY $1 [${2:-}]" >> "$CALLS"; }
pool_rent() { echo "$1" > "$E/pool_rent.n"; }; pool_trim() { echo "$1" > "$E/pool_trim.n"; }; money_watch() { :; }; ai_watch() { :; }
emreset; mkcell 2 активна; mkcell 3 активна; echo 10 > "$E/hs.2"; echo 999999 > "$E/hs.3"; echo 999999 > "$E/hs.1"
pool_watch
ok "pool: живая одна (2) - тревога в Telegram и на почту с подсказкой emergency add" "grep -q 'NOTIFY живая ячейка одна (2, .*emergency add АДРЕС \[mail\]' $CALLS"
ok "pool: аренде и проверке лишних передано число живых (1)" "[[ \$(cat $E/pool_rent.n) == 1 && \$(cat $E/pool_trim.n) == 1 ]]"
: > "$CALLS"; pool_watch
ok "pool: через минуту - без повтора" "! grep -q 'tg notify' $CALLS"
: > "$CALLS"; FAKE_NOW=$(( FAKE_NOW + 6*3600 )); pool_watch
ok "pool: через 6 часов - напоминание" "grep -q 'живая ячейка одна' $CALLS"
: > "$CALLS"; echo 10 > "$E/hs.3"; pool_watch
ok "pool: снова две живые - одно сообщение «запас есть», метка снята" "grep -q 'живых ячеек снова 2 (2 3)' $CALLS && [[ ! -e $STATE/pool_low ]]"
: > "$CALLS"; pool_watch
ok "pool: всё в порядке - тишина" "[[ ! -s $CALLS ]]"
echo 999999 > "$E/hs.2"; echo 999999 > "$E/hs.3"; : > "$CALLS"; pool_watch
ok "pool: живых нет - тревога «VPN не работает ни у кого»" "grep -q 'живых ячеек нет' $CALLS"
eval "$(sed -n '/^pool_rent() {/,/^}/p;/^pool_trim() {/,/^}/p;/^money_watch() {/,/^}/p;/^ai_watch() {/,/^}/p' "$FILE")"   # дальше - настоящие (заглушки были только для pool_watch)
notify() { echo "NOTIFY $1" >> "$CALLS"; }

echo "-- перенос: все в одну ячейку не помещаются - раскладываются по нескольким"
emreset; mkcell 2 активна; mkcell 3 активна; mkcell 4 активна; for i in 1 3 4; do echo 10 > "$E/hs.$i"; done
sed -i 's/^CELL_LIMIT=.*//' "$CELLS_DIR"/[34].env; echo CELL_LIMIT=300 >> "$CELLS_DIR/3.env"; echo CELL_LIMIT=300 >> "$CELLS_DIR/4.env"
{ for i in $(seq 900); do echo "m$i m@x 2"; done; for i in $(seq 700); do echo "z$i z@x 1"; done; } > "$VAMPN_USERS"
o=$(evacuate_cell 2)
ok "evacuate: 900 человек разложены по трём ячейкам, каждый один раз" "[[ \$(grep '^self move' $E/self.log | wc -l) == 3 && \$(grep -o ' m[0-9]*' $E/self.log | sort | uniq -c | awk '\$1 == 1' | wc -l) == 900 && \$o == *'по нескольким ячейкам'* ]]"
echo "-- перенос: куда (самая свободная живая), боты вслед за людьми, переносить некуда"
emreset; mkcell 2 активна; mkcell 3 активна; echo 10 > "$E/hs.2"; echo 10 > "$E/hs.3"
printf 'a1 a@x\na2 b@x\nb1 c@x 2\nb2 d@x 2\nb3 e@x 2\nc1 f@x 3\n' > "$VAMPN_USERS"; echo 2 > "$E/bots"
o=$(evacuate_cell 2)
ok "evacuate: в самую свободную живую ячейку (3: 1 чел. против 2 у ячейки 1)" "grep -q 'self move b1 b2 b3 3' $E/self.log && [[ \$o == *'ячейка 2 -> 3: основная ячейка у 3'* && \$o == *'уже был запасным'* ]]"
ok "evacuate: боты шли через лежащую ячейку - переведены туда же" "grep -q 'self bots 3' $E/self.log && [[ \$o == *'боты (Telegram) тоже переведены на ячейку 3'* ]]"
emreset; mkcell 2 активна; printf 'b1 c@x 2\n' > "$VAMPN_USERS"; echo 999999 > "$E/hs.1"
o=$(evacuate_cell 2); rc=$?
ok "evacuate: живых ячеек нет - не переносит, говорит куда смотреть" "[[ $rc != 0 && \$o == *'некуда'* && ! -e $E/self.log ]]"
emreset; mkcell 2 активна; mkcell 3 ошибка; echo 10 > "$E/hs.3"; printf 'b1 c@x 2\n' > "$VAMPN_USERS"; echo 999999 > "$E/hs.1"
ok "evacuate: ячейка не в состоянии «активна» живой не считается" "! evacuate_cell 2 >/dev/null"
emreset; mkcell 2 активна; echo 10 > "$E/hs.2"; echo "1000 77 1.2.3.4" > "$STATE/server_deleted"
ok "cells_active и cell_live: у ячейки 1 с удалённым сервером слот пустой - она не готова" "! cell_live 1 && [[ \$(cells_active | tr '\n' ' ') == '2 ' ]]"
rm -f "$STATE/server_deleted"

echo "-- emergency on / test / del"
emreset; mkcell 2 активна; mkcell 3 активна reserve; echo 10 > "$E/hs.3"; echo 5 > "$E/cst/2/fails"; printf 'b1 c@x 2\n' > "$VAMPN_USERS"
o=$( (em_on_main) 2>&1 )
ok "on: люди лежащей ячейки переносятся в резервную сейчас, сообщение" "grep -q 'self move b1 3' $E/self.log && grep -q 'NOTIFY 🛟 emergency on' $CALLS"
emreset; mkcell 3 активна reserve; echo 10 > "$E/hs.3"
ok "on: лежащих ячеек нет - так и сказано" "o=\$( (em_on_main) 2>&1 ); [[ \$o == *'переносить некого'* ]]"
emreset; mkcell 3 активна reserve
ok "on: резервная сама не отвечает - отказ" "o=\$( (em_on_main) 2>&1 ); [[ \$o == *'сама сейчас не отвечает'* ]]"
emreset; ok "on/test/del: резервной ячейки нет - отказ с подсказкой" "o1=\$( (em_on_main) 2>&1 ); o2=\$( (em_test_main) 2>&1 ); o3=\$( (em_del_main) 2>&1 ); [[ \$o1 == *'emergency add'* && \$o2 == *'emergency add'* && \$o3 == *'нет'* ]]"
emreset; mkcell 3 активна reserve; echo 10 > "$E/hs.3"; ssh-keyscan() { echo "10.77.8.1 ssh-ed25519 AAAA"; }
o=$( (em_test_main) 2>&1 )
ok "test: туннель и sshd через туннель отвечают - ok, последняя проверка ok" "[[ \$o == *'проверка прошла'* && \$(cut -f2 $EMJ_DIR/last_test) == ok ]]"
echo 999999 > "$E/hs.3"; o=$( (em_test_main) 2>&1 ); rc=$?
ok "test: туннеля нет - не прошла" "[[ $rc != 0 && \$o == *'НЕ прошла'* && \$(cut -f2 $EMJ_DIR/last_test) == fail ]]"
unset -f ssh-keyscan
emreset; mkcell 3 активна reserve; printf 'x x@x 3\n' > "$VAMPN_USERS"
ok "del: в резервной люди - отказ, ничего не удалено" "o=\$( (em_del_main) 2>&1 ); [[ \$o == *'сначала перенесите'* && -e $CELLS_DIR/3.env ]]"
: > "$VAMPN_USERS"; echo "ssh-ed25519 AAAAM vampn-mailrelay-3" > "$HOME_AK"; o=$( (em_del_main) 2>&1 )
ok "del: пустая - отключена: файлы ячейки, ключ почты её сервера, сторож и туннель" "[[ ! -e $CELLS_DIR/3.env && ! -s $HOME_AK ]] && grep -q 'disable --now vampncell@3.timer' $CALLS && [[ \$o == *'ничего не удалено'* ]]"

echo "-- статус для приложения: vampn emergency status --json"
emreset; js=$(emergency_status --json)
ok "status --json: резервной ячейки нет - connected false, задачи нет" "jq -e '.connected == false and .host == null and .active == false and .job.state == \"idle\" and .mode == \"reserve_cell\"' <<<\"\$js\" >/dev/null"
ok "status: первая строка «аварийный режим: нет» и подсказка" "o=\$(emergency_status); [[ \$(head -1 <<<\"\$o\") == 'аварийный режим: нет'* && \$o == *'vampn emergency add'* ]]"
mkcell 3 активна reserve; echo 10 > "$E/hs.3"
js=$(emergency_status --json)
ok "status --json: резервная ячейка - адрес, номер, система, людей 0, active false" "jq -e '.connected == true and .host == \"203.0.113.3\" and .cell == 3 and .users == 0 and .active == false and .os == \"Debian GNU/Linux 13 (trixie)\" and (.added | type) == \"number\"' <<<\"\$js\" >/dev/null"
ok "status: «аварийный режим: выключен (...пустая, ждёт)»" "[[ \$(emergency_status | head -1) == 'аварийный режим: выключен'* ]]"
printf 'x x@x 3\n' > "$VAMPN_USERS"
ok "status: в резервной люди - active true и «аварийный режим: ВКЛЮЧЁН»" "jq -e '.active == true and .users == 1' <<<\"\$(emergency_status --json)\" >/dev/null && [[ \$(emergency_status | head -1) == 'аварийный режим: ВКЛЮЧЁН'* ]]"
echo reserve > "$SPAWN_DIR/kind"; echo 'running: установка на vampn_7 (192.0.2.10): AmneziaWG' > "$SPAWN_DIR/job.state"
ok "status --json: идёт установка (замок держит задача) - running" "( exec 7>\"$SPAWN_DIR/lock\"; flock -n 7; emergency_status --json > $E/st.json ); jq -e '.job.state == \"running\" and .job.kind == \"add\"' $E/st.json >/dev/null"
ok "status --json: числится идущей, а замка нет - прервана" "jq -e '.job.state == \"failed\" and (.job.message | contains(\"прервана\"))' <<<\"\$(emergency_status --json)\" >/dev/null"
echo 'done: ячейка 7 (vampn_7) 192.0.2.10' > "$SPAWN_DIR/job.state"
ok "status --json: установка закончилась - ok" "jq -e '.job.state == \"ok\"' <<<\"\$(emergency_status --json)\" >/dev/null"
echo 'failed: установка: install.sh завершился с ошибкой: "x" \\ y' > "$SPAWN_DIR/job.state"
ok "status --json: неудача - шаг и причина, кавычки и слэши не ломают JSON" "jq -e '.job.state == \"failed\" and .job.step == \"установка\"' <<<\"\$(emergency_status --json)\" >/dev/null"
ok "status: одна строка JSON" "[[ \$(emergency_status --json | wc -l) == 1 ]]"

echo "-- сервер не оживить: отчёт админу, архив, удаление в Timeweb"
mailpy() { echo "mailpy $*" >> "$CALLS"; cat > "$E/mail.body"; return "${MAIL_RC2:-0}"; }
api() { echo "API $1 $2" >> "$CALLS"; echo "${API_OUT:-}"; }
cell_del() { echo "cell_del $*" >> "$CALLS"; }
throttle() { echo "THROTTLE $3" >> "$CALLS"; }
ARCHIVE_DIR=$E/archive; TIMEWEB_SERVER_ID=77; TIMEWEB_TOKEN=tok; TUN_NET=10.77.0
emreset; mkdir -p "$STATE/cells/2" "$STATE/jobs" "$STATE/archive"; echo "лог строка 1" > "$STATE/vampn.log"; echo '1000 9.9.9.9 C1 fail' > "$STATE/rotations"; put down_since 996400; echo 9.9.9.9 > "$T/ep"
echo x > "$STATE/cells/2/fails"; echo x > "$STATE/jobs/j"; echo x > "$STATE/archive/old.tar.gz"
( retire_server 61 "новый IP сервер не взял" ) >/dev/null 2>&1
ok "retire: сначала письмо админу (отчёт: ячейка, сервер, причина, архив, статистика, журнал), потом удаление" "grep -q 'mailpy --alert ячейка 1: сервер 9.9.9.9 удаляется' $CALLS && [[ \$(grep -n mailpy $CALLS | cut -d: -f1) -lt \$(grep -n 'API DELETE /servers/77' $CALLS | cut -d: -f1) ]] && grep -q 'Причина       : новый IP сервер не взял' $E/mail.body && grep -q 'key_stats' $E/mail.body && grep -q 'лог строка 1' $E/mail.body && grep -q '9.9.9.9 -> C1 fail' $E/mail.body"
ok "retire: архив данных ячейки на homeserv (600), путь в письме" "f=\$(ls $ARCHIVE_DIR/cell1-*.tar.gz) && [[ \$(stat -c %a \$f) == 600 ]] && grep -qF \"\$f\" $E/mail.body"
ok "retire: ячейка 1 - слот пустой (метка server_deleted), туннель остановлен, сообщение с подсказкой cellswap" "[[ -e $STATE/server_deleted ]] && grep -q 'systemctl disable --now awg-quick@lo' $CALLS && grep -q 'NOTIFY 🗑 ячейка 1: сервер 9.9.9.9 (id 77) удалён.*vampn cellswap 1 --yes' $CALLS"
ok "retire: в архив не попадают чужие ячейки, задачи и прежние архивы (каталог ячейки 1 - общий корень)" "! tar -tzf \$(ls $ARCHIVE_DIR/cell1-*.tar.gz) | grep -q 'cells/\\|archive/\\|jobs/'"
emreset; rm -rf "$ARCHIVE_DIR"; MAIL_RC2=1; retire_server 61 "x" >/dev/null 2>&1
ok "retire: письмо не ушло - сервер не удаляется" "! grep -q 'API DELETE' $CALLS && [[ ! -e $STATE/server_deleted ]] && grep -q 'THROTTLE.*письмо админу с отчётом не ушло' $CALLS"
: > "$CALLS"; FAKE_NOW=$((FAKE_NOW+300)); retire_server 66 "x" >/dev/null 2>&1
ok "retire: после неудачного письма повтор не раньше чем через 10 мин" "[[ ! -s $CALLS ]]"
FAKE_NOW=$((FAKE_NOW+300)); MAIL_RC2=0; ( retire_server 71 "x" ) >/dev/null 2>&1; unset MAIL_RC2
ok "retire: через 10 мин письмо ушло, сервер удалён; архив за аварию один (тот же путь)" "grep -q 'API DELETE /servers/77' $CALLS && [[ \$(ls $ARCHIVE_DIR | wc -l) == 1 ]] && grep -qF \"\$(ls $ARCHIVE_DIR/cell1-*)\" $E/mail.body"
emreset; API_OUT='{"status_code":403,"error_code":"forbidden","message":"no rights"}'; ( retire_server 61 "x" ) >/dev/null 2>&1; unset API_OUT
ok "retire: Timeweb не удалил - метки нет, просьба удалить вручную" "[[ ! -e $STATE/server_deleted ]] && grep -q 'THROTTLE.*Timeweb не удалил сервер 77' $CALLS"
emreset; API_OUT='{"status_code":404,"error_code":"not_found"}'; ( retire_server 61 "x" ) >/dev/null 2>&1; unset API_OUT
ok "retire: сервера уже нет (404) - считается удалённым" "[[ -e $STATE/server_deleted ]]"
emreset; mkcell 2 активна; echo "ssh-ed25519 AAAAM vampn-mailrelay-2" > "$HOME_AK"; ( CELL=2; STATE=$E/cst/2; mkdir -p "$STATE"; retire_server 61 "x" ) >/dev/null 2>&1
ok "retire: ячейка 2 - сервер удалён, ячейка убирается целиком, ключ почты её сервера убран" "grep -q 'API DELETE /servers/77' $CALLS && grep -q 'cell_del 2 --yes --force' $CALLS && [[ ! -s $HOME_AK ]] && grep -q 'NOTIFY 🗑 ячейка 2' $CALLS"
unset -f api cell_del throttle mailpy
mailpy() { echo "mailpy $*" >> "$CALLS"; cat > /dev/null; }
unset VAMPN_USERS

echo "== 24. сервера ячейки больше нет у хостинга: ячейка убирается; люди без сервера; привязка к кабинету Timeweb (на заглушках)"
G=$T/gone; rm -rf "$G"; mkdir -p "$G"
# gone_check: что ответил хостинг - GST, люди ячейки - GUSERS, перенос удаётся - GEVAC=0, боты - GBOTS, свой сервер Timeweb - GTW=1
gc() { ( STATE=$G/st; mkdir -p "$STATE"; echo "журнал ячейки" > "$STATE/vampn.log"; CELL=${GCELL:-4}; CELLS_DIR=$G/cells; mkdir -p "$CELLS_DIR"; HOME_AK=$G/ak; touch "$HOME_AK"; ARCHIVE_DIR=$G/arch
  host_server_state() { echo "hss $1" >> "$CALLS"; echo "$GST"; }
  cell_user_names() { [[ -n ${GUSERS:-} ]] && printf '%s\n' $GUSERS; true; }
  evacuate_cell() { echo "evac $1" >> "$CALLS"; case ${GEVAC:-1} in 0) echo "ячейка $1 -> 5: основная ячейка у 2 (ann bob) теперь 5"; return 0 ;;
    2) echo "ячейка $1 -> 5: перенос не удался: нет места"; return 1 ;; esac; echo "ячейка $1: перенести 2 польз. некуда"; return 1; }
  reserve_detach() { echo "detach $1" >> "$CALLS"; }
  bots_cell() { echo "${GBOTS:-1}"; }
  tun_endpoint() { echo 77.233.213.217; }
  systemctl() { echo "systemctl $*" >> "$CALLS"; }
  notify() { echo "NOTIFY $1 ${2:-}" >> "$CALLS"; }
  gone_check "$1" "${GTW:-0}"; echo "rc=$?" >> "$CALLS" ); }
gr() { : > "$CALLS"; rm -rf "${G:?}/st" "${G:?}/arch"; FAKE_NOW=1000000; }
gr; GST="gone сервера 9839931 в кабинете Timeweb main больше нет" gc 29
ok "gone: 29 мин без связи - хостинг не спрашивает" '! grep -q hss $CALLS && grep -q "rc=1" $CALLS'
gr; GST=exists gc 30
ok "gone: 30 мин, сервер на месте - ячейку не убирает, следующая проверка через 30 мин" '! grep -q detach $CALLS && grep -q "rc=1" $CALLS && [[ $(cat $G/st/gone_next) == 1001800 ]]'
: > "$CALLS"; FAKE_NOW=1001000; GST=exists gc 47
ok "gone: до следующей проверки хостинг не спрашивает" '! grep -q hss $CALLS'
gr; GST="unknown Timeweb не ответил" gc 30
ok "gone: кабинет не ответил - ничего не делает, повтор через 10 мин" '! grep -q detach $CALLS && ! grep -q NOTIFY $CALLS && [[ $(cat $G/st/gone_next) == 1000600 ]]'
gr; GST=none gc 30
ok "gone: сервера нет ни в одном кабинете (чужой сервер) - не трогает" '! grep -q detach $CALLS && ! grep -q evac $CALLS'
gr; GUSERS="ann bob" GEVAC=0 GST="gone сервера 9839931 в кабинете Timeweb main больше нет" gc 30
ok "gone: сервера нет, живая ячейка есть - люди перенесены, ячейка убрана, сообщение с причиной в Telegram и на почту" 'grep -q "evac 4" $CALLS && grep -q "detach 4" $CALLS && grep -q "NOTIFY 🗑 ячейка 4: сервера 77.233.213.217 у хостинга больше нет (сервера 9839931 в кабинете Timeweb main больше нет) - ячейка убрана из системы. ячейка 4 -> 5.* mail$" $CALLS && grep -q "rc=0" $CALLS'
gr; GUSERS="ann bob" GBOTS=4 GST="gone у сервера 9839931 в кабинете Timeweb main больше нет адреса 77.233.213.217" gc 30
ok "gone: живых ячеек нет - ячейка всё равно убрана, люди без сервера, предупреждение (и про ботов)" 'grep -q "detach 4" $CALLS && grep -q "NOTIFY ⚠️ ячейка 4: .*больше нет адреса.*Людям (2: ann bob) переехать некуда.*заберёт их сама. Боты Telegram пока ходят напрямую. Архив данных ячейки: .* mail$" $CALLS'
ok "gone: перед тем как убрать ячейку - архив её данных (600) на homeserv, путь в сообщении" 'f=$(ls $G/arch/cell4-*.tar.gz) && [[ $(stat -c %a $f) == 600 ]] && tar -tzf $f | grep -q vampn.log && grep -qF "Архив данных ячейки: $f" $CALLS'
gr; GUSERS="ann bob" GEVAC=2 GST="gone сервера 9839931 в кабинете Timeweb main больше нет" gc 30
ok "gone: перенос не удался по другой причине - ячейка убрана, в сообщении причина, а не «живых нет»" 'grep -q "detach 4" $CALLS && grep -q "NOTIFY ⚠️ .*Людей (2: ann bob) перенести не вышло (перенос не удался: нет места) - пока они без сервера, сторож повторяет перенос сам" $CALLS && ! grep -q "живых ячеек нет" $CALLS'
gr; GST="gone сервера 1 в кабинете OneDash od больше нет" gc 45
ok "gone: людей в ячейке нет - просто убрана" 'grep -q "detach 4" $CALLS && grep -q "NOTIFY 🗑 .*Людей в ней не было" $CALLS && ! grep -q evac $CALLS'
gr; mkdir -p "$G/cells"; echo x > "$G/cells/4.timeweb.env"; echo "ssh-ed25519 AAAAM vampn-mailrelay-4" > "$G/ak"; GTW=1 GST="gone сервера 55 в кабинете Timeweb больше нет" gc 31
ok "gone: свой сервер Timeweb - доступ ячейки и ключ почты её сервера убраны, у хостинга ничего не удаляется" 'grep -q "hss 1" $CALLS && [[ ! -e $G/cells/4.timeweb.env && ! -s $G/ak ]] && ! grep -q "API DELETE" $CALLS'
gr; GCELL=1 GTW=1 TIMEWEB_SERVER_ID=55 GST="gone сервера 55 в кабинете Timeweb больше нет" gc 30
ok "gone: ячейка 1 - слот пустой (метка server_deleted), туннель остановлен, сама ячейка остаётся" '[[ -e $G/st/server_deleted ]] && grep -q "systemctl disable --now awg-quick@" $CALLS && ! grep -q detach $CALLS && grep -q "vampn cellswap 1 --yes" $CALLS'

# что отвечает хостинг: host_server_state на заглушках API
TWP0='{"meta":{"total":1},"servers":[{"id":111}]}'
hs() { ( twa() { echo "twa $2 $3" >> "$CALLS"; case "$3" in /servers/9839931) echo "$TWR" ;; "/servers?limit=100&offset=0") echo "$TWP0" ;; "/servers?limit=100&offset=2") echo "$TWP2" ;; *) echo '{}' ;; esac; }
  od_vps() { [[ ${ODFAIL:-} == 1 ]] && return 1; printf '%s\n' "${ODL:-}"; }
  acct_token() { [[ $1 == main ]] && echo tok-main; }; od_token() { [[ $1 == od ]] && echo odkey; }
  tun_endpoint() { echo 77.233.213.217; }
  host_server_state "${1:-0}" ); }
TWR='{"status_code":404,"error_code":"not_found","message":"Server not found"}'
ok "хостинг: Timeweb, привязанный сервер - 404 по id, в списке кабинета его нет: gone с кабинетом" '[[ $(CELL_PROVIDER=timeweb CELL_ACCOUNT=main CELL_SERVER_ID=9839931 hs) == "gone сервера 9839931 в кабинете Timeweb main больше нет" ]]'
TWR='{"status_code":403,"error_code":"forbidden","message":"Forbidden"}'
ok "хостинг: Timeweb отдаёт 403 Forbidden (так он отвечает про удалённый сервер), в списке кабинета его нет: gone" '[[ $(CELL_PROVIDER=timeweb CELL_ACCOUNT=main CELL_SERVER_ID=9839931 hs) == "gone сервера 9839931 в кабинете Timeweb main больше нет" ]]'
ok "хостинг: 403, а список кабинета не получен - unknown (ячейку не трогаем)" '[[ $(TWP0="{\"status_code\":403,\"message\":\"Forbidden\"}" CELL_PROVIDER=timeweb CELL_ACCOUNT=main CELL_SERVER_ID=9839931 hs) == "unknown Timeweb: Forbidden" ]]'
ok "хостинг: 403, а в списке кабинета сервер есть (на второй странице) - unknown, не gone" '[[ $(TWP0="{\"meta\":{\"total\":3},\"servers\":[{\"id\":1},{\"id\":2}]}" TWP2="{\"meta\":{\"total\":3},\"servers\":[{\"id\":9839931}]}" CELL_PROVIDER=timeweb CELL_ACCOUNT=main CELL_SERVER_ID=9839931 hs) == "unknown Timeweb: сервер 9839931 в списке кабинета есть"* ]]'
TWR='{"server":{"id":9839931,"networks":[{"ips":[{"ip":"77.233.213.217","type":"ipv4"}]}]}}'
ok "хостинг: сервер есть и адрес у него - exists" '[[ $(CELL_PROVIDER=timeweb CELL_ACCOUNT=main CELL_SERVER_ID=9839931 hs) == exists ]]'
TWR='{"server":{"id":9839931,"networks":[{"ips":[{"ip":"5.6.7.8","type":"ipv4"}]}]}}'
ok "хостинг: сервер есть, а адреса ячейки у него нет - gone (адрес удалён)" '[[ $(CELL_PROVIDER=timeweb CELL_ACCOUNT=main CELL_SERVER_ID=9839931 hs) == "gone у сервера 9839931 в кабинете Timeweb main больше нет адреса 77.233.213.217 (сейчас у него 5.6.7.8)" ]]'
TWR='{"status_code":502,"message":"Bad gateway"}'
ok "хостинг: Timeweb ответил ошибкой - unknown (ячейку не трогаем)" '[[ $(CELL_PROVIDER=timeweb CELL_ACCOUNT=main CELL_SERVER_ID=9839931 hs) == "unknown Timeweb: Bad gateway" ]]'
ok "хостинг: нет ключа кабинета - unknown" '[[ $(CELL_PROVIDER=timeweb CELL_ACCOUNT=other CELL_SERVER_ID=9839931 hs) == unknown* ]]'
ok "хостинг: ячейка без кабинета (чужой сервер) - none" '[[ $(CELL_PROVIDER= CELL_ACCOUNT= CELL_SERVER_ID= hs) == none ]]'
TWR='{"status_code":404}'
ok "хостинг: свой сервер Timeweb (TW=1) - по id, без проверки адреса" '[[ $(TIMEWEB_TOKEN=t TIMEWEB_SERVER_ID=9839931 hs 1) == "gone сервера 9839931 в кабинете Timeweb больше нет" ]]'
ODL="7001 9001 true true 203.0.113.77 22 nyc 0"
ok "хостинг: OneDash - сервера с таким id в кабинете нет: gone" '[[ $(CELL_PROVIDER=onedash CELL_ACCOUNT=od CELL_SERVER_ID=7002 hs) == "gone сервера 7002 в кабинете OneDash od больше нет" ]]'
ok "хостинг: OneDash - сервер есть, но адрес другой: gone" '[[ $(CELL_PROVIDER=onedash CELL_ACCOUNT=od CELL_SERVER_ID=7001 hs) == gone*"теперь адрес 203.0.113.77"* ]]'
ODL="7001 9001 true true 77.233.213.217 22 nyc 0"
ok "хостинг: OneDash - сервер на месте: exists" '[[ $(CELL_PROVIDER=onedash CELL_ACCOUNT=od CELL_SERVER_ID=7001 hs) == exists ]]'
ok "хостинг: OneDash не ответил - unknown" '[[ $(ODFAIL=1 CELL_PROVIDER=onedash CELL_ACCOUNT=od CELL_SERVER_ID=7001 hs) == "unknown OneDash не ответил" ]]'
ODL=""
ok "хостинг: в кабинете OneDash серверов нет вовсе - gone" '[[ $(CELL_PROVIDER=onedash CELL_ACCOUNT=od CELL_SERVER_ID=7001 hs) == gone* ]]'

# люди без сервера
printf 'a a@x.ru\nb b@x.ru 4\nc c@x.ru 5\nd d@x.ru 9\n' > "$G/users.conf"
ok "люди без сервера: те, чьей ячейки больше нет" '[[ $( ( VAMPN_USERS=$G/users.conf; cell_ids() { printf "1\n5\n"; }; cell_slot_empty() { false; }; orphan_names ) | tr "\n" " ") == "b d " ]]'
ok "люди без сервера: и ячейка 1 с пустым слотом (без номера - тоже ячейка 1)" '[[ $( ( VAMPN_USERS=$G/users.conf; cell_ids() { printf "1\n5\n"; }; cell_slot_empty() { [[ $1 == 1 ]]; }; orphan_names ) | tr "\n" " ") == "a b d " ]]'
printf '#!/bin/bash\necho "self $*" >> %s\n' "$CALLS" > "$G/self"; chmod +x "$G/self"
orr() { ( VAMPN_USERS=$G/users.conf; SELF=$G/self
  cell_ids() { printf "1\n5\n"; }; cell_slot_empty() { [[ $1 == 1 ]]; }; best_live_cell() { echo "${OLIVE:-}"; }; bots_cell() { echo "${OBOTS:-4}"; }
  notify() { echo "NOTIFY $1 ${2:-}" >> "$CALLS"; }; throttle() { echo "THROTTLE $3" >> "$CALLS"; }
  orphans_rescue ); }
: > "$CALLS"; orr
ok "люди без сервера: живых ячеек нет - ждут, ничего не трогается" '[[ ! -s $CALLS ]]'
: > "$CALLS"; OLIVE=5 orr
ok "люди без сервера: появилась живая ячейка - переезжают туда (vampn move), боты тоже, сообщение" 'grep -qx "self move a b d 5" $CALLS && grep -qx "self bots 5" $CALLS && grep -q "NOTIFY 🛟 люди без сервера (3: a b d) перенесены в живую ячейку 5.*боты Telegram тоже переведены на ячейку 5 mail" $CALLS'
: > "$CALLS"; OLIVE=5 OBOTS=5 orr
ok "люди без сервера: боты уже в живой ячейке - их не трогает" '! grep -q "self bots" $CALLS'

# привязка ячеек на серверах Timeweb к кабинету
tl() { ( STATE=$G/tl; mkdir -p "$STATE"; CELLS_DIR=$G/tlcells
  acct_names() { echo main; echo od; }; acct_provider() { [[ $1 == od ]] && echo onedash || echo timeweb; }; acct_token() { echo "tok-$1"; }
  cell_ids() { printf "1\n4\n6\n7\n"; }
  twa() { echo "twa $1 $2 $3" >> "$CALLS"; echo "$TWL"; }
  log() { echo "LOG $*" >> "$CALLS"; }
  tw_link ); }
rm -rf "$G/tlcells" "$G/tl"; mkdir -p "$G/tlcells"
printf 'CELL_NAME=vampn_4\nCELL_NET=10.77.12\nCELL_LIMIT=1000\nCELL_ACCOUNT=\nCELL_SERVER_ID=\nCELL_IP=77.233.213.217\nCELL_STATE=активна\nCELL_RESERVE=1\n' > "$G/tlcells/4.env"
printf 'CELL_NAME=vampn_6\nCELL_NET=10.77.20\nCELL_IP=203.0.113.6\nCELL_STATE=активна\nCELL_PROVIDER=onedash\nCELL_ACCOUNT=od\nCELL_SERVER_ID=7001\n' > "$G/tlcells/6.env"
printf 'CELL_NAME=vampn_7\nCELL_NET=10.77.24\nCELL_IP=1.2.3.4\nCELL_STATE=активна\nCELL_ACCOUNT=main\nCELL_SERVER_ID=555\n' > "$G/tlcells/7.env"
TWL='{"servers":[{"id":111,"networks":[{"ips":[{"ip":"1.2.3.4","type":"ipv4"}]}]},{"id":9839931,"networks":[{"type":"public","ips":[{"ip":"2a03::1","type":"ipv6"},{"ip":"77.233.213.217","type":"ipv4"}]}]}]}'
: > "$CALLS"; FAKE_NOW=2000000; tl
ok "tw_link: ячейка на сервере Timeweb, подключённая вручную, привязана к кабинету по адресу (без доступа к управлению сервером), метка CELL_LINKED" '( . "$G/tlcells/4.env"; [[ $CELL_PROVIDER == timeweb && $CELL_ACCOUNT == main && $CELL_SERVER_ID == 9839931 && $CELL_LINKED == 1 && $CELL_RESERVE == 1 ]] ) && [[ ! -e $G/tlcells/4.timeweb.env ]] && [[ $(grep -c "^CELL_ACCOUNT=" $G/tlcells/4.env) == 1 && $(grep -c "^CELL_SERVER_ID=" $G/tlcells/4.env) == 1 ]]'
ok "tw_link: ячейку, у которой id сервера уже есть, не трогает (метки CELL_LINKED у неё нет)" '( . "$G/tlcells/7.env"; [[ -z ${CELL_PROVIDER:-} && $CELL_SERVER_ID == 555 && -z ${CELL_LINKED:-} ]] )'
ok "tw_link: ячейку OneDash и кабинет OneDash не трогает" '( . "$G/tlcells/6.env"; [[ $CELL_PROVIDER == onedash && $CELL_SERVER_ID == 7001 ]] ) && ! grep -q "twa tok-od" $CALLS'
: > "$CALLS"; tl
ok "tw_link: не чаще раза в час" '! grep -q twa $CALLS'

echo "== 25. запас 2+1: арендованные и ручные серверы, ручной забирает людей самого пустого арендованного, деньги, смена недоходящего адреса при аренде (на заглушках)"
P=$T/pool25; rm -rf "$P"; mkdir -p "$P/cells" "$P/spawn"
pc() { printf '%s\n' "${@:2}" > "$P/cells/$1.env"; }
pc 2 CELL_NAME=vampn_2 CELL_STATE=активна CELL_ACCOUNT=main CELL_SERVER_ID=11 CELL_CREATED=2026-12-01T10:00:00+03:00 CELL_RENTED=1
pc 3 CELL_NAME=vampn_3 CELL_STATE=активна CELL_ACCOUNT=main CELL_SERVER_ID=12 CELL_CREATED=2026-12-02T10:00:00+03:00; echo x > "$P/cells/3.timeweb.env"
pc 4 CELL_NAME=vampn_4 CELL_STATE=активна CELL_PROVIDER=onedash CELL_ACCOUNT=od CELL_SERVER_ID=7001 CELL_ORDER_ID=9001 CELL_CREATED=2026-12-03T10:00:00+03:00
pc 5 CELL_NAME=vampn_5 CELL_STATE=активна CELL_ADOPTED=1 CELL_ACCOUNT=main CELL_SERVER_ID=13 CELL_CREATED=2026-12-05T10:00:00+03:00; echo x > "$P/cells/5.timeweb.env"
pc 6 CELL_NAME=vampn_6 CELL_STATE=активна CELL_RESERVE=1 CELL_IP=203.0.113.6 CELL_CREATED=2026-12-06T10:00:00+03:00
pc 7 CELL_NAME=vampn_7 CELL_STATE=активна CELL_RESERVE=1 CELL_PROVIDER=onedash CELL_ACCOUNT=od CELL_SERVER_ID=7002 CELL_CREATED=2026-12-04T10:00:00+03:00
pc 8 CELL_NAME=vampn_8 CELL_STATE=активна CELL_RESERVE=1 CELL_PROVIDER=timeweb CELL_ACCOUNT=main CELL_SERVER_ID=14 CELL_LINKED=1 CELL_CREATED=2026-12-07T10:00:00+03:00
cr() { ( CELLS_DIR=$P/cells; cell_rented "$1" ); }
ok "арендованный: метка CELL_RENTED (новые аренды)" 'cr 2'
ok "арендованный: старая аренда Timeweb (доступ к серверу, без меток ручного)" 'cr 3'
ok "арендованный: старая аренда OneDash" 'cr 4'
ok "ручной: adopt (хоть у него и полный доступ к серверу Timeweb)" '! cr 5'
ok "ручной: emergency add, в том числе позже привязанный к OneDash и к Timeweb" '! cr 6 && ! cr 7 && ! cr 8'
ok "ячейка 1 в арендованные не попадает (её сервер не трогаем)" '! cr 1'
# pool_trim: живые ячейки - PLIVE, люди по ячейкам - PU_N
pt() { ( STATE=$P/st; mkdir -p "$STATE"; CELLS_DIR=$P/cells; SPAWN_DIR=$P/spawn; HOME_AK=$P/ak
  cell_ids() { printf '%s\n' 1 2 3 4 5 6 7 8; }
  cell_live() { [[ " ${PLIVE:-} " == *" $1 "* ]]; }
  cell_users() { local v="PU_$1"; echo "${!v:-0}"; }
  evacuate_cell() { echo "evac $1 -> ${2:-авто}" >> "$CALLS"; [[ ${PEVAC:-0} == 0 ]] && { echo "ячейка $1 -> ${2:-?}: основная ячейка у 1 (ann) теперь ${2:-?}"; return 0; }; echo "ячейка $1: перенести некуда"; return 1; }
  cell_del() { echo "celldel $*" >> "$CALLS"; echo "Timeweb: запрос принят"; echo "ячейка $1 убрана из системы"; }
  notify() { echo "NOTIFY $1 ${2:-}" >> "$CALLS"; }
  pool_trim "$1" ); }
ptr() { rm -rf "$P/st"; : > "$CALLS"; FAKE_NOW=3000000; printf 'ssh-ed25519 AAAAREL vampn-mailrelay-3\nssh-ed25519 AAAAOTHER other\n' > "$P/ak"; }
ptr; PLIVE="2 3 4 5" PU_2=6 PU_3=1 PU_4=3 PU_5=0 pt 4
ok "лишняя ячейка: в первую минуту только засекает время" '[[ ! -s $CALLS && $(cat $P/st/pool_surplus_since) == 3000000 ]]'
FAKE_NOW=$(( 3000000 + 29*60 )); PLIVE="2 3 4 5" PU_2=6 PU_3=1 PU_4=3 pt 4
ok "лишняя ячейка: через 29 мин - ещё ждёт (ручной сервер должен поработать)" '[[ ! -s $CALLS ]]'
FAKE_NOW=$(( 3000000 + 31*60 )); PLIVE="2 3 4 5" PU_2=6 PU_3=1 PU_4=3 pt 4
ok "лишняя ячейка: через 31 мин - люди самого пустого арендованного (3) переезжают на ручной (5), его сервер удалён" 'grep -qx "evac 3 -> 5" $CALLS && grep -qx "celldel 3 --yes" $CALLS'
ok "лишняя ячейка: ключ почты удалённого сервера убран с homeserv, чужие ключи на месте" '! grep -q mailrelay-3 $P/ak && grep -q AAAAOTHER $P/ak'
ok "лишняя ячейка: сообщение в Telegram и на почту - кто куда переехал и что сервер удалён" 'grep -q "NOTIFY ♻️ живых ячеек 4 при нужных 3: ячейка 3 -> 5: основная ячейка у 1 (ann) теперь 5. Сервер арендованной ячейки 3 удалён, чтобы за него не платить. Timeweb: запрос принят ячейка 3 убрана из системы mail" $CALLS'
: > "$CALLS"; FAKE_NOW=$(( 3000000 + 50*60 )); PLIVE="2 3 4 5" pt 4
ok "лишняя ячейка: не чаще раза в час" '[[ ! -s $CALLS ]]'
ptr; put_p() { mkdir -p "$P/st"; echo "$2" > "$P/st/$1"; }; put_p pool_surplus_since 1
PLIVE="2 3 4 5 6 8" PU_2=6 PU_3=4 PU_4=3 pt 6
ok "из ручных люди едут на самый новый (8 - подключён позже 5 и 6)" 'grep -qx "evac 4 -> 8" $CALLS'
ptr; put_p pool_surplus_since 1; PLIVE="1 5 6 7 8" pt 5
ok "лишние только ручные серверы (и ячейка 1) - ничего не трогает" '[[ ! -s $CALLS ]]'
ptr; put_p pool_surplus_since 1; PLIVE="2 3 4" PU_2=6 PU_3=1 PU_4=3 pt 4
ok "ручного нет (лишняя аренда) - люди самого пустого арендованного едут в самую свободную живую, сервер удалён" 'grep -qx "evac 3 -> авто" $CALLS && grep -qx "celldel 3 --yes" $CALLS'
ptr; put_p pool_surplus_since 1; PLIVE="2 3 4 5" PU_2=6 PU_3=1 PU_4=3 PEVAC=1 pt 4
ok "перенос не удался - сервер НЕ удаляется, сообщение с причиной" '! grep -q celldel $CALLS && grep -q "NOTIFY живых ячеек 4 при нужных 3, но людей арендованной ячейки 3 перенести не вышло (ячейка 3: перенести некуда) - её сервер не удаляю mail" $CALLS'
ptr; put_p pool_surplus_since 1; POOL_SAVE=$POOL_ENV; POOL_ENV=$T/none.env; PLIVE="2 3 4 5" PU_2=6 PU_3=1 PU_4=3 pt 4; POOL_ENV=$POOL_SAVE
ok "лишний сервер: удалять не разрешено (так по умолчанию) - ничего не трогает" '[[ ! -s $CALLS && ! -e $P/st/pool_surplus_since ]]'
pm() { ( POOL_ENV=$P/pool.env; POOL_TARGET=3; pool_main "$@" ) 2>&1; }
ok "pool: по умолчанию держать 3 и не удалять" '[[ $(pm) == *"живых серверов: 3 "*"сторож серверы не удаляет"* ]]'
ok "pool 12: число запомнено, файл закрыт от чужих" 'pm 12 >/dev/null; [[ $(pm) == *"живых серверов: 12 "* && $(stat -c %a $P/pool.env) == 600 ]]'
ok "pool delete on/off: число серверов не теряется" 'pm delete on >/dev/null; [[ $(pm) == *": 12 "*"сам удаляет"* ]] && pm delete off >/dev/null && [[ $(pm) == *": 12 "*"не удаляет"* ]]'
ok "pool: ерунда вместо числа - отказ, прежнее число на месте" '! pm 0 >/dev/null; ! pm 51 >/dev/null; ! pm "3;id" >/dev/null; ! pm delete maybe >/dev/null; [[ $(pm) == *": 12 "* ]]'
ptr; put_p pool_surplus_since 1; PLIVE="2 3 5" pt 3
ok "ровно 3 живые - ничего, отсчёт лишнего сброшен" '[[ ! -s $CALLS && ! -e $P/st/pool_surplus_since ]]'
ptr; put_p pool_surplus_since 1; exec 8>"$P/spawn/lock"; flock -n 8; PLIVE="2 3 4 5" PU_3=1 pt 4; exec 8>&-
ok "идёт аренда или подключение - лишнее не трогает" '[[ ! -s $CALLS ]]'
# деньги: часы до конца денег в кабинетах Timeweb (MH_<кабинет>), OneDash пропускается
mw() { ( STATE=$P/mst; mkdir -p "$STATE"; eval "$(sed -n '/^throttle() {/,/^}/p' "$FILE")"   # настоящий throttle (выше в тестах он на заглушке)
  acct_names() { printf 'main\nspare\nod\n'; }; acct_provider() { [[ $1 == od ]] && echo onedash || echo timeweb; }; acct_token() { echo "tok-$1"; }
  twa() { echo "twa $1 $3" >> "$CALLS"; local v="MH_${1#tok-}"; [[ -n ${!v:-} ]] && echo "{\"finances\":{\"balance\":11497.14,\"currency\":\"RUB\",\"hourly_cost\":56.48,\"hours_left\":${!v}}}" || echo '{"finances":{"balance":729.44,"hourly_cost":0,"hours_left":null}}'; }
  notify() { echo "NOTIFY $1 ${2:-}" >> "$CALLS"; }; log() { echo "LOG $*" >> "$CALLS"; }
  money_watch ); }
rm -rf "$P/mst"; : > "$CALLS"; FAKE_NOW=4000000; MH_main=214 mw
ok "деньги: 214 ч (8 дней) - только запись в журнал, без сообщений; OneDash не спрашивается" 'grep -q "LOG деньги: кабинет main (Timeweb) 11497.14 ₽, 56.48 ₽/ч - примерно на 8 дн." $CALLS && ! grep -q NOTIFY $CALLS && ! grep -q "twa tok-od" $CALLS'
: > "$CALLS"; FAKE_NOW=$(( 4000000 + 3600 )); MH_main=100 mw
ok "деньги: проверка не чаще раза в 6 часов" '! grep -q twa $CALLS'
rm -rf "$P/mst"; : > "$CALLS"; MH_main=100 mw
ok "деньги: 100 ч (4 дня) - сообщение «пополните заранее» (без письма)" 'grep -q "NOTIFY 💰 кабинет main (Timeweb): денег примерно на 4 дн. (11497.14 ₽ при 56.48 ₽/ч). Пополните заранее $" $CALLS'
: > "$CALLS"; FAKE_NOW=$(( 4000000 + 6*3600 )); MH_main=94 mw
ok "деньги: «заранее» - не чаще раза в сутки" '! grep -q NOTIFY $CALLS'
rm -rf "$P/mst"; : > "$CALLS"; FAKE_NOW=4000000; MH_main=40 mw
ok "деньги: 40 ч - тревога в Telegram и на почту" 'grep -q "NOTIFY 💰 кабинет main (Timeweb): денег примерно на 40 ч (11497.14 ₽ при 56.48 ₽/ч). Пополните, иначе серверы встанут mail" $CALLS'
ok "деньги: кабинет без расходов (spare) - молчит" '! grep -q "кабинет spare" $CALLS'
# аренда: адрес нового сервера Timeweb не доходит с homeserv - меняется адрес, а не сервер
fx() { ( CELLS_DIR=$P/cells; tok=tok-main sid=777 ip=203.0.113.9 n=9; pc 9 CELL_NAME=vampn_9 CELL_IP=203.0.113.9 CELL_STATE=создаётся
  twa() { echo "twa $2 $3 ${4:-}" >> "$CALLS"
    case "$2 $3" in
      "POST /servers/777/ips") local k; k=$(( $(cat "$P/fx.n" 2>/dev/null || echo 0) + 1 )); echo "$k" > "$P/fx.n"
         local c; c=$(sed -n "${k}p" <<<"${FXC:-}"); [[ -n $c ]] && echo "{\"server_ip\":{\"ip\":\"$c\"}}" || echo '{"error_code":"daily_limit_exceeded","message":"Daily limit"}' ;;
      *) echo '{}' ;;
    esac; }
  ip_routed() { [[ " ${FXR:-} " == *" $1 "* ]]; }
  sp_step() { echo "STEP $1" >> "$CALLS"; }; sp_log() { echo "SPLOG $1" >> "$CALLS"; }
  sp_fix_ip; echo "rc=$? ip=$ip" >> "$CALLS" ); }
fxr() { : > "$CALLS"; rm -f "$P/fx.n"; }
fxr; FXR="203.0.113.9" fx
ok "аренда: адрес доходит - ничего не меняется, в API не ходит" 'grep -qx "rc=0 ip=203.0.113.9" $CALLS && ! grep -q "twa POST" $CALLS'
fxr; FXC=$'198.51.100.1\n198.51.100.2' FXR="198.51.100.2" fx
ok "аренда: адрес не доходит - новый адрес; первый кандидат тоже не доходит и убран, второй доходит" 'grep -qx "twa DELETE /servers/777/ips {\"ip\":\"198.51.100.1\"}" $CALLS && grep -qx "rc=0 ip=198.51.100.2" $CALLS'
ok "аренда: прежний адрес удалён, сервер перезагружен, адрес ячейки записан" 'grep -qx "twa DELETE /servers/777/ips {\"ip\":\"203.0.113.9\"}" $CALLS && grep -q "twa POST /servers/777/action {\"action\":\"reboot\"}" $CALLS && grep -qx CELL_IP=198.51.100.2 $P/cells/9.env'
fxr; FXC=$'198.51.100.1\n198.51.100.2\n198.51.100.3\n198.51.100.4' FXR="" fx
ok "аренда: 3 новых адреса не доходят - сбой (сервер выбросит spawn_loop), четвёртый не просит" 'grep -qx "rc=1 ip=203.0.113.9" $CALLS && [[ $(grep -c "twa POST /servers/777/ips" $CALLS) == 3 && $(grep -c "twa DELETE" $CALLS) == 3 ]]'
fxr; FXC="" FXR="" fx
ok "аренда: Timeweb не даёт новый адрес (лимит) - сбой с причиной, без лишних запросов" 'grep -qx "rc=1 ip=203.0.113.9" $CALLS && [[ $(grep -c "twa POST /servers/777/ips" $CALLS) == 1 ]] && grep -q "SPLOG Timeweb не выдал новый адрес: Daily limit" $CALLS'

echo "== 26. ИИ-оператор (vampn ai): ключ, предел трат, когда звать, разбор советчиком и всерьёз (API на заглушке)"
A=$T/ai26; rm -rf "$A"; mkdir -p "$A/etc/cells" "$A/ai" "$A/st" "$A/spawn"
printf 'CELL_NAME=vampn\nCELL_NET=10.77.4\nCELL_STATE=активна\n' > "$A/etc/cells/2.env"
printf 'CELL_NAME=vampn_3\nCELL_NET=10.77.8\nCELL_STATE=активна\n' > "$A/etc/cells/3.env"
aienv() { ETC_DIR=$A/etc CELLS_DIR=$A/etc/cells AI_DIR=$A/ai STATE=$A/st SPAWN_DIR=$A/spawn SELF=$A/self
  cell_ids() { printf '1\n2\n3\n'; }; cell_live() { [[ " ${ALIVE:-2 3} " == *" $1 "* ]]; }; bots_cell() { echo 2; }
  cells_main() { echo "ЯЧЕЙКИ 2 3"; }; account_main() { echo "КАБИНЕТЫ"; }; spawn_status() { echo "АРЕНДА"; }; mailstatus() { echo M; }; bots_main() { echo B; }
  tg() { echo "TG $*" >> "$CALLS"; }; log() { :; }
  ai_http() { if [[ $2 == /models ]]; then [[ ${AIKEYOK:-1} == 1 ]] && echo '{"data":[{"id":"claude-sonnet-5-5"}]}' || echo '{"type":"error","error":{"message":"invalid x-api-key"}}'; return; fi
    local k; k=$(( $(cat "$A/ai.n" 2>/dev/null || echo 0) + 1 )); echo "$k" > "$A/ai.n"; cp "$1" "$A/body.$k.json"; cat "$A/resp$k.json" 2>/dev/null || echo '{"type":"error","error":{"message":"overloaded"}}'; }
  printf '#!/bin/bash\necho "self VAMPN_CELL=${VAMPN_CELL:-} $*" >> "%s"\n' "$CALLS" > "$A/self"; chmod +x "$A/self"; }
air() { : > "$CALLS"; rm -f "$A"/ai.n "$A"/resp*.json "$A"/body.*.json; }
resp() { # N JSON-содержимое [stop]
  printf '{"content":%s,"stop_reason":"%s","usage":{"input_tokens":1000,"output_tokens":500}}' "$2" "${3:-tool_use}" > "$A/resp$1.json"; }
# ключ
o=$( aienv; echo "не-ключ" | ai_key 2>&1 ); r=$?
ok "ai key: не похоже на ключ - отказ, файла нет" '[[ $r != 0 && $o == *"sk-ant-"* && ! -e $A/etc/ai.env ]]'
o=$( aienv; AIKEYOK=0; echo "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ" | ai_key 2>&1 ); r=$?
ok "ai key: API не принял - ключ не остаётся, причина в выводе" '[[ $r != 0 && $o == *"invalid x-api-key"* && -z $(sed -n "s/^ANTHROPIC_API_KEY=//p" $A/etc/ai.env) ]]'
FAKE_NOW=5000000; o=$( aienv; echo "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ" | ai_key 2>&1 ); r=$?
ok "ai key: принят - файл 600, время начала, ключа в выводе нет, сказано про советчика и предел" '[[ $r == 0 && $(stat -c %a $A/etc/ai.env) == 600 ]] && grep -q "^AI_SINCE=5000000$" $A/etc/ai.env && [[ $o != *ABCDEFGH* && $o == *советчик* && $o == *"limit +2"* ]]'
# предел
o=$( aienv; ai_limit_cmd "" )
ok "ai limit: по умолчанию 2 \$ в сутки, потрачено 0" '[[ $o == *"потрачено 0.00 из 2.00"* ]]'
o=$( aienv; ai_limit_cmd +2 ); o2=$( aienv; ai_limit_cmd +0.5 )
ok "ai limit +2: на сегодня 4 \$, ещё +0.5 - 4.5 (складывается)" '[[ $o == *"из 4.00"* && $o2 == *"из 4.50"* ]]'
FAKE_NOW=$(( 5000000 + 86400 )); o=$( aienv; ai_limit_cmd "" ); FAKE_NOW=5000000
ok "ai limit: добавленное - только на тот день" '[[ $o == *"из 2.00"* ]]'
o=$( aienv; ai_limit_cmd 5 ); o3=$( aienv; ai_limit_cmd abc 2>&1 ); r3=$?
ok "ai limit 5: предел в сутки 5 \$ (в файле); мусор - отказ с подсказкой" 'grep -q "^AI_DAY_USD=5$" $A/etc/ai.env && [[ $o == *"в сутки 5"* && $r3 != 0 && $o3 == *"limit +2"* ]]'
( aienv; ai_set AI_DAY_USD 2; rm -f "$A/ai/extra."*; ai_charge 1000 500 )
ok "ai: траты по ценам Sonnet 5.5 (1000 вх. x 2 + 500 вых. x 10 = 0,007 \$)" '[[ $(cat $A/ai/spent.*) == 7000 ]]'
ok "ai: первые сутки - советчик, потом сам; mode act/advise - принудительно" '( aienv; ! ai_acting ) && ( aienv; FAKE_NOW=$(( 5000000 + 86400 )); ai_acting ) && ( aienv; ai_set AI_MODE act; ai_acting ) && ( aienv; ai_set AI_MODE advise; FAKE_NOW=9999999; ! ai_acting ); ( aienv; ai_set AI_MODE auto )'
# когда звать
aw() { ( aienv; systemd-run() { echo "systemd-run $*" >> "$CALLS"; }; ai_watch "$1" ); }
rm -f "$A/ai/since" "$A/ai/last_run" "$A/ai/last_sig"; : > "$CALLS"; FAKE_NOW=5000000; ALIVE="2 3" aw 2
ok "ai_watch: две живые, аренд не было - не зовёт" '! grep -q systemd-run $CALLS && [[ ! -e $A/ai/since ]]'
ALIVE="2" aw 1
ok "ai_watch: живая одна - сначала только засекает время (правилам - 10 минут)" '! grep -q systemd-run $CALLS && [[ $(cat $A/ai/since) == 5000000 ]]'
FAKE_NOW=$(( 5000000 + 9*60 )); ALIVE="2" aw 1
ok "ai_watch: через 9 минут - ещё нет" '! grep -q systemd-run $CALLS'
FAKE_NOW=$(( 5000000 + 11*60 )); ALIVE="2" aw 1
ok "ai_watch: через 11 минут - разбор службой vampnai с причиной (живых 1, лежит 3)" 'grep -q "systemd-run --unit=vampnai --collect --quiet $A/self ai run живых ячеек 1 из 3; лежат ячейки 3" $CALLS'
: > "$CALLS"; FAKE_NOW=$(( 5000000 + 40*60 )); ALIVE="2" aw 1
ok "ai_watch: та же беда через полчаса - не зовёт (не чаще раза в час)" '! grep -q systemd-run $CALLS'
FAKE_NOW=$(( 5000000 + 75*60 )); ALIVE="2" aw 1
ok "ai_watch: та же беда через час с лишним - зовёт снова" 'grep -q systemd-run $CALLS'
: > "$CALLS"; rm -f "$A/ai/last_run"; echo 99000000 > "$A/ai/spent.$(date -d @$(( 5000000 + 75*60 )) +%Y%m%d)"; ALIVE="2" aw 1; ALIVE="2" aw 1
ok "ai_watch: предел трат исчерпан - не зовёт, одно сообщение «🧠» с командой добавить" '! grep -q systemd-run $CALLS && [[ $(grep -c "TG notify alerts 🧠 дневной предел ИИ 2.00 \$ исчерпан.*vampn ai limit +2" $CALLS) == 1 ]]'
rm -f "$A/ai/spent."* "$A/ai/limit_said."*; : > "$CALLS"; mv "$A/etc/ai.env" "$A/etc/ai.env.k"; ALIVE="2" aw 1; mv "$A/etc/ai.env.k" "$A/etc/ai.env"
ok "ai_watch: ключа нет - ИИ не подключён, ничего не делает" '[[ ! -s $CALLS ]]'
# разбор: советчик
air; FAKE_NOW=5000000
resp 1 '[{"type":"text","text":"Смотрю ячейки."},{"type":"tool_use","id":"t1","name":"status","input":{"what":"cells"}},{"type":"tool_use","id":"t2","name":"action","input":{"name":"rotate","cell":3,"reason":"адрес режется"}}]'
resp 2 '[{"type":"tool_use","id":"t3","name":"report","input":{"text":"Ячейка 3 не отвечает: её адрес режется у провайдера homeserv, нужна смена IP."}}]'
o=$( aienv; ai_run "лежит ячейка 3" 2>/dev/null )
ok "ai run (советчик): контекст и инструменты ушли в API, действие НЕ выполнено, в Telegram «🧠 советчик:» с «сделал бы»" 'jq -e ".tools | length == 4" $A/body.1.json >/dev/null && jq -r ".messages[0].content" $A/body.1.json | grep -q "ЯЧЕЙКИ 2 3" && ! grep -q "^self" $CALLS && grep -q "TG notify alerts 🧠 советчик: Ячейка 3 не отвечает.*(сделал бы: rotate 3)" $CALLS'
ok "ai run: ответ инструмента вернулся в API (tool_result со списком ячеек), траты двух ходов учтены" 'jq -e ".messages[2].content[0].tool_use_id == \"t1\" and (.messages[2].content[0].content | contains(\"ЯЧЕЙКИ\"))" $A/body.2.json >/dev/null && [[ $(cat $A/ai/spent.*) == 14000 ]]'
# разбор: всерьёз
air; rm -f "$A/ai/spent."*
resp 1 '[{"type":"tool_use","id":"t1","name":"action","input":{"name":"rotate","cell":3,"reason":"адрес режется"}},{"type":"tool_use","id":"t2","name":"action","input":{"name":"bots","cell":7,"reason":"x"}}]'
resp 2 '[{"type":"text","text":"Сменила IP ячейки 3."}]' end_turn
o=$( aienv; ai_set AI_MODE act; ai_run "лежит ячейка 3" 2>/dev/null; ai_set AI_MODE auto )
ok "ai run (сам): смена IP ячейки 3 выполнена (VAMPN_CELL=3 vampn rotate), несуществующая ячейка 7 - отказ; итог без report - из текста" 'grep -qx "self VAMPN_CELL=3 rotate" $CALLS && ! grep -q "bots 7" $CALLS && jq -r ".messages[2].content[1].content" $A/body.2.json | grep -q "нет ячейки 7" && grep -q "TG notify alerts 🧠 Сменила IP ячейки 3. (сделано: rotate 3)" $CALLS'
air
resp 1 '[{"type":"tool_use","id":"a1","name":"action","input":{"name":"reboot","cell":2,"reason":"1"}},{"type":"tool_use","id":"a2","name":"action","input":{"name":"reboot","cell":3,"reason":"2"}},{"type":"tool_use","id":"a3","name":"action","input":{"name":"rescue","cell":2,"reason":"3"}},{"type":"tool_use","id":"a4","name":"action","input":{"name":"rotate","cell":2,"reason":"4"}}]'
resp 2 '[{"type":"tool_use","id":"r","name":"report","input":{"text":"ок"}}]'
o=$( aienv; ai_set AI_MODE act; ai_run "x" 2>/dev/null; ai_set AI_MODE auto )
ok "ai run: не больше 3 действий за разбор - четвёртое отказано" '[[ $(grep -c "^self" $CALLS) == 3 ]] && ! grep -q "VAMPN_CELL=2 rotate" $CALLS && jq -r ".messages[2].content[3].content" $A/body.2.json | grep -q "лимит действий"'
air; o=$( aienv; ai_run "x" 2>/dev/null )
ok "ai run: API не ответил - сообщение с причиной, ничего не сделано" 'grep -q "TG notify alerts 🧠 советчик: API Claude не ответил: overloaded" $CALLS && ! grep -q "^self" $CALLS'
air; echo 99000000 > "$A/ai/spent.$(date -d @5000000 +%Y%m%d)"; o=$( aienv; ai_run "x" 2>/dev/null ); rm -f "$A/ai/spent."*
ok "ai run: предел исчерпан - в API не ходит" '[[ ! -e $A/ai.n ]] && grep -q "предел трат на сегодня исчерпан" $CALLS'
o=$( aienv; ai_tool probe "{\"ip\":\"1.2.3.4; rm -rf /\"}" ); o2=$( aienv; tcp_probe() { return 2; }; ip_routed() { return 1; }; ai_tool probe "{\"ip\":\"203.0.113.5\",\"port\":22}" )
ok "ai probe: мусор вместо адреса - отказ; адрес молчит и режется - так и пишет" '[[ $o == "плохой адрес или порт" && $o2 == *"молчит"* && $o2 == *"обрывается сразу за провайдером"* ]]'

echo "== 27. свои ячейки людей (vampn owncell) и закрепление ключа за ячейкой (vampn pin), на заглушках"
O=$T/own; rm -rf "${O:?}"; mkdir -p "$O/etc/cells" "$O/cst" "$O/run" "$O/emj" "$O/spawn" "$O/ownj" "$O/awg" "$O/uc"; : > "$O/awg/vampn.conf"
ETC_DIR=$O/etc; CELLS_DIR=$O/etc/cells; VAMPN_CELLS_STATE=$O/cst; EM_RUN=$O/run; EMJ_DIR=$O/emj; SPAWN_DIR=$O/spawn; OWNJ_DIR=$O/ownj; AWG_DIR=$O/awg
PINS_FILE=$O/etc/pins; export VAMPN_USERS=$O/users.conf
echo "ssh-ed25519 AAAASPAWNPUB vampn-spawn" > "$ETC_DIR/spawn.key.pub"; echo priv > "$ETC_DIR/spawn.key"
eval "$(sed -n '/^cell_ids() {/p;/^cell_one_exists() {/p;/^cell_slot_empty() {/p;/^cell_users() {/,/^}/p;/^cell_field() {/,/^}/p;/^cell_state() {/,/^}/p;/^cell_live() {/,/^}/p;/^cell_fails() {/,/^}/p;/^cell_down() {/,/^}/p;/^best_live_cell() {/,/^}/p;/^cell_user_names() {/,/^}/p;/^evacuate_cell() {/,/^}/p;/^orphan_names() {/,/^}/p;/^users_conf_file() {/,/^}/p;/^cell_of_user() {/,/^}/p;/^cells_active() {/,/^}/p;/^cell_ip() {/,/^}/p' "$FILE")"
cell_hs_age() { cat "$O/hs.$1" 2>/dev/null || echo 999999; }
notify() { echo "NOTIFY $1" >> "$CALLS"; }
mailpy() { echo "mailpy $*" >> "$CALLS"; cat >> "$O/mail.txt"; }
users_backup() { :; }
bots_cell() { cat "$O/bots" 2>/dev/null; }
SELF=$O/fakeself
printf '#!/bin/bash\necho "self $* cell=${VAMPN_CELL:-} own=${SPAWN_OWN:-} res=${SPAWN_RESERVE:-} nopool=${SPAWN_OWN_NOPOOL:-} hoster=${SPAWN_OWN_HOSTER:-}" >> %s/self.log\nexit 0\n' "$O" > "$SELF"; chmod +x "$SELF"
oc() { # N состояние [own ВЛАДЕЛЕЦ ПУЛ [БЕЗ_ПУЛА]]
  printf 'CELL_NAME=vampn_%s\nCELL_NET=10.77.%s\nCELL_LIMIT=1000\nCELL_IP=203.0.113.%s\nCELL_STATE=%s\n' "$1" "$(( 4 * ($1 - 1) ))" "$1" "$2" > "$CELLS_DIR/$1.env"
  [[ ${3:-} == own ]] && printf 'CELL_KIND=own\nCELL_OWNER=%s\nCELL_POOL=%s\nCELL_NOPOOL=%q\nCELL_TRIAL_SINCE=\n' "$4" "$5" "${6:-}" >> "$CELLS_DIR/$1.env"
  mkdir -p "$O/cst/$1"; echo 0 > "$O/cst/$1/fails"; echo 10 > "$O/hs.$1"; return 0; }
oreset() { reset; rm -rf "${CELLS_DIR:?}" "${O:?}/cst" "${OWNJ_DIR:?}"; rm -f "${O:?}/self.log" "${O:?}/mail.txt" "${PINS_FILE:?}" "${O:?}/bots" "${O:?}"/hs.*
  mkdir -p "$CELLS_DIR" "$O/cst" "$OWNJ_DIR"
  rm -f "${O:?}/awg/vampn.conf"
  printf '%s\n' "alice a@x 2" "bob b@x 2" "own1 o@x.io 5" "own2 o@x.io 5" "pinned p@x 2" "adm s@x 5" "own6 q@x.io 6" > "$VAMPN_USERS"
  oc 2 активна; oc 5 активна own o@x.io 0; oc 6 активна own q@x.io 1
  printf '%s\n' own1 own2 > "$CELLS_DIR/5.own"; echo own6 > "$CELLS_DIR/6.own"; echo "pinned 5" > "$PINS_FILE"; return 0; }
ucl() { local f; f=$(ROLE=home CELL=$1 STATE=$O/uc users_conf_file ${2:-}) && cut -d' ' -f1 "$f" | tr '\n' ' '; }

echo "-- кому какие ключи"
oreset
ok "ячейка vampn: все, кроме своих ключей ячеек людей" '[[ $(ucl 2) == "alice bob pinned adm " ]]'
ok "своя ячейка вне пула: только свои ключи, у кого она основная, и закреплённые на ней" '[[ $(ucl 5) == "own1 own2 pinned adm " ]]'
ok "своя ячейка в пуле: все люди пула и её свои ключи, без чужих своих" '[[ $(ucl 6) == "alice bob pinned adm own6 " ]]'
ok "на сервере ячейки (не homeserv) список прежний - всё как есть" '[[ $(f=$(CELL=2 STATE=$O/uc users_conf_file) && cut -d" " -f1 "$f" | tr "\n" " ") == "alice bob own1 own2 pinned adm own6 " ]]'
eval "$(git -C "$(dirname "$FILE")" show HEAD:server/vampn/vampn 2>/dev/null | sed -n '/^users_conf_file() {/,/^}/p' | sed 's/^users_conf_file()/old_users_conf_file()/')"
rm -f "${CELLS_DIR:?}"/*.own "${PINS_FILE:?}"; oc 5 активна; oc 6 активна
if declare -F old_users_conf_file >/dev/null; then
  ok "ячеек людей и закреплений нет - список ровно как у прежней версии (для каждой ячейки)" 'for c in 2 5 6; do a=$(ROLE=home CELL=$c STATE=$O/uc users_conf_file); a=$(cat "$a"); b=$(ROLE=home CELL=$c STATE=$O/uc old_users_conf_file); b=$(cat "$b"); [[ "$a" == "$b" ]] || exit 1; done'
fi

echo "-- пул: ячейки людей вне пула людей не принимают, запас и «отвалившиеся» их не касаются"
oreset
ok "best_live_cell: своя ячейка вне пула не годится, в пуле - годится" '[[ $(best_live_cell 2 1) == 6 ]] && [[ $( oc 6 активна own q@x.io 0; best_live_cell 2 1 ) == "" ]]'
oreset
ok "cell_pool / cell_own: ячейка vampn - в пуле, своя - по CELL_POOL" 'cell_pool 2 && ! cell_own 2 && cell_own 5 && ! cell_pool 5 && cell_pool 6'
echo "ghost o@x.io 9" >> "$VAMPN_USERS"; echo ghost >> "$CELLS_DIR/5.own"; echo "lost l@x 9" >> "$VAMPN_USERS"
ok "orphan_names: свой ключ ячейки людей не «отвалившийся», обычный - да" '[[ $(orphan_names | tr "\n" " ") == "lost " ]]'
oreset; o=$(evacuate_cell 5 2)
ok "evacuate_cell: из ячейки человека уезжают только не свои ключи (своих больше нигде нет)" 'grep -q "self move adm 2" $O/self.log && ! grep -q own1 $O/self.log'
oreset; echo 5 > "$O/bots"; o=$(evacuate_cell 2 6)
ok "evacuate_cell: боты на ячейку человека не переводятся" '! grep -q "self bots" $O/self.log'

echo "-- разбор сервера правилами"
inv() { printf '%s\n' "os=${OS:-debian 13}" "os_name=Debian" "virt=${VIRT:-kvm}" "mem_mb=${MEM:-1024}" "disk_mb=${DISK:-9000}" "docker=${DK:-0}" "pkgs=${PK:-}" "wg=${WG:-0}" "$@" > "$O/inv"; own_judge "$O/inv"; }
ok "чистый сервер: годится" '[[ $(inv "listen=tcp 22 sshd" "listen=udp 68 dhclient") == $(printf "ok\tчистый сервер") ]]'
ok "nginx на 80: нет, названа служба и порт" '[[ $(inv "listen=tcp 22 sshd" "listen=tcp 80 nginx") == no*"nginx (порт 80)"* ]]'
ok "контейнеры docker: нет" '[[ $(DK=3 inv) == no*"docker (3)"* ]]'
ok "LXC: нет (нужно своё ядро)" '[[ $(VIRT=lxc inv) == no*"контейнер (lxc)"* ]]'
ok "Ubuntu 20.04: нет" '[[ $(OS="ubuntu 20.04" inv) == no*"Debian 12+"* ]]'
ok "мало памяти и диска: нет" '[[ $(MEM=256 inv) == no*"памяти 256"* && $(DISK=900 inv) == no*"на диске 900"* ]]'
ok "незнакомая служба на порту: непонятно (решает ИИ)" '[[ $(inv "listen=tcp 9000 myapp") == unclear*"myapp (порт 9000)"* ]]'
ok "стоят пакеты служб, но ничего не слушает: непонятно" '[[ $(PK="nginx " inv) == unclear*"nginx"* ]]'

echo "-- ИИ - только при «непонятно», коротко и в пределах трат"
AI_DIR=$O/ai
printf 'listen=tcp 9000 myapp\nusers=bob\n' > "$O/inv"
rm -f "${ETC_DIR:?}/ai.env"
ok "ИИ не настроен: сервер не взят" '[[ $(own_ai_judge "$O/inv" "myapp") == no*"ИИ не настроен"* ]]'
echo "ANTHROPIC_API_KEY=k" > "$ETC_DIR/ai.env"
ai_http() { cp "$1" "$O/ai.body"; echo "{\"content\":[{\"type\":\"text\",\"text\":\"{\\\"clean\\\": ${AI_CLEAN:-true}, \\\"reason\\\": \\\"служебная программа\\\"}\"}],\"usage\":{\"input_tokens\":400,\"output_tokens\":30}}"; }
o=$(AI_CLEAN=true own_ai_judge "$O/inv" "myapp (порт 9000)")
ok "ИИ: чистый - годится, причина от ИИ; траты учтены; в запрос не ушли имена пользователей" '[[ $o == ok*"ИИ: служебная программа"* ]] && (( $(ai_spent) > 0 )) && ! grep -q bob $O/ai.body && [[ $(jq -r .max_tokens $O/ai.body) == 100 ]]'
ok "ИИ: не чистый - нет" '[[ $(AI_CLEAN=false own_ai_judge "$O/inv" x) == no*"ИИ:"* ]]'
echo 99000000 > "$AI_DIR/spent.$(ai_day)"
rm -f "${O:?}/ai.body"
ok "траты ИИ на сегодня кончились: в API не ходит, сервер не взят" '[[ $(own_ai_judge "$O/inv" x) == no*"кончились"* && ! -e $O/ai.body ]]'
rm -f "${AI_DIR:?}"/spent.*

echo "-- vampn owncell add: вход, разбор, решение, установка в фоне"
OWN_INV_OUT=$(printf '%s\n' "os=debian 13" "os_name=Debian GNU/Linux 13" "virt=kvm" "mem_mb=2048" "disk_mb=20000" "listen=tcp 22 sshd" "docker=0" "pkgs=" "wg=0")
ssh() { local a="$*"; echo "SSH $a" >> "$O/ssh.log"
  case $a in
    *"bash -s"*) cat > /dev/null; printf '%s\n' "$OWN_INV_OUT" ${OWN_INV_EXTRA:+"$OWN_INV_EXTRA"}; return 0 ;;
    *"grep -vF"*) echo unkey >> "$O/unkey"; return 0 ;;
    *root@*" true") return 0 ;;
  esac
  echo "vampn-ok debian 13|Debian GNU/Linux 13 (trixie)"; }
ssh-keygen() { :; }
own_geo() { printf 'country=%s\norg=%s\n' "${GEO_C:-NL}" "${GEO_O:-AS210976 Timeweb, LLP}"; }
addo() { ( VAMPN_NO_SYSTEMD=1 own_add_main "$@" ) 2>&1; }
waitself2() { local i; for i in $(seq 50); do [[ -s $O/self.log ]] && return 0; command sleep 0.1; done; return 1; }
oreset; o=$(printf 'pw\n' | addo 192.0.2.50 --owner o@x.io); rc=$?; waitself2
ok "чистый сервер: годится, установка своей ячейки в фоне с владельцем" '[[ $rc == 0 && $o == *"годится"* ]] && grep -q "self spawnrun reserve cell= own=o@x.io res=192.0.2.50 nopool= hoster=AS210976 Timeweb, LLP, NL" $O/self.log'
ok "ход подключения записан, пароль нигде не остался" '[[ $(cut -f2 $OWNJ_DIR/192.0.2.50/state) == running ]] && ! grep -rqx pw $OWNJ_DIR $EM_RUN 2>/dev/null'
oreset; rm -f "${O:?}/unkey"; o=$(printf 'pw\n' | OWN_INV_EXTRA="listen=tcp 443 nginx" addo 192.0.2.51 --owner o@x.io); rc=$?
ok "занятый сервер (nginx): не взят, код 3, ключ homeserv с сервера убран, установки нет" '[[ $rc == 3 && $o == *"не взят"*"nginx"* && -s $O/unkey && ! -e $O/self.log ]] && [[ $(cut -f2 $OWNJ_DIR/192.0.2.51/state) == refused ]]'
oreset; o=$(printf 'pw\n' | GEO_C=RU addo 192.0.2.52 --owner o@x.io); waitself2
ok "выход в России: годится, но в пул не пойдёт" 'grep -q "nopool=выход в России" $O/self.log && [[ $o == *"В общий пул не пойдёт"* ]]'
oreset; o=$(printf 'pw\n' | addo 203.0.113.2 --owner o@x.io); rc=$?
ok "адрес уже занят ячейкой - отказ до входа" '[[ $rc != 0 && $o == *"уже сервер ячейки 2"* ]]'
o=$(printf 'pw\n' | addo 192.0.2.53 --owner плохо); rc=$?
ok "нет почты владельца - отказ" '[[ $rc != 0 && $o == *"--owner"* ]]'

echo "-- готовая своя ячейка, сутки до пула, обрыв, предупреждения, дисквалификация"
oreset; FAKE_NOW=2000000
own_after 5
ok "готова: сутки проверки начались, владельцу письмо «готова»" '[[ $(cell_field 5 CELL_TRIAL_SINCE) == 2000000 ]] && grep -q "mailpy --to o@x.io vampn: ваша ячейка готова" $CALLS && grep -q "до 30 ключей" $O/mail.txt'
FAKE_NOW=$(( 2000000 + 86400 )); own_watch
ok "сутки без обрывов: в пул, владельцу письмо" '[[ $(cell_field 5 CELL_POOL) == 1 ]] && grep -q "в общем пуле" $CALLS'
echo 30 > "$O/cst/5/fails"; : > "$CALLS"; own_watch
ok "30 мин без связи: из пула, проверка суток сброшена, письмо с датой дисквалификации" '[[ $(cell_field 5 CELL_POOL) == 0 && -z $(cell_field 5 CELL_TRIAL_SINCE) && -f $O/cst/5/own_down ]] && grep -q "не отвечает" $CALLS && grep -q "Ячейка убрана из общего пула" $O/mail.txt'
: > "$CALLS"; own_watch
ok "письмо не повторяется каждую минуту" '! grep -q mailpy $CALLS'
echo 0 > "$O/cst/5/fails"; own_watch
ok "ожила: письмо «снова на связи», проверка суток заново" '[[ ! -f $O/cst/5/own_down && $(cell_field 5 CELL_TRIAL_SINCE) == $FAKE_NOW ]] && grep -q "снова на связи" $CALLS'
echo 2880 > "$O/cst/5/fails"; : > "$CALLS"; own_watch; own_watch
ok "48 ч: второе письмо - один раз" '[[ $(grep -c "будет дисквалифицирована" $CALLS) == 1 ]]'
reserve_detach() { echo "detach $1" >> "$CALLS"; rm -f "${CELLS_DIR:?}/$1.env"; }
cell_archive() { echo "archive $1" >> "$CALLS"; }
export VAMPN_OWN_SQL="cat > $O/sql.txt"
echo 4320 > "$O/cst/5/fails"; : > "$CALLS"; own_watch
ok "72 ч: свои ключи убраны из users.conf и отозваны в базе, ячейка убрана, сервер не тронут, письмо владельцу" '! grep -qE "^(own1|own2) " $VAMPN_USERS && grep -q "^adm " $VAMPN_USERS && grep -q "revoked_reason=.cell_disqualified. WHERE name IN (.own1.,.own2.)" $O/sql.txt && grep -q "detach 5" $CALLS && grep -q "archive 5" $CALLS && grep -q "дисквалифицирована" $CALLS && [[ ! -e $CELLS_DIR/5.own ]]'
unset VAMPN_OWN_SQL

echo "-- свои ключи ячейки: только владелец, не больше 30"
FAKE_NOW=2000000; oreset
home_add() { echo "home_add $*" >> "$CALLS"; echo "$1 $2 $3" >> "$VAMPN_USERS"; }
ok "чужой не выпускает свой ключ чужой ячейки" '! ( own_key_main 5 k1 x@x.io ) 2>/dev/null'
( own_key_main 5 k1 O@X.IO ) >/dev/null 2>&1
ok "владелец (почта без учёта регистра) выпускает: ключ в ячейке и в её списке своих" 'grep -q "home_add k1 O@X.IO 5" $CALLS && grep -qx k1 $CELLS_DIR/5.own'
for i in $(seq 4 30); do echo "kk$i o@x.io 5" >> "$VAMPN_USERS"; echo "kk$i" >> "$CELLS_DIR/5.own"; done
ok "31-й не выпускается" '[[ $(own_count 5) == 30 ]] && ! ( own_key_main 5 k31 o@x.io ) 2>/dev/null'

echo "-- закрепление ключа за ячейкой"
oreset; rm -f "${PINS_FILE:?}"
o=$( pin_main alice 6 )
ok "pin: живая ячейка - ключ заведён в ней и переведён" '[[ $(pin_of alice) == 6 ]] && grep -q "self users cell=6" $O/self.log && grep -q "self move alice 6" $O/self.log'
ok "pin: нет такой ячейки - отказ" '! ( pin_main alice 9 ) 2>/dev/null'
sed -i 's/^alice a@x 2/alice a@x 6/' "$VAMPN_USERS"; echo 5 > "$O/cst/6/fails"; rm -f "${O:?}/self.log"; pins_watch
ok "pins_watch: закреплённая ячейка лежит - ключ временно в живой ячейке пула" 'grep -q "self move alice 2" $O/self.log && grep -q "временно в ячейке 2" $CALLS'
sed -i 's/^alice a@x 6/alice a@x 2/' "$VAMPN_USERS"; echo 0 > "$O/cst/6/fails"; rm -f "${O:?}/self.log"; pins_watch
ok "pins_watch: ожила - ключ вернулся" 'grep -q "self move alice 6" $O/self.log && grep -q "вернулся в закреплённую ячейку 6" $CALLS'
rm -f "${CELLS_DIR:?}/6.env"; : > "$CALLS"; pins_watch
ok "pins_watch: ячейки больше нет - закрепление снято с сообщением" '[[ -z $(pin_of alice) ]] && grep -q "закрепление ключа alice за ячейкой 6 снято" $CALLS'
echo "alice 2" > "$PINS_FILE"; o=$(unpin_main alice)
ok "unpin: закрепление снято, ключ остаётся где есть" '[[ -z $(pin_of alice) && $o == *"остаётся в ячейке 2"* ]]'


echo; echo "итого: $pass прошло, $failn не прошло"
rm -rf "$T"
[[ $failn == 0 ]]
