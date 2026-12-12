<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use DateTimeInterface;

/** Время везде UTC без долей секунды; в базу - «Y-m-d H:i:s», в ответы - ISO с «Z», как у прежнего API. */
final class Time
{
    public static function now(): CarbonImmutable
    {
        return CarbonImmutable::now('UTC')->startOfSecond();
    }

    public static function db(?DateTimeInterface $t): ?string
    {
        return $t ? CarbonImmutable::instance($t)->utc()->format('Y-m-d H:i:s') : null;
    }

    public static function iso(?DateTimeInterface $t): ?string
    {
        return $t ? CarbonImmutable::instance($t)->utc()->format('Y-m-d\TH:i:s').'Z' : null;
    }

    public static function parse(mixed $v): ?CarbonImmutable
    {
        if ($v === null || $v === '') {
            return null;
        }
        if ($v instanceof DateTimeInterface) {
            return CarbonImmutable::instance($v)->utc();
        }
        return CarbonImmutable::parse((string) $v, 'UTC');
    }

    /** Столбцы времени в строках из базы превращаются в CarbonImmutable (UTC). */
    public static function isTimeColumn(string $name): bool
    {
        return str_ends_with($name, '_at') || str_ends_with($name, '_until') || str_ends_with($name, '_since')
            || in_array($name, ['ts', 'hour', 'period_from'], true);
    }

    public static function hourFloor(CarbonImmutable $t): CarbonImmutable
    {
        return $t->setTime((int) $t->format('H'), 0, 0);
    }
}
