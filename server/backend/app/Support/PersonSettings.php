<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/** Что владелец задал одному человеку (по почте): сколько у него ключей и стоит ли доступ на паузе. */
final class PersonSettings
{
    public const KEYS_MAX = 100;

    /** Личное число ключей; null - как у всех (KeyPool::limitFor). */
    public static function keyLimit(string $email): ?int
    {
        $v = self::row($email)?->key_limit;
        return $v === null ? null : (int) $v;
    }

    public static function setKeyLimit(string $email, ?int $limit): void
    {
        DB::table('person_settings')->updateOrInsert(['email' => Security::normalizeEmail($email)], ['key_limit' => $limit]);
    }

    /** С какого момента доступ на паузе; null - не на паузе. */
    public static function pausedAt(string $email): ?CarbonImmutable
    {
        $v = self::row($email)?->paused_at;
        return $v ? Time::parse($v) : null;
    }

    public static function pause(string $email, CarbonImmutable $now): void
    {
        DB::table('person_settings')->updateOrInsert(['email' => Security::normalizeEmail($email)], ['paused_at' => Time::db($now)]);
    }

    /** Снять паузу: оставшиеся дни (оплаченные и бесплатные) сдвигаются на столько, сколько она длилась. false - паузы не было. */
    public static function endPause(string $email, CarbonImmutable $now): bool
    {
        $email = Security::normalizeEmail($email);
        return DB::transaction(function () use ($email, $now): bool {
            $row = DB::table('person_settings')->where('email', $email)->lockForUpdate()->first();
            if (! $row?->paused_at) {
                return false;
            }
            $from = Time::parse($row->paused_at);
            $sec = max(0, $now->getTimestamp() - $from->getTimestamp());
            foreach (['paid_until', 'trial_until'] as $f) {
                DB::update("UPDATE users SET {$f}=DATE_ADD({$f}, INTERVAL ? SECOND),reminded_at=NULL WHERE email=? AND {$f}>?", [$sec, $email, Time::db($from)]);
            }
            DB::table('person_settings')->where('email', $email)->update(['paused_at' => null]);
            return true;
        });
    }

    /** Человек сменил почту целиком: заданное ему переезжает на новую. */
    public static function move(string $from, string $to): void
    {
        if (! self::row($to)) {
            DB::table('person_settings')->where('email', Security::normalizeEmail($from))->update(['email' => Security::normalizeEmail($to)]);
        }
    }

    private static function row(string $email): ?object
    {
        return DB::table('person_settings')->where('email', Security::normalizeEmail($email))->first();
    }
}
