<?php

namespace App\Support;

use Carbon\CarbonImmutable;

/**
 * Ключи человека и передача ключа другу (server/api/vampn_api/keypool.py).
 * Человек - это почта: сам выпускает до KEY_LIMIT ключей (сверх них выдаёт только суперадмин), принимать ключи от других
 * может сколько угодно. Ключ передаётся другу целиком: по почте, QR-кодом (10 минут) или файлом .vampn (7 дней).
 */
final class KeyPool
{
    public const KEY_LIMIT = 3;
    public const QR_TTL_MINUTES = 10;
    public const FILE_TTL_DAYS = 7;
    /** передачи по одноразовому коду: QR на экране и файл .vampn */
    public const TOKEN_VIAS = ['qr', 'file'];
    public const FILE_FORMAT = 'vampn-key';
    public const LABEL_MAX = 40;
    public const QR_PREFIX = 'vampn://share/';
    public const TOKEN_RE = '/^[A-Za-z0-9_-]{16,64}$/';
    public const LIVE = ['offered', 'accepted'];
    /** причины отзыва, при которых человек остаётся в приложении: ключа нет, но можно войти и оплатить */
    public const PAY_REASONS = ['awaiting_payment', 'payment_rejected', 'subscription_expired'];
    /** владелец сам отозвал свой ключ: не работает, но остаётся его ключом (место из трёх занято), вернуть может он сам */
    public const OWNER_REVOKED = 'revoked_by_owner';
    /**
     * Человек удалил свой единственный ключ: ключа нет и место свободно, но вход, подписка и остаток бесплатных дней остаются.
     * «Новый ключ» включает эту же строку снова, с новыми ключами шифрования.
     */
    public const REMOVED = 'removed_by_owner';
    /** админ заблокировал человека: все ключи отключены, войти и зарегистрироваться этой почтой нельзя, пока не разблокируют */
    public const BLOCKED = 'blocked';
    /** админ поставил доступ на паузу: ключ не работает, дни не идут (PersonSettings::pausedAt), вход остаётся; включит админ или оплата */
    public const PAUSED = 'paused_by_admin';
    /** ключ ушёл насовсем: удалён (место свободно) или заменён новым (строка истории имя.ММДД) - не возвращается */
    public const GONE_REASONS = ['deleted', 'replaced'];

    /** Причины, при которых неработающий ключ всё ещё ключ человека (в его списке и в счёте трёх). */
    public static function poolReasons(): array
    {
        return [...self::PAY_REASONS, self::OWNER_REVOKED, self::REMOVED, self::PAUSED];
    }

    public static function inPool(?array $user): bool
    {
        return (bool) $user && (! empty($user['active']) || in_array($user['revoked_reason'] ?? null, self::poolReasons(), true));
    }

    /** Удалён или заменён: в списках суперадмина - только в истории, вернуть нельзя. */
    public static function gone(?array $user): bool
    {
        return (bool) $user && empty($user['active']) && in_array($user['revoked_reason'] ?? null, self::GONE_REASONS, true);
    }

    public static function pool(array $keys): array
    {
        return array_values(array_filter($keys, fn ($k) => self::inPool($k)));
    }

    /** Свой ключ своей ячейки человека (до OwnCells::KEYS_MAX): в счёт трёх не идёт. */
    public static function isOwnCell(?array $user): bool
    {
        return (bool) $user && ! empty($user['own_cell']);
    }

    /** Ключи человека в счёте трёх: без своих ключей его своих ячеек. */
    public static function counted(array $keys): array
    {
        return array_values(array_filter(self::pool($keys), fn ($k) => ! self::isOwnCell($k) && ! self::removed($k)));
    }

    public static function removed(?array $user): bool
    {
        return (bool) $user && empty($user['active']) && ($user['revoked_reason'] ?? null) === self::REMOVED;
    }

    public static function paused(?array $user): bool
    {
        return (bool) $user && empty($user['active']) && ($user['revoked_reason'] ?? null) === self::PAUSED;
    }

    /** Что включить после оплаты: ключи, которые её ждали или стояли на паузе; ключей у человека нет совсем - удалённый. */
    public static function toTurnOn(array $keys): array
    {
        $pool = self::pool($keys);
        $wait = array_filter($pool, fn ($k) => empty($k['active']) && in_array($k['revoked_reason'], [...self::PAY_REASONS, self::PAUSED], true));
        $rest = array_filter($pool, fn ($k) => ! self::removed($k));
        return array_values($wait ?: ($rest ? [] : array_slice($pool, 0, 1)));
    }

    /**
     * Сколько ключей человек выпускает сам: KEY_LIMIT, если владелец не поменял в админке; суперадмин - без предела.
     * Своё число человеку админ задаёт в карточке (PersonSettings). Кому доступ дан навсегда («без подписки» на любом из $keys) - open_key_limit.
     */
    public static function limitFor(bool $isAdmin, array $keys = []): ?int
    {
        if ($isAdmin) {
            return null;
        }
        $email = (string) ($keys[0]['email'] ?? '');
        return ($email !== '' ? PersonSettings::keyLimit($email) : null) ?? self::usualLimit($keys);
    }

