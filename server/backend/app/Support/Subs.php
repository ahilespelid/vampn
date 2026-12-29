<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Crypt;

/** Подписка vampn: тарифы, состояние учётки, красивые имена, чеки, тексты писем (server/api/vampn_api/subscriptions.py). */
final class Subs
{
    /** Начало файла зашифрованного чека; ключ - APP_KEY. */
    private const RECEIPT_SEALED = "VAMPN-RECEIPT-1\n";

    /** месяцев => цена за месяц, рублей */
    public const PLANS = [1 => 250, 3 => 200, 12 => 180];
    /** за сколько дней до конца подписки или бесплатных дней уходит письмо-напоминание; второе письмо - при отключении */
    public const REMIND_DAYS = 3;
    /** бесплатные дни: один раз на человека, один ключ */
    public const TRIAL_DAYS = 14;
    /** admin - суперадмин; exempt - «без подписки»; active - оплачено */
    public const ALLOWED_STATES = ['admin', 'exempt', 'active'];
    /** ключом можно пользоваться; free - бесплатные дни (или прежний ключ за регистрацию, он без срока): ключ один, новые и передача - с подпиской */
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
        if ((empty($user['active']) && ($user['revoked_reason'] ?? null) === KeyPool::BLOCKED) || KeyPool::paused($user)) {
            return 'suspended';   // заблокирован или на паузе: «без подписки» уже ничего не открывает
        }
        if (($user['role'] ?? null) === 'admin') {
            return 'admin';
        }
        if (! empty($user['subscription_exempt'])) {
            return 'exempt';
        }
        $paid = $user['paid_until'] ?? null;
        if (KeyPool::removed($user)) {   // ключа нет, но что оплачено или дано бесплатно, то осталось
            return $paid && $paid > $now ? 'active' : (self::freeNow($user, $now) ? 'free' : 'suspended');
        }
        if (empty($user['active'])) {
            return ($user['revoked_reason'] ?? null) === 'awaiting_payment' ? 'pending' : 'suspended';
        }
        return $paid && $paid > $now ? 'active' : (self::freeNow($user, $now) ? 'free' : 'unpaid');
    }

    /** Бесплатные дни идут; у прежних бесплатных ключей срока нет. */
    private static function freeNow(array $user, CarbonImmutable $now): bool
    {
        return ! empty($user['free']) && (empty($user['trial_until']) || $user['trial_until'] > $now);
    }

    public static function subscriptionView(array $user, CarbonImmutable $now): array
    {
        return ['state' => self::accountState($user, $now), 'paid_until' => Time::iso($user['paid_until'] ?? null),
            'trial_until' => Time::iso($user['trial_until'] ?? null), 'exempt' => ! empty($user['subscription_exempt']), 'on_pause' => KeyPool::paused($user)];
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

    /** Чек как его прислали. Старые чеки лежат открытыми, пока их не закрыла команда vampn:seal-receipts. */
    public static function readReceipt(string $path): string
    {
        $raw = (string) file_get_contents($path);
        return str_starts_with($raw, self::RECEIPT_SEALED) ? Crypt::decryptString(substr($raw, strlen(self::RECEIPT_SEALED))) : $raw;
    }

    /** Зашифровать чеки, сохранённые раньше. Возвращает, сколько закрыто. */
    public static function sealReceipts(string $dir): int
    {
        $n = 0;
        foreach (glob($dir.'/order-*') ?: [] as $path) {
            $raw = (string) @file_get_contents($path);
            if ($raw === '' || str_ends_with($path, '.part') || str_starts_with($raw, self::RECEIPT_SEALED)) {
                continue;
            }
            $sealed = self::RECEIPT_SEALED.Crypt::encryptString($raw);
            // сначала рядом, потом на место: оборвалось посередине - прежний чек цел
            if (@file_put_contents($path.'.part', $sealed) === strlen($sealed) && @chmod($path.'.part', 0600) && @rename($path.'.part', $path)) {
                $n++;
            }
        }
        return $n;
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

    public static function trialRemindText(CarbonImmutable $until): string
    {
        return sprintf("Бесплатные дни в vampn закончатся %s (UTC), и VPN отключится.\n\n"
            ."Чтобы пользоваться дальше, оформите подписку в приложении: «Настройки», «Подписка и оплата». "
            ."Или вставьте ключ, который вам передал другой человек.\n", $until->format('d.m.Y H:i'));
    }

    public static function trialEndedText(): string
    {
        return "Бесплатные дни в vampn закончились, VPN отключён.\n\n"
            ."Чтобы пользоваться дальше, оформите подписку в приложении: «Настройки», «Подписка и оплата». "
            ."Или вставьте ключ, который вам передал другой человек.\n";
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
