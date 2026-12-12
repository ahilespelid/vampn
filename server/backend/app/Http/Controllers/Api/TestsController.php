<?php

namespace App\Http\Controllers\Api;

use App\Services\Store;
use App\Support\ApiError;
use App\Support\Security;
use App\Support\Time;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * «Тестировать VPN»: приложение меряет связь при включённом туннеле (Android - трафик выбранного запущенного приложения
 * в нашем туннеле; iPhone - выбранный сервис из списка), показывает человеку статистику и присылает результат сюда.
 * Суперадмин видит подробно: кто, когда, с какого ключа и ячейки, что проверял, замеры.
 */
class TestsController extends Base
{
    public function services()
    {
        return ['services' => config('vampn.test_services')];
    }

    public function store(Request $r)
    {
        $b = $this->body($r, [
            'key' => 'nullable|string|max:32',
            'platform' => 'required|in:android,ios',
            'app_version' => 'nullable|string|max:32',
            'device' => 'nullable|string|max:128',
            'tunnel_on' => 'required|boolean',
            'target_kind' => 'required|in:app,service',
            'target' => 'required|string|max:255',
            'target_label' => 'nullable|string|max:255',
            'started_at' => 'nullable|date',
            'duration_ms' => 'nullable|integer|min:0|max:3600000',
            'ping_avg_ms' => 'nullable|numeric|min:0|max:999999',
            'ping_min_ms' => 'nullable|numeric|min:0|max:999999',
            'ping_max_ms' => 'nullable|numeric|min:0|max:999999',
            'jitter_ms' => 'nullable|numeric|min:0|max:999999',
            'loss_pct' => 'nullable|numeric|min:0|max:100',
            'down_kbps' => 'nullable|numeric|min:0|max:999999999',
            'up_kbps' => 'nullable|numeric|min:0|max:999999999',
            'verdict' => 'nullable|in:ok,slow,unstable,down',
            'details' => 'nullable|array',
            'note' => 'nullable|string|max:500',
        ]);
        $p = $this->p($r);
        $details = $b['details'] ?? null;
        if ($details !== null && strlen(json_encode($details)) > 200_000) {
            throw ApiError::tooLarge('подробности теста слишком большие');
        }
        // ключ и ячейка: свой ключ по имени, иначе первый действующий; чужой ключ (от друга) - тоже можно проверить
        $key = null;
        foreach ($p->accounts as $a) {
            if (($b['key'] && $a['name'] === $b['key']) || (! $b['key'] && $a['active'] && ! $key)) {
                $key = $a;
            }
        }
        if (! $key && $b['key']) {
            foreach ($this->core->liveIncoming($p->email) as $sh) {
                $k = $this->core->store->getUserById((int) $sh['key_user_id']);
                if ($sh['status'] === 'accepted' && $k && $k['name'] === $b['key']) {
                    $key = $k;
                }
            }
        }
        $now = $this->core->now();
        $id = DB::table('vpn_tests')->insertGetId([
            'user_id' => $key['id'] ?? $p->userId, 'email' => Security::normalizeEmail($p->email), 'key_name' => $key['name'] ?? null,
            'cell' => $key ? (int) ($key['cell'] ?: 1) : null, 'platform' => $b['platform'], 'app_version' => $b['app_version'],
            'device' => $b['device'], 'tunnel_on' => $b['tunnel_on'] ? 1 : 0, 'target_kind' => $b['target_kind'], 'target' => $b['target'],
            'target_label' => $b['target_label'], 'started_at' => $b['started_at'] ? Time::db(Time::parse($b['started_at'])) : null,
            'duration_ms' => $b['duration_ms'], 'ping_avg_ms' => $b['ping_avg_ms'], 'ping_min_ms' => $b['ping_min_ms'],
            'ping_max_ms' => $b['ping_max_ms'], 'jitter_ms' => $b['jitter_ms'], 'loss_pct' => $b['loss_pct'],
            'down_kbps' => $b['down_kbps'], 'up_kbps' => $b['up_kbps'], 'verdict' => $b['verdict'],
            'details' => $details !== null ? json_encode($details, JSON_UNESCAPED_UNICODE) : null, 'note' => $b['note'],
            'created_at' => Time::db($now),
        ]);
        Log::info("VPN TEST #{$id} {$p->email} {$b['target_kind']}:{$b['target']} verdict=".($b['verdict'] ?? '-'));
        return $this->view(Store::row(DB::table('vpn_tests')->where('id', $id)->first()), true);
    }

    public function mine(Request $r)
    {
        $rows = DB::table('vpn_tests')->where('email', Security::normalizeEmail($this->p($r)->email))->orderByDesc('id')->limit(50)->get();
        return ['tests' => $rows->map(fn ($x) => $this->view(Store::row($x), false))->all()];
    }

    public function admin(Request $r)
    {
        $q = DB::table('vpn_tests')->orderByDesc('id')->limit(max(1, min((int) $r->query('limit', 200), 1000)));
        if ($r->query('email')) {
            $q->where('email', Security::normalizeEmail((string) $r->query('email')));
        }
        if ($r->query('cell')) {
            $q->where('cell', (int) $r->query('cell'));
        }
        return ['tests' => $q->get()->map(fn ($x) => $this->view(Store::row($x), true))->all()];
    }

    public function view(array $t, bool $full): array
    {
        $num = fn ($v) => $v === null ? null : (float) $v;
        $v = ['id' => (int) $t['id'], 'key' => $t['key_name'], 'cell' => $t['cell'] !== null ? (int) $t['cell'] : null,
            'platform' => $t['platform'], 'tunnel_on' => (bool) $t['tunnel_on'], 'target_kind' => $t['target_kind'], 'target' => $t['target'],
            'target_label' => $t['target_label'], 'started_at' => Time::iso($t['started_at']), 'duration_ms' => $t['duration_ms'] !== null ? (int) $t['duration_ms'] : null,
            'ping_avg_ms' => $num($t['ping_avg_ms']), 'ping_min_ms' => $num($t['ping_min_ms']), 'ping_max_ms' => $num($t['ping_max_ms']),
            'jitter_ms' => $num($t['jitter_ms']), 'loss_pct' => $num($t['loss_pct']), 'down_kbps' => $num($t['down_kbps']), 'up_kbps' => $num($t['up_kbps']),
            'verdict' => $t['verdict'], 'note' => $t['note'], 'created_at' => Time::iso($t['created_at'])];
        if ($full) {
            $v += ['email' => $t['email'], 'app_version' => $t['app_version'], 'device' => $t['device'],
                'details' => $t['details'] !== null ? json_decode((string) $t['details'], true) : null];
        }
        return $v;
    }
}
