<?php

namespace App\Support;

use Carbon\CarbonImmutable;

/** Подписка vampn: тарифы, состояние учётки, красивые имена, чеки, тексты писем (server/api/vampn_api/subscriptions.py). */
final class Subs
{
    /** месяцев => цена за месяц, рублей */
    public const PLANS = [1 => 250, 3 => 200, 12 => 180];
    public const REMIND_DAYS = 3;
    /** admin - суперадмин; exempt - «без подписки»; active - оплачено */
    public const ALLOWED_STATES = ['admin', 'exempt', 'active'];
    /** ключом можно пользоваться; free - бесплатный ключ при регистрации: он один, новые и передача - с подпиской */
    public const WORKING_STATES = [...self::ALLOWED_STATES, 'free'];
    public const NAME_MAX = 15;

    public const ADJECTIVES = [
        'amber', 'aqua', 'azure', 'bold', 'brave', 'bright', 'calm', 'coral', 'cosmic', 'crisp', 'dawn', 'dusky',
        'ember', 'frosty', 'gentle', 'golden', 'happy', 'honey', 'ivory', 'jade', 'jolly', 'keen', 'lucky', 'lunar',
        'maple', 'merry', 'minty', 'misty', 'noble', 'ocean', 'olive', 'pearl', 'polar', 'quiet', 'rapid', 'ruby',
        'sage', 'silent', 'silver', 'snowy', 'solar', 'sunny', 'swift', 'topaz', 'velvet', 'vivid', 'warm', 'wild',
        'witty', 'zesty',
    ];
    public const NOUNS = [
        'badger', 'bear', 'bison', 'crane', 'deer', 'dolphin', 'eagle', 'falcon', 'ferret', 'finch', 'fox', 'gecko',
        'heron', 'ibis', 'jaguar', 'koala', 'lark', 'lemur', 'lion', 'lynx', 'marten', 'mink', 'moose', 'newt',
        'orca', 'otter', 'owl', 'panda', 'puffin', 'quail', 'raven', 'robin', 'sable', 'seal', 'sparrow', 'stork',
        'swan', 'tiger', 'toucan', 'trout', 'walrus', 'whale', 'wolf', 'wren', 'yak', 'zebra',
    ];

    /** тип => [расширение, проверка начала файла] */
    private static function receiptTypes(): array
    {
        return [
            'image/jpeg' => ['jpg', fn ($b) => substr($b, 0, 3) === "\xff\xd8\xff"],
            'image/png' => ['png', fn ($b) => substr($b, 0, 8) === "\x89PNG\r\n\x1a\n"],
            'image/webp' => ['webp', fn ($b) => substr($b, 0, 4) === 'RIFF' && substr($b, 8, 4) === 'WEBP'],
            'image/heic' => ['heic', fn ($b) => substr($b, 4, 4) === 'ftyp' && in_array(substr($b, 8, 4), ['heic', 'heix', 'mif1', 'msf1', 'hevc'], true)],
        ];
    }

    public static function plansView(): array
    {
        $out = [];
        foreach (self::PLANS as $m => $p) {
            $out[] = ['months' => $m, 'per_month' => $p, 'total' => $m * $p];
        }
        return $out;
    }

    public static function planTotal(int $months): int
    {
        if (! isset(self::PLANS[$months])) {
            throw ApiError::badRequest('нет такого тарифа');
        }
        return $months * self::PLANS[$months];
    }

    /** Календарные месяцы: 31 января + 1 месяц = 28/29 февраля. */
    public static function addMonths(CarbonImmutable $start, int $months): CarbonImmutable
    {
        return $start->addMonthsNoOverflow($months);
    }

    public static function accountState(array $user, CarbonImmutable $now): string
    {
        if (empty($user['active']) && ($user['revoked_reason'] ?? null) === KeyPool::OWNER_REVOKED) {
            return 'paused';   // владелец сам отозвал ключ: про подписку тут нечего сказать
        }
        if (($user['role'] ?? null) === 'admin') {
            return 'admin';
        }
        if (! empty($user['subscription_exempt'])) {
            return 'exempt';
        }
        if (empty($user['active'])) {
            return ($user['revoked_reason'] ?? null) === 'awaiting_payment' ? 'pending' : 'suspended';
        }
        $paid = $user['paid_until'] ?? null;
        return $paid && $paid > $now ? 'active' : (! empty($user['free']) ? 'free' : 'unpaid');
    }

    public static function subscriptionView(array $user, CarbonImmutable $now): array
    {
        return ['state' => self::accountState($user, $now), 'paid_until' => Time::iso($user['paid_until'] ?? null),
            'exempt' => ! empty($user['subscription_exempt'])];
    }

