<?php

namespace App\Support;

/**
 * Ключ во всех ячейках (у каждого человека ключ в каждой ячейке): вывод `vampn keyconfs ИМЯ` - перед каждым .conf строка
 * «# vampn-cell N IP primary|backup ИМЯ» (имя ячейки - с vampn, где есть vampn cellname; у старого vampn его нет).
 * Встроенный туннель приложения получает весь список и сам переключается на запасной, когда сервер основного не отвечает;
 * человек может выбрать в приложении одну ячейку - по номеру и имени.
 */
final class KeyConfs
{
    private const MARK = '/^# vampn-cell (\d{1,3}) (\S+) (primary|backup)(?:[ \t]+([A-Za-z0-9._-]{1,32}))?[ \t]*$/';

    /** @return list<array{cell:int, ip:?string, primary:bool, name:?string, conf:string}> */
    public static function parse(string $out): array
    {
        $list = [];
        $cur = null;
        $flush = function () use (&$cur, &$list) {
            if ($cur !== null) {
                $conf = trim(implode("\n", $cur['lines']));
                if (str_contains($conf, '[Interface]')) {
                    unset($cur['lines']);
                    $list[] = $cur + ['conf' => $conf];
                }
            }
        };
        foreach (preg_split('/\r\n|\n|\r/', $out) ?: [] as $line) {
            if (str_starts_with($line, '# vampn-cell ')) {   // кривая отметка - её .conf пропускается целиком, к соседнему не прилипает
                $flush();
                $cur = null;
                if (preg_match(self::MARK, $line, $m)) {
                    $ip = filter_var($m[2], FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) ? $m[2] : null;
                    $cur = ['cell' => (int) $m[1], 'ip' => $ip, 'primary' => $m[3] === 'primary', 'name' => ($m[4] ?? '') !== '' ? $m[4] : null, 'lines' => []];
                }
                continue;
            }
            if ($cur !== null) {
                $cur['lines'][] = $line;
            }
        }
        $flush();
        return $list;
    }
}
