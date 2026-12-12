<?php

namespace App\Support;

/** Аварийный сервер: состояние от `vampn emergency status --json` и проверка секрета (server/api/vampn_api/emergency.py). */
final class EmergencyParse
{
    public const PASSWORD_MAX = 1024;
    public const KEY_MAX = 20000;
    public const JOB_STATES = ['idle', 'queued', 'running', 'ok', 'failed'];
    private const TEXT_MAX = 500;

    private static function text(mixed $v): ?string
    {
        return is_string($v) ? mb_substr($v, 0, self::TEXT_MAX) : null;
    }

    private static function int(mixed $v): ?int
    {
        return is_int($v) ? $v : null;
    }

    public static function parseStatus(string $out): array
    {
        $line = '';
        foreach (array_reverse(preg_split('/\R/', $out)) as $l) {
            if (str_starts_with(trim($l), '{')) {
                $line = trim($l);
                break;
            }
        }
        $raw = json_decode($line, true);
        if (! is_array($raw) || array_is_list($raw) && $raw !== []) {
            throw ApiError::commandFailed('vampn на homeserv не отдал состояние аварийного сервера: скрипт старой версии, обновите его (vampn deploy)');
        }
        $job = is_array($raw['job'] ?? null) ? $raw['job'] : [];
        $state = in_array($job['state'] ?? null, self::JOB_STATES, true) ? $job['state'] : 'idle';
        $test = is_array($raw['last_test'] ?? null) ? $raw['last_test'] : null;
        $connected = ($raw['connected'] ?? null) === true;
        return [
            'connected' => $connected,
            'host' => $connected ? self::text($raw['host'] ?? null) : null,
            'ssh_port' => $connected ? self::int($raw['ssh_port'] ?? null) : null,
            'os' => self::text($raw['os'] ?? null),
            'firewall' => self::text($raw['firewall'] ?? null),
            'added' => self::int($raw['added'] ?? null),
            'active' => ($raw['active'] ?? null) === true,
            'script_current' => is_bool($raw['script_current'] ?? null) ? $raw['script_current'] : null,
            'job' => ['kind' => self::text($job['kind'] ?? null), 'state' => $state, 'step' => self::text($job['step'] ?? null),
                'message' => self::text($job['message'] ?? null), 'updated' => self::int($job['updated'] ?? null)],
            'last_test' => $test ? ['ts' => self::int($test['ts'] ?? null), 'ok' => ($test['ok'] ?? null) === true,
                'message' => self::text($test['message'] ?? null)] : null,
        ];
    }

    private static function opensshHasPassphrase(string $body): bool
    {
        $raw = base64_decode(preg_replace('/\s+/', '', $body), false);
        $magic = "openssh-key-v1\x00";
        if ($raw === false || ! str_starts_with($raw, $magic) || strlen($raw) < strlen($magic) + 4) {
            return false;
        }
        $n = unpack('N', substr($raw, strlen($magic), 4))[1];
        return substr($raw, strlen($magic) + 4, $n) !== 'none';
    }

    /** @return array{0: string, 1: string} текст для stdin vampn и вид: password|key; текст секрета в ошибки не попадает */
    public static function prepareSecret(?string $secret): array
    {
        $text = str_replace("\r", '', (string) $secret);
        if (trim($text) === '') {
            throw ApiError::badRequest('нужен пароль root или приватный ключ ssh');
        }
        if (str_contains($text, '-----BEGIN ')) {
            if (strlen($text) > self::KEY_MAX) {
                throw ApiError::badRequest('ключ слишком длинный');
            }
            $lines = explode("\n", trim($text));
            $first = trim($lines[0]);
            $last = trim(end($lines));
            if (! preg_match('/^-----BEGIN ([A-Z0-9 ]*)PRIVATE KEY-----\s*$/', $first, $m)
                || ! str_starts_with($last, '-----END ') || ! str_contains($last, 'PRIVATE KEY-----')) {
                throw ApiError::badRequest('это не похоже на приватный ключ ssh: нужен весь файл от строки BEGIN до END');
            }
            $inner = array_slice($lines, 1, -1);
            $body = implode("\n", array_filter($inner, fn ($l) => ! str_contains($l, ':')));
            $kind = trim($m[1]);
            foreach ($inner as $l) {
                if (str_starts_with($l, 'Proc-Type:') && str_contains($l, 'ENCRYPTED')) {
                    throw ApiError::badRequest('ключ защищён парольной фразой: нужен ключ без неё');
                }
            }
            if ($kind === 'ENCRYPTED' || ($kind === 'OPENSSH' && self::opensshHasPassphrase($body))) {
                throw ApiError::badRequest('ключ защищён парольной фразой: нужен ключ без неё');
            }
            return [implode("\n", array_map('trim', $lines))."\n", 'key'];
        }
        $text = rtrim($text, "\n");
        if (str_contains($text, "\n")) {
            throw ApiError::badRequest('пароль не может состоять из нескольких строк');
        }
        if (strlen($text) > self::PASSWORD_MAX) {
            throw ApiError::badRequest('пароль слишком длинный');
        }
        return [$text."\n", 'password'];
    }
}
