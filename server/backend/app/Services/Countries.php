<?php

namespace App\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Throwable;

/** В какой стране стоит сервер ячейки: приложение показывает флаг и название. Не узнали - null, ключ от этого не страдает. */
class Countries
{
    /** Подписывает страной каждую ячейку из KeyConfs::parse. */
    public function mark(array $confs): array
    {
        $manual = $this->manual();
        $ask = true;   // гаснет после первой неудачи: человек, который включает VPN, не ждёт недоступный сайт на каждой ячейке
        foreach ($confs as &$c) {
            $c['country'] = $manual[$c['cell']] ?? null;
            if ($c['country'] === null && $c['ip'] !== null) {
                try {
                    $c['country'] = $this->byIp($c['ip'], $ask);
                } catch (Throwable) {
                    $ask = false;   // не работает даже кэш - страны не будет, а ключ человек получит
                }
            }
        }
        return $confs;
    }

    /** @return array<int, string> из CELL_COUNTRIES: «3:NL,4:DE» */
    private function manual(): array
    {
        preg_match_all('/(\d{1,3}):([A-Z]{2})\b/', strtoupper((string) config('vampn.countries.cells')), $m);
        return array_combine(array_map('intval', $m[1]), $m[2]);
    }

    private function byIp(string $ip, bool &$ask): ?string
    {
        $url = (string) config('vampn.countries.url');
        if ($url === '') {
            return null;
        }
        $key = 'vampn.country.'.$ip;
        $saved = Cache::get($key);
        if ($saved !== null || !$ask) {
            return $saved ?: $this->last($ip);   // '' - недавно узнать не вышло
        }
        try {
            $code = Http::connectTimeout(1)->timeout(2)->get(sprintf($url, $ip))->throw()->json('country');
        } catch (Throwable) {
            $code = null;
            $ask = false;
        }
        $code = is_string($code) && preg_match('/^[A-Z]{2}$/', $code) ? $code : '';
        Cache::put($key, $code, $code === '' ? 600 : 30 * 86400);
        if ($code !== '') {
            Cache::forever('vampn.country.last.'.$ip, $code);
        }
        return $code ?: $this->last($ip);
    }

    /** Что узнали об этом адресе раньше: сайт со странами замолчал, а сервер никуда не переехал - страна не должна пропадать с экрана. */
    private function last(string $ip): ?string
    {
        return Cache::get('vampn.country.last.'.$ip);
    }
}