    /** Сколько ключей у всех на таких же условиях. */
    public static function usualLimit(array $keys): int
    {
        return Settings::int(self::inheritedSubscription($keys)[0] ? 'open_key_limit' : 'key_limit');
    }

    /** Подписки нет, есть только бесплатный ключ при регистрации. */
    public static function onlyFree(array $keys, CarbonImmutable $now): bool
    {
        $states = array_map(fn ($k) => Subs::accountState($k, $now), self::pool($keys));
        return in_array('free', $states, true) && ! array_intersect($states, Subs::ALLOWED_STATES);
    }

    /** Может ли человек сейчас создать себе ещё один ключ, ничего не удаляя и не доплачивая. */
    public static function canCreate(bool $isAdmin, array $keys, CarbonImmutable $now): bool
    {
        if ($isAdmin) {
            return true;
        }
        if (array_filter($keys, fn ($k) => self::paused($k))) {
            return false;
        }
        $states = array_map(fn ($k) => Subs::accountState($k, $now), self::pool($keys));
        $limit = array_intersect($states, Subs::ALLOWED_STATES) ? self::limitFor(false, $keys) : (self::onlyFree($keys, $now) ? 1 : 0);
        return count(self::counted($keys)) < $limit;
    }

    /** «1 ключ», «3 ключа», «5 ключей» */
    public static function count(int $n): string
    {
        $d = $n % 100 > 10 && $n % 100 < 20 ? 0 : $n % 10;
        return $n.($d === 1 ? ' ключ' : ($d >= 2 && $d <= 4 ? ' ключа' : ' ключей'));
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

    /**
     * Код скопированного ключа: считается из номера передачи, поэтому, пока ключ не вставили, «Скопировать» даёт тот же
     * код, а уже отправленный продолжает работать. В базе, как и раньше, только хеш.
     */
    public static function shareToken(int $shareId): string
    {
        $raw = hash_hmac('sha256', 'vampn-share:'.$shareId, (string) config('app.key'), true);
        return rtrim(strtr(base64_encode(substr($raw, 0, 18)), '+/', '-_'), '=');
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

    /** Передача по коду (QR или файл), код которой просрочен. */
    public static function liveQrExpired(array $share, CarbonImmutable $now): bool
    {
        return in_array($share['via'], self::TOKEN_VIAS, true) && $share['status'] === 'offered'
            && (empty($share['token_expires_at']) || $share['token_expires_at'] <= $now);
    }

    /** Код из содержимого файла .vampn (JSON с format=vampn-key); не файл - null. */
    public static function codeFromFile(string $text): ?string
    {
        $text = trim($text);
        if ($text === '' || $text[0] !== '{') {
            return null;
        }
        $j = json_decode($text, true);
        return (is_array($j) && ($j['format'] ?? null) === self::FILE_FORMAT && is_string($j['code'] ?? null)) ? $j['code'] : null;
    }

    /** Какое устройство человек выбрал для ключа. */
    public const KINDS = ['phone', 'tablet', 'laptop'];

    /** Телевизор и роутер убраны 28.12.2026; старые приложения их ещё присылают - считаем, что вид не выбран. */
    public const OLD_KINDS = ['tv', 'router'];

    /** Закрепление, подпись и устройство ключа - как их видит приложение; $p - строка key_prefs или null. */
    public static function prefsView(?array $p): array
    {
        return ['pinned' => (bool) ($p['pinned'] ?? false), 'label' => $p['label'] ?? null, 'kind' => in_array($p['kind'] ?? null, self::KINDS, true) ? $p['kind'] : null,
            'device' => $p['device'] ?? null, 'device_at' => Time::iso($p['device_at'] ?? null)];
    }

    /** Подпись ключа от человека: без переводов строк и управляющих символов, до LABEL_MAX знаков; пусто - null. */
    public static function cleanLabel(?string $label): ?string
    {
        $label = trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', (string) $label) ?? '');
        $label = preg_replace('/\s+/u', ' ', $label) ?? '';
        return $label === '' ? null : mb_substr($label, 0, self::LABEL_MAX);
    }

    /**
     * Содержимое файла .vampn: открыть его в любом приложении vampn (или на сайте) = принять ключ.
     * Внутри нет настроек туннеля, только одноразовый код передачи и адрес сервера.
     */
    public static function filePayload(string $token, string $name, ?string $profile, string $fromEmail, string $server, CarbonImmutable $expires): array
    {
        return ['format' => self::FILE_FORMAT, 'version' => 1, 'name' => $name, 'profile' => $profile, 'from' => $fromEmail,
            'server' => $server, 'code' => self::QR_PREFIX.$token, 'expires_at' => Time::iso($expires)];
    }

    /** Имя ключа, как его видит человек: «ячейка-пользователь» (vampn1-anna); пока ячейки нет - null. */
    public static function profile(?array $user): ?string
    {
        $cell = $user['cell'] ?? null;
        return $cell ? sprintf('vampn%d-%s', (int) $cell, $user['name']) : null;
    }
}
