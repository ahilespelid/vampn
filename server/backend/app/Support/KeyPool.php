<?php

namespace App\Support;

use Carbon\CarbonImmutable;

/**
 * Ключи человека и передача ключа другу (server/api/vampn_api/keypool.py).
 * Человек - это почта, у него до KEY_LIMIT действующих ключей; ключ передаётся другу целиком.
 */
final class KeyPool
{
    public const KEY_LIMIT = 3;
    public const QR_TTL_MINUTES = 10;
    public const QR_PREFIX = 'vampn://share/';
    public const TOKEN_RE = '/^[A-Za-z0-9_-]{16,64}$/';
    public const LIVE = ['offered', 'accepted'];
    /** причины отзыва, при которых человек остаётся в приложении: ключа нет, но можно войти и оплатить */
    public const PAY_REASONS = ['awaiting_payment', 'payment_rejected', 'subscription_expired'];

    public static function inPool(?array $user): bool
    {
        return (bool) $user && (! empty($user['active']) || in_array($user['revoked_reason'] ?? null, self::PAY_REASONS, true));
    }

    public static function pool(array $keys): array
    {
        return array_values(array_filter($keys, fn ($k) => self::inPool($k)));
    }

    public static function limitFor(bool $isAdmin): ?int
    {
        return $isAdmin ? null : self::KEY_LIMIT;
    }

    /** @return array{0: bool, 1: ?CarbonImmutable} «без подписки» и срок для нового ключа - как у остальных ключей человека */
    public static function inheritedSubscription(array $keys): array
    {
        $live = self::pool($keys);
        $exempt = false;
        $paid = null;
        foreach ($live as $k) {
            $exempt = $exempt || ! empty($k['subscription_exempt']);
            if (! empty($k['paid_until']) && ($paid === null || $k['paid_until'] > $paid)) {
                $paid = $k['paid_until'];
            }
        }
        return [$exempt, $paid];
    }

    /** @return array{0: string, 1: string} одноразовый код QR и его хеш */
    public static function newToken(): array
    {
        $token = Security::tokenUrlsafe(18);
        return [$token, self::tokenHash($token)];
    }

    public static function tokenHash(string $token): string
    {
        return hash('sha256', $token);
    }

    /** Код из QR: «vampn://share/КОД» или сам КОД; null - это не код ключа vampn. */
    public static function tokenFromText(?string $text): ?string
    {
        $text = trim((string) $text);
        if (str_starts_with($text, self::QR_PREFIX)) {
            $text = substr($text, strlen(self::QR_PREFIX));
        }
        $text = trim($text, '/');
        return preg_match(self::TOKEN_RE, $text) ? $text : null;
    }

    public static function liveQrExpired(array $share, CarbonImmutable $now): bool
    {
        return $share['via'] === 'qr' && $share['status'] === 'offered'
            && (empty($share['token_expires_at']) || $share['token_expires_at'] <= $now);
    }

    /** Имя ключа, как его видит человек: «ячейка-пользователь» (vampn1-anna); пока ячейки нет - null. */
    public static function profile(?array $user): ?string
    {
        $cell = $user['cell'] ?? null;
        return $cell ? sprintf('vampn%d-%s', (int) $cell, $user['name']) : null;
    }
}
