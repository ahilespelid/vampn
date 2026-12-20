<?php

namespace App\Http\Controllers\Api;

use App\Support\ApiError;
use App\Support\Security;
use App\Support\Time;
use Illuminate\Http\Request;

/** Статистика по ключам: свои ключи, у суперадмина все (пишет vampn-metrics, здесь только чтение). */
class StatsController extends Base
{
    public function keys(Request $r)
    {
        $p = $this->p($r);
        $now = $this->core->now();
        $names = $p->isAdmin() ? null : $p->names();
        $users = [];
        foreach ($this->core->store->listUsers() as $u) {
            $users[$u['name']] = $u;
        }
        $stats = [];
        foreach ($this->core->store->keyStatsList($names) as $s) {
            $stats[$s['key_name']] = $s;
        }
        $wanted = array_unique(array_merge(array_keys($stats), $names === null ? array_keys($users) : $names));
        $sums = $this->core->trafficSums($names, $now);
        $keys = array_map(fn ($n) => $this->core->keyView((string) $n, $users[$n] ?? null, $stats[$n] ?? null, $sums, $now), $wanted);
        usort($keys, fn ($a, $b) => [-($a['up_total'] + $a['down_total']), $a['name']] <=> [-($b['up_total'] + $b['down_total']), $b['name']]);
        $total = [];
        foreach (['connections', 'up_total', 'down_total', 'up_24h', 'down_24h', 'up_7d', 'down_7d', 'up_30d', 'down_30d'] as $f) {
            $total[$f] = array_sum(array_column($keys, $f));
        }
        $total['keys'] = count($keys);
        $total['online'] = count(array_filter($keys, fn ($k) => $k['online']));
        return ['generated_at' => Time::iso($now), 'keys' => $keys, 'totals' => $total];
    }

    public function key(Request $r, string $name)
    {
        if (! Security::validName($name)) {
            throw ApiError::badRequest('плохое имя');
        }
        $p = $this->p($r);
        $now = $this->core->now();
        $store = $this->core->store;
        $user = $store->getUser($name);
        $st = $store->keyStatsList([$name])[0] ?? null;
        $held = [];   // принятые от других ключи (их сколько угодно)
        foreach ($this->core->liveIncoming($p->email) as $sh) {
            if ($sh['status'] === 'accepted') {
                $held[] = $store->getUserById((int) $sh['key_user_id'])['name'] ?? null;
            }
        }
        if (! in_array($name, $p->names(), true) && ! in_array($name, $held, true) && ! ($p->isAdmin() && ($user || $st))) {
            throw ApiError::notFound('нет такого ключа');   // чужой ключ и несуществующий неотличимы
        }
        $view = $this->core->keyView($name, $user, $st, $this->core->trafficSums([$name], $now), $now);
        $view['days'] = array_map(fn ($x) => ['day' => (string) $x['day'], 'up' => (int) $x['up'], 'down' => (int) $x['down']],
            $store->keyTrafficDaily($name, Time::hourFloor($now->subDays(30))));
        $view['client_ips'] = array_map(fn ($x) => ['ip' => $x['ip'], 'connects' => (int) ($x['connects'] ?? 0), 'last_at' => Time::iso($x['last_at'])],
            $store->keyClientIps($name));
        $view['events'] = array_map(fn ($x) => ['at' => Time::iso($x['ts']), 'kind' => $x['kind'], 'key' => $x['key_name'], 'old' => $x['old_value'],
            'new' => $x['new_value'], 'server' => $x['server'], 'server_ip' => $x['server_ip']], $store->keyEventsList($name));
        $view['issued'] = $user ? array_map(fn ($k) => ['at' => Time::iso($k['issued_at']), 'reason' => $k['reason']], $store->listKeys([(int) $user['id']])) : [];
        return $view;
    }
}
