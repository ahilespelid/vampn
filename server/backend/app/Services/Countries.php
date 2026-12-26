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
        return array_map(fn ($c) => $c + ['country' => $manual[$c['cell']] ?? $this->byIp($c['ip'])], $confs);
    }

    /** @return array<int, string> из CELL_COUNTRIES: «3:NL,4:DE» */
    private function manual(): array
    {
        preg_match_all('/(\d{1,3}):([A-Z]{2})\b/', strtoupper((string) config('vampn.countries.cells')), $m);
        return array_combine(array_map('intval', $m[1]), $m[2]);
    }

    private function byIp(?string $ip): ?string
    {
        $url = (string) config('vampn.countries.url');
        if ($ip === null || $url === '') {
            return null;
        }
        $key = 'vampn.country.'.$ip;
        $saved = Cache::get($key);
        if ($saved !== null) {
            return $saved ?: null;   // '' - недавно узнать не вышло
        }
        try {
            $code = Http::connectTimeout(1)->timeout(2)->get(sprintf($url, $ip))->throw()->json('country');
        } catch (Throwable) {
            $code = null;
        }
        $code = is_string($code) && preg_match('/^[A-Z]{2}$/', $code) ? $code : '';
        Cache::put($key, $code, $code === '' ? 600 : 30 * 86400);
        return $code ?: null;
    }
}
