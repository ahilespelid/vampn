<?php

// Настройки vampn. Значения по умолчанию - как у прежнего API (server/api/vampn_api/config.py).

return [
    // в каком поясе веб-админка показывает время (в базе всё в UTC)
    'admin_tz' => env('ADMIN_TZ', 'Europe/Moscow'),

    // перец для хешей кодов входа: тот же, что API_SECRET прежнего API, иначе уже отправленные коды не подойдут
    'secret' => env('API_SECRET', ''),

    // код на почту: полчаса, потому что письма бывают медленными
    'code_ttl_seconds' => (int) env('CODE_TTL_SECONDS', 1800),
    'code_max_attempts' => (int) env('CODE_MAX_ATTEMPTS', 6),
    'lock_seconds' => (int) env('LOCK_SECONDS', 3600),
    'ip_fail_limit' => (int) env('IP_FAIL_LIMIT', 20),
    'session_days' => (int) env('SESSION_DAYS', 30),   // от последнего дня, когда приложением пользовались

    // вход по паролю: сколько неверных попыток за час до паузы - на почту с одного адреса, на почту со всех адресов, с одного адреса
    'password_fail_limit' => (int) env('PASSWORD_FAIL_LIMIT', 10),
    'password_mail_fail_limit' => (int) env('PASSWORD_MAIL_FAIL_LIMIT', 50),
    'password_ip_fail_limit' => (int) env('PASSWORD_IP_FAIL_LIMIT', 100),
    'password_lock_seconds' => (int) env('PASSWORD_LOCK_SECONDS', 900),
    'password_cost' => (int) env('BCRYPT_ROUNDS', 12),

    // поток уведомлений (SSE)
    'stream' => [
        'poll' => (float) env('STREAM_POLL_SECONDS', 3.0),
        'heartbeat' => (float) env('STREAM_HEARTBEAT_SECONDS', 15.0),
        'recheck' => (float) env('STREAM_RECHECK_SECONDS', 30.0),
        'max' => (float) env('STREAM_MAX_SECONDS', 1800.0),
    ],

    // скриншоты чеков времён оплаты переводом: новые не принимаются, старые открываются в админке
    'receipts_dir' => env('RECEIPTS_DIR', '/var/lib/vampn-api/receipts'),

    // оплата через Т-Банк. Терминал и пароль - из кабинета банка (Интернет-эквайринг, магазин, терминалы); без них оплата закрыта.
    'tbank' => [
        'terminal' => env('TBANK_TERMINAL', ''),
        'password' => env('TBANK_PASSWORD', ''),
        'url' => env('TBANK_URL', 'https://securepay.tinkoff.ru/v2'),
        'prefix' => env('TBANK_ORDER_PREFIX', 'vampn-'),       // номер заказа в банке: не должен повторяться в одном терминале
        // сертификат банка выдан российским центром (Минцифры), которого в системе нет: доверяем ему только здесь
        'ca' => env('TBANK_CA', resource_path('certs/russian-trusted-root.pem')),
        // подключена облачная касса - чек человеку отправит банк: usn_income, usn_income_outcome, patent, osn; пусто - без чека
        'taxation' => env('TBANK_TAXATION', ''),
        'tax' => env('TBANK_TAX', 'none'),
    ],

    // журнал заданий: команды vampn выполняет исполнитель на хосте (vampn jobs), API кладёт задание в таблицу jobs и ждёт ответа.
    // jobs_dir - общий с хостом каталог: файл wake будит исполнителя, ID.in - секрет для stdin команды (в базу секреты не пишутся).
    'jobs' => [
        'dir' => env('JOBS_DIR', '/var/lib/vampn/jobs'),
        'timeout' => (int) env('COMMAND_TIMEOUT', 180),
        'poll_ms' => (int) env('JOBS_POLL_MS', 200),
        'pickup_seconds' => (int) env('JOBS_PICKUP_SECONDS', 30),   // исполнитель не взял задание за это время - ошибка «исполнитель не отвечает»
    ],

    // голоса пользователей за действия с сервером (сменить IP, аварийный, перезагрузка)
    'votes' => [
        'window_minutes' => (int) env('VOTE_WINDOW_MINUTES', 15),     // сколько длится сбор голосов с первого нажатия
        'alert_percent' => (int) env('VOTE_ALERT_PERCENT', 20),       // критическая масса: доля голосовавших от активных на ячейке (выбрал пользователь)
        'active_hours' => (int) env('VOTE_ACTIVE_HOURS', 24),         // активные = подключались за последние N часов
        'press_pause_seconds' => (int) env('VOTE_PRESS_PAUSE', 20),   // повторное нажатие того же человека не чаще
    ],

    // уведомления админу в Telegram: исполнитель на хосте отправляет их через tgsend, заголовок «[IP · отправитель]»
    'telegram' => [
        'channel' => env('TG_CHANNEL', 'alerts'),
        'host_ip' => env('TG_HOST_IP', '195.170.195.92'),
        'sender' => env('TG_SENDER', 'vampn'),
    ],

    // «тестировать VPN»: сервисы для выбора на iPhone (и как запасной вариант на Android). Приложение меряет задержку
    // до каждого адреса (TCP-соединение на 443 и HTTPS-запрос) и скорость загрузки по url, если он задан.
    'test_services' => [
        ['id' => 'telegram', 'title' => 'Telegram', 'hosts' => ['api.telegram.org', 'web.telegram.org', 'core.telegram.org'], 'url' => 'https://telegram.org/img/t_logo.png'],
        ['id' => 'youtube', 'title' => 'YouTube', 'hosts' => ['www.youtube.com', 'i.ytimg.com', 'yt3.ggpht.com'], 'url' => 'https://i.ytimg.com/vi/aqz-KE-bpKQ/maxresdefault.jpg'],
        ['id' => 'instagram', 'title' => 'Instagram', 'hosts' => ['www.instagram.com', 'i.instagram.com', 'scontent.cdninstagram.com'], 'url' => null],
        ['id' => 'whatsapp', 'title' => 'WhatsApp', 'hosts' => ['web.whatsapp.com', 'mmg.whatsapp.net', 'g.whatsapp.net'], 'url' => null],
        ['id' => 'google', 'title' => 'Google', 'hosts' => ['www.google.com', 'www.gstatic.com', 'play.googleapis.com'], 'url' => 'https://www.gstatic.com/images/branding/product/2x/googleg_96dp.png'],
        ['id' => 'chatgpt', 'title' => 'ChatGPT', 'hosts' => ['chatgpt.com', 'api.openai.com', 'cdn.oaistatic.com'], 'url' => null],
        ['id' => 'discord', 'title' => 'Discord', 'hosts' => ['discord.com', 'gateway.discord.gg', 'cdn.discordapp.com'], 'url' => null],
        ['id' => 'web', 'title' => 'Сайты (общая проверка)', 'hosts' => ['www.cloudflare.com', 'www.wikipedia.org', 'github.com'], 'url' => 'https://speed.cloudflare.com/__down?bytes=5000000'],
    ],

    // подпись APK приложения (SHA-256 сертификата, через запятую - несколько) для App Links: /share/КОД открывает vampn.
    // Первая - до 1.1.7, вторая - с 4.0.0
    'android_cert_sha256' => env('ANDROID_CERT_SHA256', 'FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C,'
        .'FC:70:CA:E5:F2:B2:30:FA:3B:73:08:D2:77:E4:FA:91:B6:55:F2:C7:44:B1:BD:1D:DE:B0:34:18:0C:88:64:A2'),

    // выпуски приложений для автообновления: что выпущено всем, написано в release.json на сайте, рядом лежат установщики.
    // Сервер сверяет SHA-256 и раздаёт файл сам
    'releases' => [
        'url' => env('RELEASES_URL', 'https://vampn.ru/download'),
        'dir' => env('RELEASES_DIR', storage_path('app/releases')),
        'cache_seconds' => (int) env('RELEASES_CACHE_SECONDS', 600),
    ],

    // страна сервера ячейки для выбора в приложении: по адресу, а если база адресов ошибается - вручную, CELL_COUNTRIES="3:NL,4:DE"
    'countries' => [
        'url' => env('COUNTRY_URL', 'https://ipinfo.io/%s/json'),   // пусто - по адресу не узнавать
        'cells' => env('CELL_COUNTRIES', ''),
    ],

    // push в приложение: expo - через Expo Push API (токены ExponentPushToken[...]), null - не отправлять
    'push' => [
        'driver' => env('PUSH_DRIVER', 'null'),
        'expo_url' => env('EXPO_PUSH_URL', 'https://exp.host/--/api/v2/push/send'),
        'expo_token' => env('EXPO_ACCESS_TOKEN', ''),
    ],
];
