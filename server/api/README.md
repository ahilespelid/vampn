# vampn API

Сервис для мобильного приложения vampn: вход по коду на почту, роли, ключи, уведомления, управление VPN.
Работает на homeserv рядом с базой `vampn` (Percona) и запускает команды `/usr/local/sbin/vampn`.
Существующий агент `server/vampn_server.py` не затрагивается.

## Как это устроено

- **Вход.** `POST /v1/auth/request {email}` всегда отвечает `200`, письмо с 4-значным кодом уходит только известной почте.
  `POST /v1/auth/verify {email, code, device?}` выдаёт токен сессии (30 дней). Код живёт 10 минут, 6 попыток, затем блокировка почты на час.
  Не более 3 кодов в час на почту (в том числе на неизвестную, чтобы нельзя было узнать, есть ли почта). Отдельный лимит по IP.
- **Почта = учётки.** Под одной почтой может быть несколько имён (`mio`, `andrey`): после входа доступны ключи всех активных имён с этой почтой.
- **Роли.** `admin` (суперадмин): список и добавление пользователей, `rotate --force`, выбор кабинета (`rotate` на выбранном кабинете, `use`), управление ячейками, переносом и спасением пользователей, усыновлением серверов (см. таблицу ниже),
  `emergency on/off`, подключение, проба и отключение аварийного сервера, история всех ключей. `user`: статус, `rotate` на активном кабинете, `reboot`, свои ключи и уведомления.
- **Ключи.** Новый ключ рассылает сам `vampn` на почту. При отправке каждого письма с ключом (смена IP, перевыпуск, новый пользователь,
  повтор) `vampn` сам записывает выдачу (`keys`) и уведомление (`notifications`: почта, push, доставлено, прочитано) в базу, см. `../vampn/README.md`.
  Перевыпуск из приложения (`POST /keys/{name}/reissue`) не создаёт второе: если уведомление уже есть (не старше 2 минут), берётся оно, и для него отправляется push.
  Сама ссылка `vpn://` в базе не хранится: приложение получает её запросом `POST /v1/keys/{name}/link`.
- **Пользователи.** Источник правды для приложения: таблица `users`. Команда `vampn users sync --apply` на homeserv (запускает её таймер `vampn-users-sync.timer`) раз в минуту синхронизирует её с
  `/etc/vampn/users.conf` в обе стороны; отозванные не удаляются, а помечаются (`active=0`, `revoked_at`, история в `user_events`).
- **Команды `vampn`.** Только фиксированный список (`commands.py`), имена, номера ячеек, пороги в часах и IP проверяются строго; на хосте дополнительно ограничивает sudoers (для действий над одной ячейкой в нём же `Defaults:vampn env_keep += "VAMPN_CELL"`). `--force` у `celldel`, `cellswap`, `rescue` API не передаёт никогда.

## Эндпоинты (префикс `/v1`)

