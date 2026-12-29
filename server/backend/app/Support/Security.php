<?php

namespace App\Support;

/** Почта, имена, коды входа и токены - как в server/api/vampn_api/security.py. */
final class Security
{
    public const EMAIL_RE = '/^[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}$/';
    public const NAME_RE = '/^[A-Za-z0-9._-]{1,32}$/';

    public static function normalizeEmail(?string $email): string
    {
        return strtolower(trim((string) $email));
    }

    public static function validEmail(?string $email): bool
    {
        return is_string($email) && preg_match(self::EMAIL_RE, $email) === 1 && strlen($email) <= 255;
    }

    public static function validName(?string $name): bool
    {
        return is_string($name) && preg_match(self::NAME_RE, $name) === 1;
    }

    public static function newCode(): string
    {
        return sprintf('%04d', random_int(0, 9999));
    }

    public static function hashCode(string $secret, string $email, string $code): string
    {
        return hash_hmac('sha256', $email.':'.$code, $secret);
    }

    public static function checkCode(string $secret, string $email, string $code, string $storedHash): bool
    {
        return hash_equals($storedHash, self::hashCode($secret, $email, $code));
    }

    /** Код по его хешу: повторное письмо шлёт тот же код, а в базе он хранится только хешем. Кодов 10 000, перебор занимает миллисекунды. */
    public static function findCode(string $secret, string $email, string $storedHash): ?string
    {
        for ($i = 0; $i < 10000; $i++) {
            $code = sprintf('%04d', $i);
            if (self::checkCode($secret, $email, $code, $storedHash)) {
                return $code;
            }
        }
        return null;
    }

    public const PASSWORD_MIN = 5;
    public const PASSWORD_MAX = 128;

    /** Почему пароль не годится; null - годится. От 5 латинских знаков: буквы, цифры, ! @ и прочие; цифра не обязательна (пароль как почта годится), кириллицы и пробелов нет. */
    public static function weakPassword(string $password): ?string
    {
        return preg_match('/^[\x21-\x7e]{'.self::PASSWORD_MIN.',}$/D', $password)
            ? null : 'Пароль: от '.self::PASSWORD_MIN.' знаков: латинские буквы, цифры и знаки вроде ! и @';
    }

    /** Пароль набрали в русской раскладке: латинские буквы с тех же клавиш. */
    public static function latinKeys(string $password): string
    {
        $ru = mb_str_split('йцукенгшщзхъфывапролджэячсмитьбюёіїєЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮЁІЇЄ');
        $en = str_split('qwertyuiop[]asdfghjkl;\'zxcvbnm,.`s]\'QWERTYUIOP{}ASDFGHJKL:"ZXCVBNM<>~S}"');
        return strtr($password, array_combine($ru, $en));
    }

    /** Перед bcrypt - HMAC: bcrypt видит только первые 72 байта, а пароль бывает длиннее. */
    private static function passwordDigest(string $password): string
    {
        return base64_encode(hash_hmac('sha256', $password, 'vampn-password', true));
    }

    public static function hashPassword(string $password): string
    {
        return password_hash(self::passwordDigest($password), PASSWORD_BCRYPT, ['cost' => (int) config('vampn.password_cost')]);
    }

    public static function checkPassword(string $password, string $hash): bool
    {
        return password_verify(self::passwordDigest($password), $hash);
    }

    /** То же, что secrets.token_urlsafe(n) в Python: base64url без «=». */
    public static function tokenUrlsafe(int $bytes = 32): string
    {
        return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '=');
    }

    public static function newToken(): string
    {
        return self::tokenUrlsafe(32);
    }

    public static function hashToken(string $token): string
    {
        return hash('sha256', $token);
    }
}
