<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\KeyPool;
use App\Support\Security;
use App\Support\Time;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Голоса пользователей за действия с сервером. Обычный пользователь сам сервер не трогает: его нажатие пишется в базу,
 * считается по ячейке, на которой живёт его ключ, и попадает к суперадмину. Критическая масса - доля разных людей,
 * нажавших за это действие, от активных на ячейке (подключались за последние N часов). Дошло до порога - Telegram
 * и push суперадмину; выполнять или нет, решает он, одобрение ставит задание в журнал (jobs).
 */
class Votes
{
    public const ACTIONS = [
        'rotate' => ['title' => 'сменить IP', 'icon' => '🔁', 'done' => 'IP сервера сменён'],
        'emergency' => ['title' => 'включить аварийный сервер', 'icon' => '🚨', 'done' => 'включён аварийный сервер'],
        'reboot' => ['title' => 'перезагрузить сервер', 'icon' => '♻️', 'done' => 'сервер перезагружен'],
    ];
    public const LIVE = ['open', 'alerted'];
    /** собранную критическую массу админ решает в течение суток, дальше раунд устаревает */
    public const ALERTED_TTL_HOURS = 24;

    public function __construct(private Store $store, private Vampn $vampn, private Push $push) {}

    private function cfg(string $k): int
    {
        return (int) config('vampn.votes.'.$k);
    }

    /** Ячейка, за которую голосует человек: ячейка выбранного ключа, иначе первого действующего; нет ячейки - 1. */
    public function cellOf(Principal $p, ?string $keyName): array
    {
        $keys = array_values(array_filter($p->accounts, fn ($a) => ! empty($a['active'])));
        $key = null;
        if ($keyName !== null && $keyName !== '') {
            foreach ($keys as $k) {
                if ($k['name'] === $keyName) {
                    $key = $k;
                }
            }
            if (! $key) {
                throw ApiError::notFound('нет такого ключа');
            }
        }
        $key = $key ?? ($keys[0] ?? null);
        if (! $key) {
            throw ApiError::forbidden('просить действие с сервером можно только со своим ключом');
        }
        return [(int) ($key['cell'] ?: 1), $key];
    }

    /** Активные на ячейке: ключи этой ячейки, подключавшиеся за последние N часов (по статистике vampn-metrics). */
    public function activeOnCell(int $cell, CarbonImmutable $now): int
    {
        $since = $now->subHours($this->cfg('active_hours'));
        $cond = $cell === 1 ? '(u.cell=1 OR u.cell IS NULL)' : 'u.cell=?';
        $args = $cell === 1 ? [Time::db($since)] : [Time::db($since), $cell];
        $r = DB::selectOne("SELECT COUNT(DISTINCT u.email) AS n FROM key_stats s JOIN users u ON u.name=s.key_name "
            ."WHERE u.active=1 AND s.last_seen_at>=? AND $cond", $args);
        return (int) ($r->n ?? 0);
    }

    public function liveRound(int $cell, string $action, CarbonImmutable $now): ?array
    {
        $row = Store::row(DB::table('vote_rounds')->where('cell', $cell)->where('action', $action)
            ->whereIn('status', self::LIVE)->orderByDesc('id')->first());
        if (! $row) {
            return null;
        }
        $last = $row['last_press_at'] ?? $row['opened_at'];
        $stale = $row['status'] === 'open'
            ? $last < $now->subMinutes((int) $row['window_minutes'])
            : $row['opened_at'] < $now->subHours(self::ALERTED_TTL_HOURS);
        if ($stale) {
            DB::table('vote_rounds')->where('id', $row['id'])->update(['status' => 'expired']);
            return null;
        }
        return $row;
    }