| Метод и путь | Доступ | Что делает |
|---|---|---|
| `POST /auth/request`, `POST /auth/verify` | все | вход по коду |
| `POST /auth/logout`, `GET /me`, `POST /devices` | вошедшие | сессия, учётки, push-токен |
| `GET /status`, `GET /server`, `GET /stats` | вошедшие | статус сторожа/сервера VPN, метрики |
| `GET /stats/keys`, `GET /stats/keys/{name}` | свои ключи (admin все, в том числе удалённые) | статистика по ключам: МБ за сутки/неделю/месяц и всего, подключения, IP клиента и сервера, события; данные пишет `../metrics` |
| `POST /control/rotate {force?, server?}`, `POST /control/reboot` | вошедшие (`force` и `server` только admin) | смена IP (`server`: 1 основной, 2 запасной кабинет хостинга; без него активный), перезагрузка |
| `POST /control/use {server}` | admin | перевести туннель на кабинет 1 или 2 (`vampn use`): IP не меняется, ключи не рассылаются |
| `POST /control/emergency` | `status` всем (обычному пользователю только первая строка: включён или выключен), `on/off` admin | аварийный канал: включить и выключить (при включении всем пользователям уходят письма) |
| `GET /admin/emergency` | admin | состояние аварийного сервера (`vampn emergency status --json`): подключён ли, адрес, порт ssh, система, файрвол, включён ли аварийный режим, свежий ли на нём скрипт, ход задачи подключения или пробы, последняя проба. Нужен `vampn` с командой `emergency add` на homeserv, иначе `502` с подсказкой `vampn deploy` |
| `POST /admin/emergency {host, port?, secret}` | admin | подключить любой сервер (Debian 12/13, Ubuntu 22.04/24.04) по IPv4, порту ssh (по умолчанию 22) и паролю root или приватному ключу ssh без парольной фразы. Секрет уходит в `vampn` только через stdin, в журнал и argv не попадает; ключ проверяется по заголовку (`BEGIN ... PRIVATE KEY`, без парольной фразы). Не больше 5 подключений за 10 минут (`429`). Работа идёт в фоне, ход: `GET /admin/emergency`. Один аварийный сервер: новый заменяет прежний только после успешной пробы |
| `POST /admin/emergency/test` | admin | проба: на аварийном сервере включается VPN, homeserv ждёт рукопожатия (до минуты), VPN выключается; письма пользователям не шлются; в фоне |
| `DELETE /admin/emergency` | admin | отключить аварийный сервер от системы; на самом сервере ничего не удаляется, без него всё работает как прежде |
| `GET /keys`, `POST /keys/{name}/link\|resend\|reissue` | свои (admin любые) | ключи и история; `link` отдаёт ключ-токен `vpn://`, `.conf` для QR и `confs` - тот же ключ во всех живых ячейках для встроенного туннеля: `[{cell, ip, primary, name, conf}]` (основная первой; `name` - подпись ячейки, по ней человек выбирает ячейку в приложении; у старого vampn - `null`) |
| `POST /admin/keys/resendall`, `GET /admin/mail-status` | admin | разослать ключ всем заново; кому и когда ушёл ключ |
| `POST /admin/mail/test`, `POST /admin/mail/alert` | admin | проверка почты: `vampn mailtest` - письмо **только на почту самого суперадмина** (адрес берётся из сессии, из запроса - никогда); `vampn alert test` - письмо-тревога на адрес тревог vampn с фиксированным текстом. Каждая проверка - не чаще раза в минуту (иначе 429) |
| `GET /notifications`, `POST /notifications/{id}/delivered\|read` | вошедшие | уведомления |
| `GET /notifications/stream` | вошедшие | живой поток уведомлений (SSE), см. ниже |
| `GET /admin/users`, `GET /admin/events`, `PATCH /admin/users/{name}` | admin | пользователи и история |
| `POST /admin/users {name, email, role?, cell?}` | admin | новый пользователь. Без `cell` - только запись в базе (ячейку по умолчанию даст синхронизация). `cell: 1..30` - `vampn add ИМЯ ПОЧТА N`: строка `ИМЯ ПОЧТА N` попадает в users.conf, пользователь создаётся прямо в ячейке N, ключ уходит на почту; `cell: 0` - в самую свободную готовую ячейку. Если `vampn add` не удался, в базе пользователя нет |
| `GET /admin/cells` | admin | ячейки (серверы): номер, имя, IP, пользователей/лимит, рукопожатие, состояние (`vampn cells`) |
| `GET /admin/hosting/accounts`, `POST /admin/hosting/accounts {name, token}`, `POST /admin/hosting/accounts/{name}/default`, `DELETE /admin/hosting/accounts/{name}` | admin | кабинеты хостинга (сейчас только Timeweb). Токен уходит в `vampn account add` только через stdin (ни в argv, ни в журнал, ни в ответ), хранится на homeserv (`/etc/vampn/accounts`, права 600). `main` и `spare` удалить нельзя |
| `POST /admin/spawn {account?}`, `GET /admin/spawn` | admin | арендовать сервер `vampn_N` (Timeweb, Амстердам, самый дешёвый тариф, Debian) и развернуть ячейку; идёт в фоне, ход: `state` queued/running/done/failed/none, `detail`, `log`. **Тратит деньги**, ограничений по сумме нет (так решено) |
| `POST /admin/cells/{n}/delete {confirm: true}` | admin | `vampn celldel n --yes` (n = 2..30): убрать ячейку насовсем. Её люди сами переезжают в самую свободную живую ячейку (ключ этой ячейки у них уже есть - он становится основным и уходит на почту), боты Telegram - туда же, архив данных остаётся на homeserv, сервер у хостинга удаляется. Если переехать некуда, vampn откажет (502) и ячейка останется |
| `POST /admin/cells/{n}/name {name}` | admin | `vampn cellname n ИМЯ` (n = 2..30): новая подпись ячейки - в `GET /admin/cells`, админках и в выборе ячейки у ключа. Имя: латиница, цифры, `_ . -`, до 32 знаков, не с дефиса, не занятое другой ячейкой (иначе 400/502). Ответ `{ok, text, name}` |
| `POST /admin/cells/{n}/test` | admin | `vampn celltest n --json` (n = 1..30): проверить ячейку целиком - доходит ли адрес сервера с homeserv, туннель homeserv, сам VPN (временный ключ в ячейке и временный туннель с homeserv: адрес выхода, открывается ли страница), кто из людей на связи, свежий ли скрипт. Ждёт до конца (обычно 10-30 с, в худшем случае около 2 мин). Ответ: `{cell, name, ip, ok, ts, checks: [{id: address\|tunnel\|vpn\|users\|script\|cell, label, ok: true\|false\|null, text}], exit_ip, handshake_s, page_ms, users: {total, online, day}}`; `ok` у проверки `null` - для сведения, итог `ok` решают туннель и VPN |
| `GET /admin/cells/{n}/status` | admin | `vampn status` для ячейки n (1..30): сервер ячейки, лимит новых IP, журнал. Для одной ячейки API запускает vampn с `VAMPN_CELL=n` (sudoers сохраняет её: `env_keep`) |
| `POST /admin/cells/{n}/rotate {force?}`, `POST /admin/cells/{n}/reboot {hard?}` | admin | сменить IP / перезагрузить сервер ячейки n. Выбор кабинета основной/запасной (Zebra) есть только у ячейки 1: `POST /control/rotate {server}` |
| `POST /admin/cells/{n}/users`, `.../mirror` | admin | применить список пользователей из `users.conf` на сервере ячейки / обновить на homeserv копию ключей. `n = 0` - во всех ячейках |
| `POST /admin/cells/{n}/sync`, `.../resendall` | admin | сверить адрес туннеля с адресом сервера / повторно разослать ключи пользователям ячейки |
| `POST /admin/cells/{n}/mailkey` | admin | `vampn mailkey n` (n = 2..30): ключ почты сервера ячейки (лечит `relay failed ... Permission denied`) |
| `POST /admin/cells/{n}/swap/abort` | admin | `vampn cellswapabort n`: остановить идущую замену сервера и вернуть прежний |
| `POST /admin/cells/{n}/resume` | admin | `vampn spawnresume n` (n = 2..30): продолжить развёртывание, если аренда упала, а сервер остался; в фоне, ход: `GET /admin/spawn` |
| `GET /admin/cells/users` | admin | кто в какой ячейке (`vampn list`): имя, ячейка, IP, почта, последнее подключение; часть ячеек могла не ответить, строки из `users.conf` показаны всё равно |
| `POST /admin/cells/move {names[], cell, confirm: true}` | admin | `vampn move ИМЕНА N`: перенести пользователей в ячейку N; им уйдут новые ключи, старые перестанут работать |
| `POST /admin/cells/rescue {cell, hours?, dry?, confirm?}` | admin | `vampn rescue N`: отвалившихся из всех ячеек (нет рукопожатия дольше `hours`, по умолчанию 1 ч) перенести в ячейку N. **`dry` по умолчанию `true`**: только показывает, кого перенесли бы; по-настоящему - `dry: false` и `confirm: true` |
| `POST /admin/cells/adopt {ip, rescue?, hours?, confirm: true}` | admin | `vampn adopt IP`: сервер, поднятый `vampn init`, становится ячейкой (в фоне, ход: `GET /admin/spawn`); только публичный IPv4; `rescue: false` - без переноса людей |
| `POST /admin/deploy`, `GET /admin/snapshot` | admin | `vampn deploy`: свежий скрипт на аварийный и активный VPN-серверы; `vampn snapshot`: настройки VPN-сервера без ключей (только чтение) |

