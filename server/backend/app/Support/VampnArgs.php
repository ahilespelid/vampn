<?php

namespace App\Support;

/**
 * Разрешённые команды vampn и их аргументы - как build_argv в server/api/vampn_api/commands.py.
 * Тот же список проверяет и исполнитель на хосте (vampn jobs) перед запуском: в базу может попасть что угодно,
 * но выполнится только это.
 */
final class VampnArgs
{
    public const ROTATE_ARGS = ['', '--force', '1', '2', '--force 1', '--force 2'];
    public const ACCT_RE = '/^[a-z0-9][a-z0-9_-]{0,23}$/';
    public const CELL_MIN = 2;      // ячейки 2 и выше: у них есть сторож vampncell@N и ключ почты (spawnresume, mailkey)
    public const CELL_MAX = 30;
    public const SWAP_MIN = 1;      // ячейка 1 - такая же ячейка: заменить сервер, переименовать, убрать насовсем можно и у неё
    public const MOVE_MAX_NAMES = 50;
    public const HOURS_MAX = 720;
    public const MAIL_ARG = '/^[A-Za-z0-9._%+][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+$/';
    public const ALERT_TEST_ARG = 'test';
    /** логин на сервере своей ячейки (не root - через sudo) */
    public const LOGIN_RE = '/^[a-z_][a-z0-9_-]{0,31}$/';
    /** команды, которые vampn выполняет для одной ячейки (VAMPN_CELL=N) */
    public const CELL_SUBS = ['status', 'rotate', 'reboot', 'users', 'mirror', 'sync', 'resendall'];

    private static function isUint(string $s): bool
    {
        return $s !== '' && ctype_digit($s) && (string) (int) $s === $s;
    }

    public static function cellNumber(string $arg, int $lo): string
    {
        if (! self::isUint($arg) || (int) $arg < $lo || (int) $arg > self::CELL_MAX) {
            throw ApiError::badRequest('плохой номер ячейки');
        }
        return $arg;
    }

    public static function smallInt(string $text, int $lo, int $hi, string $what): string
    {
        if (! self::isUint($text) || (int) $text < $lo || (int) $text > $hi) {
            throw ApiError::badRequest($what);
        }
        return $text;
    }

