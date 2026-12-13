<?php

namespace App\Support;

use Carbon\CarbonImmutable;

/**
 * Имена ключей человека (почты): первый ключ - основа (admin), второй и третий - основа с номером без дефиса
 * (admin2, admin3); профиль в AmneziaVPN - ячейка-имя (vampn2-admin2). Ключ, заменённый новым под тем же именем,
 * остаётся в истории как имя.ММДД (admin2.1213, вторая замена за день - admin2.1213.2); в users.conf такие имена не попадают.
 */
final class KeyNames
{
    /** имя пользователя vampn: valid_name в скрипте - до 32 символов */
    public const MAX = 32;

    /** хвост имени в истории: .ММДД или .ММДД.N */
    private const HISTORY = '/\.\d{4}(\.\d+)?$/';

    /** Основа имён - имя самого первого ключа почты (без хвоста истории); ключей нет - null. */
    public static function base(array $keys): ?string
    {
        if (! $keys) {
            return null;
        }
        usort($keys, fn ($a, $b) => (int) $a['id'] <=> (int) $b['id']);
        return preg_replace(self::HISTORY, '', (string) $keys[0]['name']);
    }

    /** Имя n-го ключа: 1 - основа, дальше основа и номер без дефиса (основа укорачивается, чтобы влезть в 32 символа). */
    public static function nth(string $base, int $n): string
    {
        if ($n <= 1) {
            return $base;
        }
        $suffix = (string) $n;
        return substr($base, 0, self::MAX - strlen($suffix)).$suffix;
    }

    /** Имя для старой строки в истории: имя.ММДД; занято - имя.ММДД.2, .3 и дальше. */
    public static function historyName(string $name, CarbonImmutable $now, callable $taken): string
    {
        $stem = substr($name, 0, self::MAX - 8).'.'.$now->format('md');
        $h = $stem;
        for ($i = 2; $taken($h); $i++) {
            $h = $stem.'.'.$i;
        }
        return $h;
    }
}
