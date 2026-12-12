# vampn backend (Laravel + Octane на FrankenPHP)

Новый серверный бэкенд приложения vampn вместо `server/api` (FastAPI). Адреса и ответы API те же (`/health`, `/v1/...`),
база та же (`vampn` в `vampn_percona`), поэтому приложение работает с ним без изменений. Добавлено:

- **Журнал заданий** (таблица `jobs`). Бэкенд работает в контейнере и сам `vampn` не запускает: каждая команда
  (status, link, rotate, add, ...) пишется заданием, исполнитель на хосте `vampn jobs run` (служба `vampn-jobs`,
  код `server/jobs/vampn-jobs.py`, встроен в скрипт vampn) проверяет её по тому же белому списку, что был в sudoers
  прежнего API, выполняет и пишет вывод. API ждёт итог (опрос базы раз в 200 мс). Секреты для stdin (токен кабинета,
  пароль root аварийного сервера) в базу не попадают: файл `JOBS_DIR/ID.in`, исполнитель читает и удаляет.
  Файл `JOBS_DIR/wake` будит исполнителя сразу.
- **Голоса** (таблицы `vote_rounds`, `votes`). Обычный пользователь не меняет IP, не перезагружает сервер и не
  включает аварийный: нажатие записывается как просьба по ячейке его ключа. Процент = разные люди, нажавшие
  за это действие, от активных на ячейке за сутки (по `key_stats`). Дошло до порога (`VOTE_ALERT_PERCENT`, 20%) -
  уведомление суперадмину в приложении, push и Telegram (`tg notify alerts` через журнал заданий). Решает
  суперадмин: «выполнить» ставит задание (rotate/reboot для ячейки, emergency on), «отклонить» - нет.
- **Тест VPN** (таблица `vpn_tests`, `POST /v1/tests`): результаты проверки из приложения, подробно.
- **Веб-админка** `/admin` (Filament 5): вход по коду на почту только для суперадмина; голоса с критической массой,
  журнал заданий с выводом, тесты VPN, пользователи, заказы с чеками.

## Код
- `app/Support` - правила без базы: белый список команд (`VampnArgs`), ключи и передача (`KeyPool`), подписка (`Subs`),
  разбор вывода vampn (`Cells`, `EmergencyParse`), почта/имена/токены (`Security`), время (`Time`, всё в UTC).
- `app/Services` - `Store` (те же SQL, что в прежнем API), `AuthService`, `Vampn` (журнал заданий), `Votes`,
  `Subscriptions`, `Orders`, `Core` (общие правила обработчиков), `Mailer`, `Push` (Expo, по умолчанию выключен).
- `app/Http/Controllers/Api` - обработчики, `routes/api.php` - адреса.
- `app/Filament` - админка; оформление `resources/views/filament/*.blade.php`, рисунки `public/vampn/*.svg`.
- `database/migrations` - прежние таблицы (CREATE TABLE IF NOT EXISTS, в бою ничего не меняет) и новые.

## Проверки
`php artisan test` на MySQL/MariaDB (адрес в `phpunit.xml`, по умолчанию 127.0.0.1:3399, база `vampn_lara`).
Исполнитель заданий: `python3 ../jobs/test_jobs.py` (нужна таблица `jobs`), белый список: `vampn jobs selftest`.

## Запуск на homeserv (после подтверждения каждого шага)
Каталог `/var/www/vampn/backend`, сервис `vampn` в `/var/www/vampn/docker-compose.yml` (в репо `server/docker-compose.yml`,
рядом с `vampn_percona`), образ `vampn:image`, сеть проекта `vampn_net` (к ней подключается и `caddy`: `reverse_proxy vampn:8000`),
секреты в `backend/.env` (образец `.env.example`), каталоги хоста `/var/lib/vampn/jobs` и `/var/lib/vampn-api/receipts`. Миграции: `docker exec vampn php artisan migrate --force`.
Подписки раз в день: `docker exec vampn php artisan vampn:subscriptions` (вместо `python3 -m vampn_api.subscriptions`).