    public static function publicIpv4(string $text): string
    {
        if (filter_var($text, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false || long2ip((int) ip2long($text)) !== $text) {
            throw ApiError::badRequest('плохой IP-адрес');
        }
        $first = (int) explode('.', $text)[0];
        if (filter_var($text, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_GLOBAL_RANGE) === false || ($first >= 224)) {
            throw ApiError::badRequest('нужен публичный IPv4-адрес сервера');
        }
        return $text;
    }

    private static function split(string $arg): array
    {
        $arg = trim($arg);
        return $arg === '' ? [] : preg_split('/\s+/', $arg);
    }

    private static function noArg(string $arg): void
    {
        if ($arg !== '') {
            throw ApiError::badRequest('команда без аргументов');
        }
    }

    /** @return list<string> аргументы vampn для разрешённой подкоманды; иначе ApiError 400 */
    public static function build(string $sub, string $arg = ''): array
    {
        switch ($sub) {
            case 'status': case 'server': case 'list': case 'resendall': case 'mailstatus':
                self::noArg($arg);
                return [$sub];
            case 'link': case 'keyconf': case 'keyconfs': case 'resend': case 'reissue': case 'del':
                if (! Security::validName($arg)) {
                    throw ApiError::badRequest('плохое имя пользователя');
                }
                return [$sub, $arg];
            case 'rotate':
                if (! in_array($arg, self::ROTATE_ARGS, true)) {
                    throw ApiError::badRequest('недопустимый параметр');
                }
                return array_merge([$sub], self::split($arg));
            case 'use':
                if (! in_array($arg, ['1', '2'], true)) {
                    throw ApiError::badRequest('недопустимый параметр');
                }
                return [$sub, $arg];
            case 'reboot':
                if (! in_array($arg, ['', 'hard'], true)) {
                    throw ApiError::badRequest('недопустимый параметр');
                }
                return $arg === '' ? [$sub] : [$sub, $arg];
            case 'emergency':
                if (! in_array($arg, ['on', 'off', 'status'], true)) {
                    throw ApiError::badRequest('недопустимый параметр');
                }
                return [$sub, $arg];
            case 'emergency-status': case 'emergency-test': case 'emergency-del':
                self::noArg($arg);
                return $sub === 'emergency-status' ? ['emergency', 'status', '--json'] : ['emergency', substr($sub, 10)];
            case 'emergency-add':
                $parts = self::split($arg);
                if (! $parts || count($parts) > 2) {
                    throw ApiError::badRequest('нужен IP сервера и, если нужно, порт ssh');
                }
                $out = ['emergency', 'add', self::publicIpv4($parts[0])];
                if (count($parts) === 2) {
                    array_push($out, '--port', self::smallInt($parts[1], 1, 65535, 'порт ssh: от 1 до 65535'));
                }
                return $out;
            // свои ячейки людей и закрепление ключа за ячейкой (кому что можно - проверяет контроллер: владелец - своё, суперадмин - всё)
            case 'owncell-add':
                // «IP ПОЧТА [ПОРТ [ЛОГИН]]»: пароль или ключ ssh vampn читает со стандартного ввода (в argv их нет)
                $parts = self::split($arg);
                if (count($parts) < 2 || count($parts) > 4) {
                    throw ApiError::badRequest('нужны IP сервера, почта владельца и, если нужно, порт ssh и логин');
                }
                if (! Security::validEmail($parts[1]) || ! preg_match(self::MAIL_ARG, $parts[1])) {
                    throw ApiError::badRequest('плохая почта');
                }
                $out = ['owncell', 'add', self::publicIpv4($parts[0]), '--owner', $parts[1]];
                if (count($parts) >= 3) {
                    array_push($out, '--port', self::smallInt($parts[2], 1, 65535, 'порт ssh: от 1 до 65535'));
                }
                if (count($parts) === 4) {
                    if (! preg_match(self::LOGIN_RE, $parts[3])) {
                        throw ApiError::badRequest('плохой логин: латиница в нижнем регистре, цифры, _ и -');
                    }
                    array_push($out, '--login', $parts[3]);
                }
                return $out;
            case 'owncell-list': case 'pins':
                self::noArg($arg);
                return $sub === 'pins' ? ['pins', '--json'] : ['owncell', 'list', '--json'];
            case 'owncell-status':
                return ['owncell', 'status', self::publicIpv4($arg), '--json'];
            case 'owncell-key':
                $parts = self::split($arg);
                if (count($parts) !== 3) {
                    throw ApiError::badRequest('нужны номер ячейки, имя ключа и почта владельца');
                }
                if (! Security::validName($parts[1]) || str_starts_with($parts[1], '-')) {
                    throw ApiError::badRequest('плохое имя пользователя');
                }
                if (! Security::validEmail($parts[2]) || ! preg_match(self::MAIL_ARG, $parts[2])) {
                    throw ApiError::badRequest('плохая почта');
                }
                return ['owncell', 'key', self::cellNumber($parts[0], self::CELL_MIN), $parts[1], $parts[2]];
            case 'owncell-del':
                return ['owncell', 'del', self::cellNumber($arg, self::CELL_MIN), '--yes'];
            case 'pin':
                $parts = self::split($arg);
                if (count($parts) !== 2 || ! Security::validName($parts[0]) || str_starts_with($parts[0], '-')) {
                    throw ApiError::badRequest('нужны имя ключа и номер ячейки');
                }
                return ['pin', $parts[0], self::cellNumber($parts[1], self::SWAP_MIN)];
            case 'unpin':
                if (! Security::validName($arg) || str_starts_with($arg, '-')) {
                    throw ApiError::badRequest('плохое имя пользователя');
                }
                return ['unpin', $arg];
            case 'cells':
                self::noArg($arg);
                return [$sub];
            case 'spawnstatus':
                self::noArg($arg);
                return [$sub, '40'];
            case 'spawn':
                if ($arg !== '' && ! preg_match(self::ACCT_RE, $arg)) {
                    throw ApiError::badRequest('плохое имя кабинета');
                }
                return $arg === '' ? [$sub] : [$sub, $arg];
            case 'pool':
                // сколько живых серверов держать; пусто - показать. Разрешить сторожу удалять серверы из админки нельзя
                return $arg === '' ? [$sub] : [$sub, self::smallInt($arg, 1, 50, 'сколько серверов держать: от 1 до 50')];
            case 'account-list':
                self::noArg($arg);
                return ['account', 'list', '--tsv'];
            case 'account-add': case 'account-default': case 'account-del':
                if (! preg_match(self::ACCT_RE, $arg)) {
                    throw ApiError::badRequest('плохое имя кабинета');
                }
                return ['account', substr($sub, 8), $arg];
            case 'celldel':
                if (! self::isUint($arg) || (int) $arg < self::SWAP_MIN || (int) $arg > self::CELL_MAX) {
                    throw ApiError::badRequest('плохой номер ячейки');
                }
                return [$sub, $arg, '--yes'];
            case 'cellname':
                // «N ИМЯ»: новая подпись ячейки (в списках, админках и приложениях)
                $parts = self::split($arg);
                if (count($parts) !== 2) {
                    throw ApiError::badRequest('нужны номер ячейки и имя');
                }
                if (! Cells::validCellName($parts[1])) {
                    throw ApiError::badRequest(Cells::CELL_NAME_HINT);
                }
                return [$sub, self::cellNumber($parts[0], self::SWAP_MIN), $parts[1]];
            case 'celltest':
                // проверка ячейки целиком (сервер, туннель homeserv, сам VPN через временный ключ); итог - JSON
                return [$sub, self::cellNumber($arg, self::SWAP_MIN), '--json'];
            case 'bots':
                return $arg === '' ? [$sub] : [$sub, self::cellNumber($arg, self::SWAP_MIN)];
            case 'cellswap':
                return [$sub, self::cellNumber($arg, self::SWAP_MIN), '--yes'];
            case 'cellswapabort':
                return [$sub, self::cellNumber($arg, self::SWAP_MIN)];
            case 'spawnresume': case 'mailkey':
                return [$sub, self::cellNumber($arg, self::CELL_MIN)];
            case 'users': case 'mirror': case 'sync': case 'snapshot': case 'deploy':
                self::noArg($arg);
                return [$sub];
            case 'move':
                $parts = self::split($arg);
                if (count($parts) < 2 || count($parts) > self::MOVE_MAX_NAMES + 1) {
                    throw ApiError::badRequest('нужны имена пользователей и номер ячейки');
                }
                $names = array_slice($parts, 0, -1);
                foreach ($names as $n) {
                    if (! Security::validName($n) || str_starts_with($n, '-')) {
                        throw ApiError::badRequest('плохое имя пользователя');
                    }
                }
                if (count(array_unique($names)) !== count($names)) {
                    throw ApiError::badRequest('плохое имя пользователя');
                }
                return array_merge([$sub], $names, [self::smallInt(end($parts), self::SWAP_MIN, self::CELL_MAX, 'плохой номер ячейки')]);
            case 'add':
                $parts = self::split($arg);
                if (! in_array(count($parts), [2, 3], true)) {
                    throw ApiError::badRequest('нужны имя, почта и, по желанию, номер ячейки');
                }
                [$name, $email] = $parts;
                if (! Security::validName($name) || str_starts_with($name, '-')) {
                    throw ApiError::badRequest('плохое имя пользователя');
                }
                if (! Security::validEmail($email) || ! preg_match(self::MAIL_ARG, $email)) {
                    throw ApiError::badRequest('плохая почта');
                }
                $out = [$sub, $name, $email];
                if (count($parts) === 3) {
                    $out[] = self::smallInt($parts[2], self::SWAP_MIN, self::CELL_MAX, 'плохой номер ячейки');
                }
                return $out;
            case 'mailtest':
                if (! Security::validEmail($arg) || ! preg_match(self::MAIL_ARG, $arg)) {
                    throw ApiError::badRequest('плохая почта');
                }
                return [$sub, $arg];
            case 'alert':
                if ($arg !== self::ALERT_TEST_ARG) {
                    throw ApiError::badRequest('команда alert разрешена только для проверки');
                }
                return [$sub, $arg];
            case 'rescue':
                $parts = self::split($arg);
                if (! $parts) {
                    throw ApiError::badRequest('нужен номер ячейки');
                }
                $out = [$sub, self::smallInt($parts[0], self::SWAP_MIN, self::CELL_MAX, 'плохой номер ячейки')];
                $rest = array_slice($parts, 1);
                if (count($rest) >= 2 && $rest[0] === '--hours') {
                    array_push($out, '--hours', self::smallInt($rest[1], 1, self::HOURS_MAX, 'порог: от 1 до '.self::HOURS_MAX.' часов'));
                    $rest = array_slice($rest, 2);
                }
                if ($rest === ['--dry']) {
                    $out[] = '--dry';
                } elseif ($rest) {
                    throw ApiError::badRequest('недопустимый параметр');
                }
                return $out;
            case 'adopt':
                $parts = self::split($arg);
                if (! $parts) {
                    throw ApiError::badRequest('нужен IP сервера');
                }
                $out = [$sub, self::publicIpv4($parts[0])];
                $rest = array_slice($parts, 1);
                if (count($rest) === 2 && $rest[0] === '--hours') {
                    array_push($out, '--hours', self::smallInt($rest[1], 1, self::HOURS_MAX, 'порог: от 1 до '.self::HOURS_MAX.' часов'));
                } elseif ($rest === ['--no-rescue']) {
                    $out[] = '--no-rescue';
                } elseif ($rest) {
                    throw ApiError::badRequest('недопустимый параметр');
                }
                return $out;
        }
        throw ApiError::badRequest('команда не разрешена');
    }

    public static function extractLink(string $output): string
    {
        foreach (preg_split('/\R/', $output) as $line) {
            $line = trim($line);
            if (str_starts_with($line, 'vpn://')) {
                return $line;
            }
        }
        throw ApiError::commandFailed('в ответе vampn нет ссылки vpn://');
    }
}
