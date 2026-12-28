<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\JobPending;
use App\Support\KeyNames;
use App\Support\KeyPool;
use App\Support\Time;
use App\Support\VampnArgs;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Свои ячейки людей (на homeserv - vampn owncell, server/vampn/vampn): человек отдаёт системе свой сервер, приняв условие;
 * сервер разбирается правилами и, если надо, ИИ; берётся только чистый. В своей ячейке - до KEYS_MAX своих ключей сверх обычных трёх.
 * Суперадмин видит все ячейки людей, выпускает ключи в любые ячейки и закрепляет любой ключ за ячейкой (vampn pin).
 */
final class OwnCells
{
    public const KEYS_MAX = 30;
    public const TERMS_VERSION = '1';
    public const TERMS_TEXT = "Я отдаю этот сервер системе vampn как свою ячейку.\n"
        ."- Сервер должен быть чистым: без своих сайтов, баз, VPN и других служб. На занятый сервер vampn не встаёт.\n"
        ."- vampn ставит на сервер AmneziaWG и свой firewall, сервер целиком работает на vampn. Вход по ssh у меня остаётся.\n"
        ."- Пароль или ключ ssh нужен один раз: им vampn кладёт на сервер свой ключ и больше их нигде не хранит.\n"
        ."- Если сервер сутки работает без обрывов, система может взять его в общий пул: через него будут ходить и другие люди vampn.\n"
        ."- Если сервер пропадёт со связи больше чем на 3 суток, ячейка будет дисквалифицирована, её ключи отозваны.\n"
        ."- В своей ячейке я могу выпустить до 30 ключей.";
    /** заявок на человека за сутки (сервер разбирается на homeserv, ИИ стоит денег) */
    public const REQUESTS_PER_DAY = 5;

    /** сколько ждать долгую команду, прежде чем отпустить страницу (веб-админка); 0 - до конца */
    private int $waitMax = 0;

    public function __construct(private Core $core) {}

    public function patient(int $seconds): static
    {
        $c = clone $this;
        $c->waitMax = $seconds;
        return $c;
    }

    private function v(string $by): Vampn
    {
        return $this->core->vampn->with(['by' => $by] + ($this->waitMax > 0 ? ['wait_max' => $this->waitMax] : []));
    }

    /** Все ячейки людей (vampn owncell list --json). */
    public function all(string $by): array
    {
        $out = $this->core->vampn->with(['by' => $by])->runOk('owncell-list', '', timeout: 60);
        $j = json_decode($out, true);
        if (! is_array($j) || ! isset($j['cells']) || ! is_array($j['cells'])) {
            throw ApiError::commandFailed('сервер vampn не отдал список ячеек людей');
        }
        return $j['cells'];
    }

    /** Ячейки этого человека и его заявки с ходом разбора. */
    public function mine(string $email): array
    {
        try {
            $all = $this->all($email);
        } catch (ApiError $e) {   // программа vampn на хосте ещё без «Ячеек людей»: своих ячеек просто нет, а не «сервер не отвечает»
            Log::warning('список ячеек людей не получен: '.$e->getMessage());
            $all = [];
        }
        $cells = array_values(array_filter($all, fn ($c) => strcasecmp((string) ($c['owner'] ?? ''), $email) === 0));
        $ips = array_column($cells, 'ip');
        $req = [];
        foreach (DB::select('SELECT id, ip, ssh_port, ssh_login, terms_version, terms_accepted_at, created_at FROM own_cell_requests WHERE email = ? ORDER BY id DESC LIMIT 10', [$email]) as $r) {
            if (in_array($r->ip, $ips, true) || isset($req[$r->ip])) {
                continue;    // ячейка уже есть или по этому адресу заявка новее
            }
            $req[$r->ip] = ['ip' => $r->ip, 'created_at' => Time::iso(Time::parse($r->created_at)), 'state' => 'queued', 'text' => 'ждёт разбора', 'at' => null];
            try {
                $st = json_decode($this->core->vampn->with(['by' => $email])->runOk('owncell-status', $r->ip, timeout: 30), true);
                if (is_array($st)) {
                    $req[$r->ip] = ['state' => (string) ($st['state'] ?? '?'), 'text' => (string) ($st['text'] ?? ''), 'at' => isset($st['at']) ? Time::iso(CarbonImmutable::createFromTimestamp((int) $st['at'])) : null] + $req[$r->ip];
                }
            } catch (ApiError) {
                // хода ещё нет: задание в очереди
            }
        }
        return ['cells' => $cells, 'requests' => array_values($req), 'keys_max' => self::KEYS_MAX,
            'terms' => ['version' => self::TERMS_VERSION, 'text' => self::TERMS_TEXT]];
    }