    /** Нажатие кнопки обычным пользователем. */
    public function press(Principal $p, string $action, ?string $keyName = null, ?string $platform = null, ?string $ip = null): array
    {
        if (! isset(self::ACTIONS[$action])) {
            throw ApiError::badRequest('нет такого действия');
        }
        [$cell, $key] = $this->cellOf($p, $keyName);
        $now = Time::now();
        $email = Security::normalizeEmail($p->email);
        $pause = $this->cfg('press_pause_seconds');
        $recent = DB::table('votes')->where('email', $email)->where('action', $action)->where('cell', $cell)
            ->where('created_at', '>', Time::db($now->subSeconds($pause)))->max('created_at');
        if ($recent) {
            $wait = $pause - ($now->getTimestamp() - Time::parse($recent)->getTimestamp());
            throw ApiError::locked('вы только что нажали: повторить можно через несколько секунд', ['retry_after' => max(1, $wait)]);
        }

        return DB::transaction(function () use ($p, $action, $cell, $key, $now, $email, $platform, $ip) {
            $round = $this->liveRound($cell, $action, $now);
            if (! $round) {
                $id = DB::table('vote_rounds')->insertGetId([
                    'cell' => $cell, 'action' => $action, 'status' => 'open', 'alert_percent' => $this->cfg('alert_percent'),
                    'window_minutes' => $this->cfg('window_minutes'), 'opened_at' => Time::db($now),
                ]);
                $round = Store::row(DB::table('vote_rounds')->where('id', $id)->first());
            }
            DB::table('votes')->insert([
                'round_id' => $round['id'], 'action' => $action, 'cell' => $cell, 'user_id' => $key['id'] ?? null, 'email' => $email,
                'key_name' => $key['name'] ?? null, 'platform' => $platform ? mb_substr($platform, 0, 16) : null,
                'ip' => $ip ? mb_substr($ip, 0, 45) : null, 'created_at' => Time::db($now),
            ]);
            $round = $this->recount((int) $round['id'], $now);
            Log::warning(sprintf('VOTE %s cell=%d by %s: %d из %d (%s%%)', $action, $cell, $email, $round['voters'], $round['active_users'], $round['percent']));
            if ($round['status'] === 'open' && (float) $round['percent'] >= (int) $round['alert_percent']) {
                DB::table('vote_rounds')->where('id', $round['id'])->update(['status' => 'alerted', 'alerted_at' => Time::db($now)]);
                $round['status'] = 'alerted';
                $round['alerted_at'] = $now;
                DB::afterCommit(fn () => $this->alert($round));
            }
            return $this->view($round, $email);
        });
    }

    /** Пересчитать нажатия, людей, активных на ячейке и процент; записать в раунд. */
    public function recount(int $roundId, CarbonImmutable $now): array
    {
        $round = Store::row(DB::table('vote_rounds')->where('id', $roundId)->first());
        $agg = DB::table('votes')->where('round_id', $roundId)
            ->selectRaw('COUNT(*) AS presses, COUNT(DISTINCT email) AS voters, MAX(created_at) AS last_press')->first();
        $voters = (int) $agg->voters;
        $active = max($this->activeOnCell((int) $round['cell'], $now), $voters);   // голосовавший мог давно не подключаться: процент не больше 100
        $percent = $active > 0 ? round($voters * 100 / $active, 1) : 0.0;
        DB::table('vote_rounds')->where('id', $roundId)->update([
            'presses' => (int) $agg->presses, 'voters' => $voters, 'active_users' => $active, 'percent' => $percent,
            'last_press_at' => $agg->last_press,
        ]);
        return Store::row(DB::table('vote_rounds')->where('id', $roundId)->first());
    }

    /** Критическая масса: уведомление суперадмину в приложении, push и Telegram. */
    public function alert(array $round): void
    {
        $a = self::ACTIONS[$round['action']];
        $text = sprintf('%s Ячейка %d: просят %s - %d из %d активных за %d ч (%s%%), нажатий %d. Решение в админке vampn.',
            $a['icon'], $round['cell'], $a['title'], $round['voters'], $round['active_users'], $this->cfg('active_hours'),
            rtrim(rtrim(number_format((float) $round['percent'], 1, '.', ''), '0'), '.'), $round['presses']);
        $this->vampn->with(['source' => 'vote', 'vote_id' => (int) $round['id']])->notify($text);
        $now = Time::now();
        foreach ($this->store->listUsers() as $u) {
            if ($u['role'] === 'admin' && $u['active']) {
                $this->store->addNotification((int) $u['id'], null, 'alert', mb_substr($text, 0, 255), $now);
            }
        }
        $devices = $this->store->adminDevices();
        if ($devices) {
            $this->push->send($devices, sprintf('Ячейка %d: %s', $round['cell'], $a['title']),
                sprintf('%d из %d активных (%s%%)', $round['voters'], $round['active_users'], $round['percent']), ['vote' => (int) $round['id']]);
        }
    }

    public function view(array $round, ?string $email = null): array
    {
        $mine = $email ? DB::table('votes')->where('round_id', $round['id'])->where('email', $email)->count() : 0;
        return [
            'id' => (int) $round['id'], 'action' => $round['action'], 'title' => self::ACTIONS[$round['action']]['title'],
            'cell' => (int) $round['cell'], 'status' => $round['status'],
            'presses' => (int) $round['presses'], 'voters' => (int) $round['voters'], 'active' => (int) $round['active_users'],
            'percent' => (float) $round['percent'], 'alert_percent' => (int) $round['alert_percent'],
            'window_minutes' => (int) $round['window_minutes'], 'my_presses' => $mine,
            'opened_at' => Time::iso($round['opened_at']), 'last_press_at' => Time::iso($round['last_press_at']),
            'alerted_at' => Time::iso($round['alerted_at']), 'decided_at' => Time::iso($round['decided_at']),
            'decision_note' => $round['decision_note'], 'job_id' => $round['job_id'] !== null ? (int) $round['job_id'] : null,
        ];
    }

