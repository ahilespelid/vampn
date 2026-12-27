<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;
use InvalidArgumentException;

/** Настройки подключения, которые владелец меняет в админке. Пока не менял - действует значение по умолчанию. */
final class Settings
{
    /** имя => [по умолчанию, какие значения можно] */
    private const ALL = [
        'self_signup' => ['1', '/^[01]$/'],          // новый человек может зарегистрироваться сам
        'free_key' => ['1', '/^[01]$/'],             // зарегистрировался сам - один ключ сразу, бесплатно и без срока
        'receipt' => ['now', '/^(now|check)$/'],     // чек включает ключ сразу или после проверки
        'key_limit' => ['3', '/^([1-9]|10)$/'],      // сколько ключей человек выпускает сам
        'new_key_cell' => ['0', '/^\d{1,3}$/'],      // в какую ячейку встают новые ключи; 0 - самая свободная
    ];

    public static function get(string $name): string
    {
        $v = DB::table('app_settings')->where('name', $name)->value('value');
        return $v !== null ? (string) $v : self::rule($name)[0];
    }

    public static function int(string $name): int
    {
        return (int) self::get($name);
    }

    public static function set(string $name, string $value): void
    {
        if (! preg_match(self::rule($name)[1], $value)) {
            throw new InvalidArgumentException("настройка {$name}: нельзя «{$value}»");
        }
        DB::table('app_settings')->updateOrInsert(['name' => $name], ['value' => $value]);
    }

    private static function rule(string $name): array
    {
        return self::ALL[$name] ?? throw new InvalidArgumentException("нет настройки {$name}");
    }
}
