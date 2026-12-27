<?php

namespace App\Filament\Support;

use App\Support\Time;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;

/**
 * Последнее подключение ключа по словам самих серверов (vampn list), не чаще раза в минуту. Таблица key_stats может отставать:
 * её пишет сборщик на homeserv. Известное время не теряется, когда сервер молчит или перезапустился и забыл подключения.
 */
final class Seen
{
    public const EVERY = 60;
    /** столько секунд страница ждёт ответа серверов, потом показывает то, что уже известно */
    public const WAIT = 4;

    /** @return array<string, string> имя ключа => время UTC, как в базе */
    public static function all(): array
    {
        $known = (array) Cache::get('vampn:seen', []);
        if (! Cache::add('vampn:seen:asked', 1, self::EVERY)) {
            return $known;
        }
        try {
            $users = Admin::ops()->patient(self::WAIT)->cellsUsers(Admin::by())['users'];
        } catch (\Throwable $e) {   // время подключения - подсказка: без него страница всё равно открывается
            report($e);
            return $known;
        }
        foreach ($users as $u) {
            if (preg_match('/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/', (string) $u['last'])) {   // «никогда», «ячейка не отвечает» - не время
                $at = Time::db(CarbonImmutable::parse($u['last'], config('vampn.admin_tz')));
                $known[$u['name']] = max($known[$u['name']] ?? '', $at);
            }
        }
        Cache::forever('vampn:seen', $known);
        return $known;
    }

    /** Самое позднее из записанного в key_stats и того, что ответили серверы про эти ключи. */
    public static function at(mixed $stat, string ...$names): ?string
    {
        $all = self::all();
        $times = array_filter([Time::db(Time::parse($stat)), ...array_map(fn ($n) => $all[$n] ?? null, $names)]);
        return $times ? max($times) : null;
    }
}
