<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Один ключ - одно устройство.
 * key_bindings - какое устройство заняло ключ. device NULL - ключ уже где-то стоит, но где - неизвестно (выдан до этого правила
 *   или прежней версии приложения): его займёт первое устройство, которое себя назовёт.
 * trial_devices - устройства, на которых бесплатные дни уже были: новая почта на том же телефоне их не получит.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS key_bindings (
  key_user_id INT UNSIGNED NOT NULL,
  device      CHAR(64)     NULL,
  device_name VARCHAR(40)  NULL,
  bound_at    TIMESTAMP    NULL,
  PRIMARY KEY (key_user_id),
  KEY key_bindings_device (device)
) ENGINE=InnoDB
SQL);
        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS trial_devices (
  device     CHAR(64)     NOT NULL,
  email      VARCHAR(255) NOT NULL,
  created_at TIMESTAMP    NULL,
  PRIMARY KEY (device)
) ENGINE=InnoDB
SQL);
        DB::statement('INSERT IGNORE INTO key_bindings (key_user_id) SELECT id FROM users WHERE active=1');
    }

    public function down(): void
    {
        DB::statement('DROP TABLE IF EXISTS trial_devices');
        DB::statement('DROP TABLE IF EXISTS key_bindings');
    }
};
