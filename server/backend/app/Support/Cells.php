<?php

namespace App\Support;

/** Разбор вывода vampn для ячеек, кабинетов хостинга и аренды серверов (server/api/vampn_api/cells.py). */
final class Cells
{
    public const ACCT_NAME = '/^[a-z0-9][a-z0-9_-]{0,23}$/';
    public const NAME = '/^[A-Za-z0-9._-]{1,32}$/';
    public const TOKEN_RE = '/^[A-Za-z0-9._:=+\/-]{16,4096}$/';   // ключ API Timeweb или OneDash
    public const RESERVED = ['main', 'spare'];

    private static function lines(string $out): array
    {
        return $out === '' ? [] : preg_split('/\r\n|\n|\r/', rtrim($out, "\r\n"));
    }

    public static function parseCells(string $out): array
    {
        $rows = [];
        foreach (array_slice(self::lines($out), 1) as $line) {
            $f = explode("\t", $line);
            if (count($f) < 7 || ! ctype_digit($f[0])) {
                continue;
            }
            $rows[] = [
                'cell' => (int) $f[0], 'name' => $f[1], 'ip' => $f[2] === '-' ? null : $f[2],
                'users' => ctype_digit($f[3]) ? (int) $f[3] : 0, 'limit' => ctype_digit($f[4]) ? (int) $f[4] : 0,
                'handshake' => $f[5] === '-' ? null : $f[5], 'state' => $f[6],
                'bots' => count($f) > 7 && trim($f[7]) === '1',
            ];
        }
        return $rows;
    }

    public static function parseAccounts(string $out): array
    {
        $rows = [];
        foreach (self::lines($out) as $line) {
            $f = explode("\t", $line);
            if (count($f) < 5 || ! preg_match(self::ACCT_NAME, $f[0])) {
                continue;
            }
            $balance = is_numeric($f[2]) ? (float) $f[2] : null;
            $msg = count($f) > 5 ? $f[5] : '';
            $rows[] = ['name' => $f[0], 'status' => $f[1], 'balance' => $balance, 'currency' => $f[3] !== '' ? $f[3] : null,
                'default' => $f[4] === '1', 'message' => $msg !== '' ? $msg : null,
                'provider' => ($f[6] ?? '') === 'onedash' ? 'OneDash' : 'Timeweb'];
        }
        return $rows;
    }

    public static function parseSpawn(string $out): array
    {
        $lines = self::lines($out);
        $head = ($lines && str_starts_with($lines[0], 'состояние:')) ? trim(explode(':', $lines[0], 2)[1]) : '';
        $p = explode(':', $head, 2);
        $kind = trim($p[0]);
        $detail = trim($p[1] ?? '');
        $state = in_array($kind, ['queued', 'running', 'done', 'failed'], true) ? $kind : 'none';
        $log = array_values(array_filter(array_slice($lines, 1), fn ($l) => trim($l) !== ''));
        return ['state' => $state, 'detail' => $detail, 'log' => $log];
    }

    public static function parseUsers(string $out): array
    {
        $rows = [];
        foreach (self::lines($out) as $line) {
            $f = preg_split('/\s+/', trim($line), 5);
            if (count($f) < 4 || ! ctype_digit($f[1]) || ! preg_match(self::NAME, $f[0])) {
                continue;
            }
            $last = isset($f[4]) ? trim($f[4]) : '';
            $rows[] = ['name' => $f[0], 'cell' => (int) $f[1], 'ip' => $f[2] === '-' ? null : $f[2], 'email' => $f[3],
                'last' => $last !== '' ? $last : null];
        }
        return $rows;
    }
}