    /** Красивое уникальное имя вида amber-fox (до 15 символов). $taken(name) - занято ли. */
    public static function prettyName(callable $taken): string
    {
        $pairs = [];
        foreach (self::ADJECTIVES as $a) {
            foreach (self::NOUNS as $n) {
                if (strlen($a) + 1 + strlen($n) <= self::NAME_MAX) {
                    $pairs[] = $a.'-'.$n;
                }
            }
        }
        for ($i = 0; $i < 60; $i++) {
            $name = $pairs[random_int(0, count($pairs) - 1)];
            if (! $taken($name)) {
                return $name;
            }
        }
        for ($i = 0; $i < 200; $i++) {
            $name = substr($pairs[random_int(0, count($pairs) - 1)], 0, self::NAME_MAX - 2).sprintf('%02d', random_int(0, 99));
            if (! $taken($name)) {
                return $name;
            }
        }
        throw ApiError::error('не удалось подобрать свободное имя, повторите');
    }

    /** @return array{0: string, 1: string, 2: string} байты, тип, расширение; тип проверяется по содержимому */
    public static function decodeReceipt(?string $imageB64, ?string $mime, int $maxBytes): array
    {
        $mime = strtolower(trim((string) $mime));
        if ($mime === 'image/jpg') {
            $mime = 'image/jpeg';
        }
        $types = self::receiptTypes();
        if (! isset($types[$mime])) {
            throw ApiError::badRequest('чек должен быть картинкой: JPEG, PNG, WEBP или HEIC');
        }
        $text = trim((string) $imageB64);
        if (str_starts_with($text, 'data:') && str_contains(substr($text, 0, 64), ',')) {
            $text = explode(',', $text, 2)[1];
        }
        $mb = intdiv($maxBytes, 1024 * 1024);
        if (strlen($text) > intdiv($maxBytes * 4, 3) + 8) {
            throw ApiError::tooLarge("картинка слишком большая: до {$mb} МБ");
        }
        $data = base64_decode($text, true);
        if ($data === false || preg_match('/[^A-Za-z0-9+\/=]/', $text)) {
            throw ApiError::badRequest('картинка повреждена');
        }
        if ($data === '') {
            throw ApiError::badRequest('пустая картинка');
        }
        if (strlen($data) > $maxBytes) {
            throw ApiError::tooLarge("картинка слишком большая: до {$mb} МБ");
        }
        [$ext, $check] = $types[$mime];
        if (! $check($data)) {
            throw ApiError::badRequest('файл не похож на картинку '.strtoupper($ext));
        }
        return [$data, $mime, $ext];
    }

    public static function saveReceipt(string $dir, int $orderId, string $data, string $ext): string
    {
        if (! is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        $name = sprintf('order-%d-%s.%s', $orderId, bin2hex(random_bytes(8)), $ext);
        $path = $dir.'/'.$name;
        $fh = @fopen($path, 'xb');
        if ($fh === false) {
            throw ApiError::error('не удалось сохранить чек');
        }
        fwrite($fh, $data);
        fclose($fh);
        @chmod($path, 0600);
        return $name;
    }

    public static function receiptPath(string $dir, ?string $fileName): ?string
    {
        if (! $fileName || str_contains($fileName, '/') || str_contains($fileName, '\\') || str_starts_with($fileName, '.')) {
            return null;
        }
        $path = $dir.'/'.$fileName;
        return is_file($path) ? $path : null;
    }

    private static function keysWord(array $names): string
    {
        return sprintf(count($names) === 1 ? 'ключа «%s»' : 'ключей «%s»', implode('», «', $names));
    }

    public static function remindText(array|string $names, CarbonImmutable $paidUntil): string
    {
        $names = (array) $names;
        return sprintf("Подписка vampn для %s заканчивается %s (UTC).\n\n"
            ."Продлить можно в приложении vampn: экран ключей, «продлить подписку». "
            ."После окончания срока %s, а после оплаты заработает снова.\n",
            self::keysWord($names), $paidUntil->format('d.m.Y H:i'), count($names) === 1 ? 'ключ отключится' : 'ключи отключатся');
    }

    /** Подписку снял суперадмин: ключи отключены, вход в приложение остаётся - можно оплатить снова. */
    public static function cancelledText(array|string $names): string
    {
        $names = (array) $names;
        return sprintf("Подписка vampn для %s снята администратором, %s.\n\n"
            ."Оформить подписку снова можно в приложении vampn: после оплаты ключ заработает.\n",
            self::keysWord($names), count($names) === 1 ? 'ключ отключён' : 'ключи отключены');
    }

    public static function expiredText(array|string $names): string
    {
        $names = (array) $names;
        return sprintf("Подписка vampn для %s закончилась, %s.\n\n"
            ."Продлить подписку можно в приложении vampn: после оплаты ключ придёт снова.\n",
            self::keysWord($names), count($names) === 1 ? 'ключ отключён' : 'ключи отключены');
    }
}
