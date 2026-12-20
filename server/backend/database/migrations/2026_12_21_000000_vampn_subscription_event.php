<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * user_events.event += 'subscription_changed': суперадмин сам меняет срок подписки человека
 * (продлить на N месяцев, до даты, снять срок, снять подписку с отключением ключей). В истории: было → стало.
 */
return new class extends Migration
{
    private const BEFORE = "'created','email_changed','revoked','restored','role_changed','conflict','paid','exempt_changed','replaced'";

    public function up(): void
    {
        DB::statement('ALTER TABLE user_events MODIFY event ENUM('.self::BEFORE.",'subscription_changed') NOT NULL");
    }

    public function down(): void
    {
        DB::statement("UPDATE user_events SET event='paid' WHERE event='subscription_changed'");
        DB::statement('ALTER TABLE user_events MODIFY event ENUM('.self::BEFORE.') NOT NULL');
    }
};
