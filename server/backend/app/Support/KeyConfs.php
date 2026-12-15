<?php

namespace App\Support;

/**
 * Ключ во всех ячейках (у каждого человека ключ в каждой ячейке): вывод `vampn keyconfs ИМЯ` - перед каждым .conf строка
 * «# vampn-cell N IP primary|backup». Встроенный туннель приложения получает весь список и сам переключается на запасной,
 * когда сервер основного не отвечает.
 */
final class KeyConfs
{
    /** @return list<array{cell:int, ip:?string, primary:bool, conf:string}> */
    public static function parse(string $out): array
    {
        $list = [];
        $parts = preg_split('/^# vampn-cell (\d{1,3}) (\S+) (primary|backup)[ \t]*$/m', $out, -1, PREG_SPLIT_DELIM_CAPTURE) ?: [];
        for ($i = 1; $i + 3 < count($parts); $i += 4) {
            $conf = trim($parts[$i + 3]);
            if (! str_contains($conf, '[Interface]')) {
                continue;
            }
            $ip = $parts[$i + 1];
            $list[] = ['cell' => (int) $parts[$i], 'ip' => filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) ? $ip : null,
                'primary' => $parts[$i + 2] === 'primary', 'conf' => $conf];
        }
        return $list;
    }
}