    /** Заявка: условие принято, сервер уходит на разбор (вход, разбор и решение - на homeserv, в фоне). */
    public function request(string $email, string $ip, int $port, string $login, string $secret, string $termsVersion): array
    {
        if ($termsVersion !== self::TERMS_VERSION) {
            throw ApiError::conflict('условие изменилось: прочитайте и примите новое', ['terms' => ['version' => self::TERMS_VERSION, 'text' => self::TERMS_TEXT]]);
        }
        $arg = implode(' ', [$ip, $email, (string) $port, $login]);
        VampnArgs::build('owncell-add', $arg);   // адрес, почта, порт и логин - те же проверки, что у исполнителя
        if (trim($secret) === '') {
            throw ApiError::badRequest('нужен пароль или приватный ключ ssh');
        }
        $now = $this->core->now();
        $day = (int) DB::selectOne('SELECT COUNT(*) AS c FROM own_cell_requests WHERE email = ? AND created_at > ?', [$email, Time::db($now->subDay())])->c;
        if ($day >= self::REQUESTS_PER_DAY) {
            throw ApiError::locked('заявок на свою ячейку не больше '.self::REQUESTS_PER_DAY.' в сутки');
        }
        $job = $this->core->vampn->with(['by' => $email, 'source' => 'app'])->enqueue('owncell-add', $arg, 900, rtrim($secret, "\n")."\n");
        DB::insert('INSERT INTO own_cell_requests (email, ip, ssh_port, ssh_login, terms_version, terms_accepted_at, job_id, created_at) VALUES (?,?,?,?,?,?,?,?)',
            [$email, $ip, $port, $login, $termsVersion, Time::db($now), $job, Time::db($now)]);
        Log::warning("OWNCELL request {$ip} by {$email} (job #{$job})");
        return ['ok' => true, 'ip' => $ip, 'job' => $job, 'text' => 'сервер ушёл на разбор: ход видно здесь же, итог придёт на почту'];
    }

    /** Ячейка человека по номеру: своя - владельцу, любая - суперадмину. */
    public function cellFor(string $email, bool $admin, int $cell): array
    {
        foreach ($this->all($email) as $c) {
            if ((int) $c['cell'] === $cell && ($admin || strcasecmp((string) $c['owner'], $email) === 0)) {
                return $c;
            }
        }
        throw ApiError::notFound('нет такой своей ячейки');
    }

    /** Новый свой ключ ячейки: имя по правилу человека (имя, имя2, имя3...), в счёт трёх не идёт. */
    public function newKey(string $email, bool $admin, int $cell): array
    {
        $c = $this->cellFor($email, $admin, $cell);
        $owner = (string) $c['owner'];
        if ((int) ($c['keys'] ?? 0) >= self::KEYS_MAX) {
            throw ApiError::conflict('в ячейке уже '.self::KEYS_MAX.' своих ключей');
        }
        $store = $this->core->store;
        $now = $this->core->now();
        $keys = $store->keysByEmail($owner);
        [$exempt, $paid] = KeyPool::inheritedSubscription($keys);
        $taken = fn (string $n) => $store->nameTaken($n);
        $base = KeyNames::base($keys) ?? \App\Support\Subs::prettyName($taken);
        $name = null;
        for ($n = 1; $n < 1000; $n++) {
            $cand = KeyNames::nth($base, $n);
            if (! $store->userByName($cand)) {
                $name = $cand;
                break;
            }
        }
        if ($name === null) {
            throw ApiError::conflict('не подобрать имя ключа');
        }
        $uid = (int) $store->createKeyUser($name, $owner, $now, $exempt, $paid);
        DB::update('UPDATE users SET own_cell = ? WHERE id = ?', [$cell, $uid]);
        $store->addEvent($uid, 'created', null, $owner, 'app');
        try {
            $out = trim($this->v($email)->runOk('owncell-key', "{$cell} {$name} {$owner}", timeout: 180));
        } catch (JobPending $e) {
            $out = "заводится в ячейке (задание #{$e->jobId}), появится в приложении";
        }
        $store->restoreUser($name, $owner);
        Log::warning("OWNCELL key {$name} in cell {$cell} for {$owner} by {$email}");
        return ['ok' => true, 'name' => $name, 'cell' => $cell, 'note' => $out !== '' ? $out : 'ключ появится в приложении в течение минуты'];
    }

    /** Владелец (или суперадмин) убирает свою ячейку: её свои ключи отзываются, сервер не трогается. */
    public function remove(string $email, bool $admin, int $cell): array
    {
        $this->cellFor($email, $admin, $cell);
        try {
            $out = trim($this->v($email)->runOk('owncell-del', (string) $cell, timeout: 600));
        } catch (JobPending $e) {
            $out = "ячейка убирается (задание #{$e->jobId})";
        }
        DB::update("UPDATE users SET active = 0, revoked_at = IFNULL(revoked_at, ?), revoked_reason = IFNULL(revoked_reason, 'cell_removed') WHERE own_cell = ? AND active = 1",
            [Time::db($this->core->now()), $cell]);
        return ['ok' => true, 'text' => $out];
    }

    /** Закрепления ключей за ячейками (суперадмин). */
    public function pins(string $by): array
    {
        $j = json_decode($this->core->vampn->with(['by' => $by])->runOk('pins', '', timeout: 30), true);
        return is_array($j) ? $j : [];
    }

    public function pin(string $by, string $name, ?int $cell): array
    {
        $v = $this->v($by);
        try {
            $out = $cell === null ? $v->runOk('unpin', $name, timeout: 60) : $v->runOk('pin', "{$name} {$cell}", timeout: 300);
        } catch (JobPending $e) {
            $out = "выполняется (задание #{$e->jobId})";
        }
        Log::warning('PIN '.$name.' -> '.($cell ?? 'снято')." by {$by}");
        return ['ok' => true, 'text' => trim($out)];
    }
}
