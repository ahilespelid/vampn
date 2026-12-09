#!/bin/bash
# Выкатка подписки на homeserv (запускать от root после того, как новый код API уже лежит в /var/www/vampn/api).
# 1) копия базы, 2) миграция (повторяемая), 3) каталог чеков, 4) sudoers с «vampn del», 5) таймер сроков, 6) перезапуск API.
# Ничего не удаляет; при ошибке останавливается.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
DB_CONTAINER=${DB_CONTAINER:-vampn_percona}
BK=/srv/backups/current/vampn-db-before-subscription-$(date +%Y%m%d-%H%M%S).sql.gz

echo "== 1. копия базы: $BK"
mkdir -p "$(dirname "$BK")"
docker exec "$DB_CONTAINER" sh -c 'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines vampn' | gzip > "$BK"
[ -s "$BK" ] || { echo "копия пустая, стоп"; exit 1; }

echo "== 2. миграция"
docker exec -i "$DB_CONTAINER" sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" vampn' < "$HERE/migrate-2026-12-subscription.sql"

echo "== 3. каталог чеков"
install -d -o vampn -g vampn -m 700 /var/lib/vampn-api /var/lib/vampn-api/receipts

echo "== 4. sudoers"
visudo -cf "$HERE/vampn-api.sudoers"
cp -a /etc/sudoers.d/vampn-api "/etc/sudoers.d/.vampn-api.before-subscription" 2>/dev/null || true
install -o root -g root -m 440 "$HERE/vampn-api.sudoers" /etc/sudoers.d/vampn-api
visudo -c >/dev/null

echo "== 5. таймер сроков подписки"
install -m 644 "$HERE/vampn-subs.service" /etc/systemd/system/vampn-subs.service
install -m 644 "$HERE/vampn-subs.timer" /etc/systemd/system/vampn-subs.timer
systemctl daemon-reload
systemctl enable --now vampn-subs.timer

echo "== 6. перезапуск API"
systemctl restart vampn-api
sleep 3
systemctl is-active vampn-api
curl -s -m 5 https://vamp.new.litewms.ru/v1/plans; echo
echo "готово"