Ошибки: JSON `{"error": "...", "message": "..."}`; блокировка: `429` и заголовок `Retry-After`.

## Живые уведомления (SSE)

`GET /v1/notifications/stream` с заголовком `Authorization: Bearer ...` отдаёт `text/event-stream`. Открытое приложение держит одно такое
соединение и по событию `changed` сразу перечитывает `GET /v1/notifications`; без потока оно опрашивает раз в 15 секунд.

| Событие | Когда | Что делает клиент |
|---|---|---|
| `retry: 3000` | в начале | переподключение через 3 с |
| `ready` | поток открыт | считает связь рабочей |
| `changed` | уведомление появилось или у него заполнилась отметка (почта, push, доставлено, прочитано) | перечитывает список |
| `: ping` | раз в 15 с без изменений | ничего (держит соединение живым) |
| `unauthorized` | сессия закончилась или доступ отозван | выходит из сессии |
| `bye` | плановое закрытие (по умолчанию через 30 минут) | переподключается |
| `error` | сбой на сервере (например, недоступна база) | переподключается с задержкой |

Поток не ждёт сигналов от API: уведомления пишет и внешний процесс (почтовая часть `vampn` при отправке ключа), поэтому раз в 3 секунды сервер
сверяет «подпись» уведомлений пользователя (один запрос `COUNT/MAX` к `notifications` на каждое открытое соединение) и при отличии шлёт `changed`.
Сессия перепроверяется раз в 30 секунд. Запросы к базе идут в пуле потоков и не блокируют остальные ответы.