    /** Живые раунды ячеек человека (что сейчас просят на его сервере). */
    public function forPrincipal(Principal $p): array
    {
        $cells = [];
        foreach ($p->accounts as $a) {
            if (! empty($a['active'])) {
                $cells[(int) ($a['cell'] ?: 1)] = true;
            }
        }
        $now = Time::now();
        $out = [];
        foreach (array_keys($cells) as $cell) {
            foreach (array_keys(self::ACTIONS) as $action) {
                $r = $this->liveRound($cell, $action, $now);
                if ($r) {
                    $out[] = $this->view($r, Security::normalizeEmail($p->email));
                }
            }
        }
        return $out;
    }

    public function list(?string $status = null, int $limit = 100): array
    {
        $q = DB::table('vote_rounds')->orderByDesc('id')->limit($limit);
        if ($status === 'live') {
            $q->whereIn('status', self::LIVE);
        } elseif ($status) {
            $q->where('status', $status);
        }
        $now = Time::now();
        $out = [];
        foreach ($q->get() as $r) {
            $row = Store::row($r);
            if (in_array($row['status'], self::LIVE, true)) {   // устаревшие закрываются при просмотре, живые пересчитываются
                if (! $this->liveRound((int) $row['cell'], $row['action'], $now)) {
                    $row['status'] = 'expired';
                } else {
                    $row = $this->recount((int) $row['id'], $now);
                }
            }
            $out[] = $this->view($row) + ['voters_list' => $this->votersList((int) $row['id'])];
        }
        return $out;
    }

    public function votersList(int $roundId): array
    {
        return array_map(fn ($v) => ['email' => $v->email, 'key' => $v->key_name, 'presses' => (int) $v->n,
            'first_at' => Time::iso(Time::parse($v->first_at)), 'last_at' => Time::iso(Time::parse($v->last_at))],
            DB::table('votes')->where('round_id', $roundId)->groupBy('email', 'key_name')
                ->selectRaw('email, key_name, COUNT(*) AS n, MIN(created_at) AS first_at, MAX(created_at) AS last_at')
                ->orderBy('first_at')->get()->all());
    }

    /** Решение суперадмина. approve - задание в журнал: rotate/reboot для ячейки, emergency on для всего homeserv. */
    public function decide(int $id, bool $approve, string $by, array $opts = []): array
    {
        $now = Time::now();
        $round = Store::row(DB::table('vote_rounds')->where('id', $id)->first());
        if (! $round) {
            throw ApiError::notFound('нет такого запроса');
        }
        if (! in_array($round['status'], self::LIVE, true)) {
            throw ApiError::conflict('по этому запросу уже есть решение');
        }
        $note = isset($opts['note']) ? mb_substr(trim((string) $opts['note']), 0, 255) : null;
        $jobId = null;
        if ($approve) {
            $v = $this->vampn->with(['source' => 'vote', 'by' => $by, 'vote_id' => $id]);
            $cell = (int) $round['cell'];
            $jobId = match ($round['action']) {
                'rotate' => $v->enqueue('rotate', ! empty($opts['force']) ? '--force' : '', 0, '', $cell),
                'reboot' => $v->enqueue('reboot', ! empty($opts['hard']) ? 'hard' : '', 0, '', $cell),
                'emergency' => $v->enqueue('emergency', 'on'),
            };
        }
        DB::table('vote_rounds')->where('id', $id)->update([
            'status' => $approve ? 'approved' : 'rejected', 'decided_by' => $by, 'decided_at' => Time::db($now),
            'decision_note' => $note, 'job_id' => $jobId,
        ]);
        $a = self::ACTIONS[$round['action']];
        $title = $approve ? sprintf('По вашей просьбе %s (ячейка %d)', $a['done'], $round['cell'])
            : sprintf('Просьбу «%s» администратор пока не выполнил%s', $a['title'], $note ? ': '.$note : '');
        foreach (DB::table('votes')->where('round_id', $id)->distinct()->pluck('email') as $email) {
            $accs = $this->store->loginAccountsByEmail($email);
            if ($accs) {
                $this->store->addNotification((int) $accs[0]['id'], null, 'info', mb_substr($title, 0, 255), $now);
            }
        }
        Log::warning(sprintf('VOTE #%d %s by %s%s', $id, $approve ? 'approved' : 'rejected', $by, $jobId ? " job #{$jobId}" : ''));
        return $this->view(Store::row(DB::table('vote_rounds')->where('id', $id)->first()));
    }
}
