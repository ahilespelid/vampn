<?php

namespace App\Support;

/** Реквизиты для оплаты подписки: проверка номера карты, телефона СБП и счёта Alipay (API приложений и веб-админка). */
final class Requisites
{
    public const ALIPAY_BANK = 'Alipay';

    public static function cleanAlipay(?string $v): ?string
    {
        if ($v === null || trim($v) === '') {
            return null;
        }
        $v = implode(' ', preg_split('/\s+/', trim($v)));
        if (! preg_match('/^[A-Za-z0-9+@._ -]{3,64}$/', $v)) {
            throw ApiError::badRequest('счёт Alipay: телефон с кодом страны, почта или ID');
        }
        return $v;
    }

    public static function cleanCard(?string $v): ?string
    {
        if ($v === null || trim($v) === '') {
            return null;
        }
        $digits = preg_replace('/\D/', '', $v);
        if (strlen($digits) < 13 || strlen($digits) > 19 || preg_match('/[^0-9 -]/', trim($v))) {
            throw ApiError::badRequest('номер карты: 13-19 цифр');
        }
        return $digits;
    }

    public static function cleanPhone(?string $v): ?string
    {
        if ($v === null || trim($v) === '') {
            return null;
        }
        $d = preg_replace('/\D/', '', $v);
        if (strlen($d) === 11 && in_array($d[0], ['7', '8'], true)) {
            return '+7'.substr($d, 1);
        }
        if (strlen($d) === 10) {
            return '+7'.$d;
        }
        throw ApiError::badRequest('телефон для СБП: +7 и 10 цифр');
    }
}