Настройки (необязательные, в `api.env`): `STREAM_POLL_SECONDS=3`, `STREAM_HEARTBEAT_SECONDS=15`, `STREAM_RECHECK_SECONDS=30`, `STREAM_MAX_SECONDS=1800`.
Прокси не должен копить ответ: ответ идёт с `Cache-Control: no-cache` и `X-Accel-Buffering: no`, Caddy сбрасывает `text/event-stream` без буфера,
отдельной настройки сайта не требуется. Для nginx добавьте `proxy_buffering off` на этот путь.

## Запуск и тесты

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/pytest -q                       # тесты на фейках, без базы
VAMPN_TEST_DB=127.0.0.1:3399:vampn:pass:vampn_test .venv/bin/pytest -q   # + интеграционные (очищает тестовую базу!)
```

Боевой запуск (файлы в `deploy/`, так стоит на homeserv): пользователь `vampn`, окружение `/etc/vampn-api/api.env` (см. `.env.example`),
служба `vampn-api.service`, правило `/etc/sudoers.d/vampn-api`, сайт `vamp.new.litewms.ru` в Caddy.
`deploy/install.sh` ставит всё одним запуском от root (архив кода кладётся в `/root/vampn-api-src.tar`), секреты берёт из файлов на сервере.
Caddy работает в Docker, поэтому API слушает адрес шлюза сети `litewms_net`, а не 127.0.0.1. `deploy/caddy-dns-fix.sh` чинил DNS в контейнере Caddy (без него не выпускались сертификаты).
Сборщик метрик для статистики: `../metrics`.

## Что ещё не сделано

- Push через Firebase (Android) и APNs (iOS): сейчас `NullPush`; для iOS нужна подпись Apple Developer.
- Telegram-сообщение при блокировке входа (хук `on_lockout` уже есть).
