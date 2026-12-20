<?php

namespace App\Support;

/** Разбор вывода vampn для ячеек, кабинетов хостинга и аренды серверов (server/api/vampn_api/cells.py). */
final class Cells
{
    public const ACCT_NAME = '/^[a-z0-9][a-z0-9_-]{0,23}$/';
    public const NAME = '/^[A-Za-z0-9._-]{1,32}$/';
    public const TOKEN_RE = '/^[A-Za-z0-9._:=+\/-]{16,4096}$/';   // ключ API Timeweb или OneDash
    public const RESERVED = ['main', 'spare'];
    /** подпись ячейки (vampn cellname): латиница, цифры, _ . -, до 32 знаков, не с дефиса */
    public const CELL_NAME_RE = '/^[A-Za-z0-9._-]{1,32}$/';
    public const CELL_NAME_HINT = 'имя ячейки: латиница, цифры, _ . -, до 32 знаков, не с дефиса';
    /** проверки vampn celltest по порядку и их подписи */
    public const TEST_LABELS = ['cell' => 'ячейка', 'address' => 'адрес', 'tunnel' => 'туннель', 'vpn' => 'VPN', 'users' => 'люди', 'script' => 'скрипт'];

    public static function validCellName(string $name): bool
    {
        return (bool) preg_match(self::CELL_NAME_RE, $name) && ! str_starts_with($name, '-');
    }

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

    /**
     * Итог `vampn celltest N --json`: {cell, name, ip, ok, ts, checks: [{id, ok: true|false|null, text}], exit_ip, handshake_s, page_ms, users}.
     * Лишнее отбрасывается, проверки - только известные; ok у проверки null - для сведения (на итог не влияет).
     */
    public static function parseTest(string $out): array
    {
        $j = json_decode(trim($out), true);
        if (! is_array($j) || ! isset($j['cell'], $j['ok'], $j['checks']) || ! is_array($j['checks'])) {
            throw ApiError::commandFailed('vampn celltest ответил не так, как ждали: '.mb_substr(trim($out), 0, 300));
        }
        $checks = [];
        foreach ($j['checks'] as $c) {
            if (! is_array($c) || ! isset(self::TEST_LABELS[$c['id'] ?? ''])) {
                continue;
            }
            $ok = $c['ok'] ?? null;
            $checks[] = ['id' => $c['id'], 'label' => self::TEST_LABELS[$c['id']], 'ok' => is_bool($ok) ? $ok : null,
                'text' => mb_substr((string) ($c['text'] ?? ''), 0, 500)];
        }
        $int = fn ($v) => is_int($v) ? $v : null;
        $users = is_array($j['users'] ?? null) ? $j['users'] : [];
        $ip = $j['ip'] ?? null;
        $exit = $j['exit_ip'] ?? null;
        return [
            'cell' => (int) $j['cell'], 'name' => is_string($j['name'] ?? null) ? $j['name'] : null,
            'ip' => is_string($ip) && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) ? $ip : null,
            'ok' => $j['ok'] === true, 'ts' => $int($j['ts'] ?? null), 'checks' => $checks,
            'exit_ip' => is_string($exit) && filter_var($exit, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) ? $exit : null,
            'handshake_s' => $int($j['handshake_s'] ?? null), 'page_ms' => $int($j['page_ms'] ?? null),
            'users' => ['total' => $int($users['total'] ?? null) ?? 0, 'online' => $int($users['online'] ?? null) ?? 0, 'day' => $int($users['day'] ?? null) ?? 0],
        ];
    }

    /** Итог проверки одной строкой для уведомления в веб-админке. */
    public static function testSummary(array $t): string
    {
        $head = "ячейка {$t['cell']}".($t['name'] ? " ({$t['name']})" : '').($t['ok'] ? ': работает' : ': беда');
        $lines = array_map(fn ($c) => $c['label'].': '.($c['ok'] === true ? 'ок - ' : ($c['ok'] === false ? 'НЕТ - ' : '')).$c['text'], $t['checks']);
        return $head."\n".implode("\n", $lines);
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
