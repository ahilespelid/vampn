<?php

namespace App\Support;

/** Почта, имена, коды входа и токены - как в server/api/vampn_api/security.py. */
final class Security
{
    public const EMAIL_RE = '/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/';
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
