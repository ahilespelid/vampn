# Страны серверов: выкладка на homeserv

Приложение показывает выбор страны с флагом. Для этого сервер добавляет к каждой ячейке в `confs` поле `country`
(`NL`, `DE`, не узнали - `null`). Старые приложения лишнее поле не замечают.

Ветка `server-countries` - это код, который сейчас на бою (`30874e9`, сверен по файлам 26.12.2026), и только эта правка.
Миграций нет, `.env` и `docker-compose.yml` менять не нужно, скрипт `vampn` на хосте тот же. «Ячеек людей», входа по паролю
и новой админки здесь нет.

Меняются три файла:
- `app/Services/Countries.php` (новый)
- `app/Http/Controllers/Api/KeysController.php`
- `config/vampn.php`

## Поставить
Из копии репозитория на homeserv, под root:

```bash
git fetch origin server-countries
F="app/Services/Countries.php app/Http/Controllers/Api/KeysController.php config/vampn.php"

# на бою всё ещё 30874e9? Обе строки должны сказать «OK»; иначе остановиться
for f in app/Http/Controllers/Api/KeysController.php config/vampn.php; do
  git show 30874e9:server/backend/$f | cmp - /var/www/vampn/backend/$f && echo "OK $f"
done

# запасные копии
docker tag vampn:image vampn:before-countries
tar -czf /root/vampn-before-countries.tgz -C /var/www/vampn/backend app/Http/Controllers/Api/KeysController.php config/vampn.php

# код, образ, перезапуск
git archive origin/server-countries:server/backend $F | tar -x -C /var/www/vampn/backend
cd /var/www/vampn && docker compose build vampn && docker compose up -d --no-deps vampn
```

## Проверить
1. `docker exec vampn curl -fsS http://127.0.0.1:8000/health`
2. Приложение 0.2.2.23: включается VPN, в списке стран видны флаги.

## Если страна неверная или пустая
Страна берётся по адресу ячейки с ipinfo.io: туда уходит только IP сервера, ответ хранится 30 дней, неудача - 10 минут.
Поправить вручную - строка в `/var/www/vampn/backend/.env`, номер ячейки и две буквы страны:

```
CELL_COUNTRIES="3:NL,4:DE"
```

и `docker compose up -d --no-deps vampn`. Пустой `COUNTRY_URL=` выключает запросы к ipinfo.io совсем.

## Вернуть как было
```bash
docker tag vampn:before-countries vampn:image
tar -xzf /root/vampn-before-countries.tgz -C /var/www/vampn/backend
rm /var/www/vampn/backend/app/Services/Countries.php
cd /var/www/vampn && docker compose up -d --no-deps vampn
```

Эта же правка сохранена и в `design-neo` (в GitHub появится со следующей отправкой той ветки): при большой выкладке страны не потеряются.
