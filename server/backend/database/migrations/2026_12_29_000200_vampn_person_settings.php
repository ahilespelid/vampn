<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Что владелец задаёт одному человеку в админке: своё число ключей (NULL - как у всех) и паузу (дни не идут, ключи выключены).
 * user_events.event += 'key_limit': сколько ключей было разрешено и сколько стало.
 */
return new class extends Migration
{
    private const BEFORE = "'created','email_changed','revoked','restored','role_changed','conflict','paid','exempt_changed','replaced','subscription_changed'";

    public function up(): void
    {
        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS person_settings (
  email     VARCHAR(255)      NOT NULL,
  key_limit SMALLINT UNSIGNED NULL,
  paused_at TIMESTAMP         NULL,
  PRIMARY KEY (email)
) ENGINE=InnoDB
SQL);
        DB::statement('ALTER TABLE user_events MODIFY event ENUM('.self::BEFORE.",'key_limit') NOT NULL");
    }

    public function down(): void
    {
        DB::statement("DELETE FROM user_events WHERE event='key_limit'");
        DB::statement('ALTER TABLE user_events MODIFY event ENUM('.self::BEFORE.') NOT NULL');
        DB::statement('DROP TABLE IF EXISTS person_settings');
    }
};
