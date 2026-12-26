<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Подключение людей.
 * access_codes - коды доступа: человек вводит код вместо оплаты, срабатывает один раз. months NULL - бесплатно, без срока.
 * app_settings - настройки подключения из админки; нет строки - действует значение по умолчанию (App\Support\Settings).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS access_codes (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code         VARCHAR(16)  NOT NULL,
  note         VARCHAR(120) NULL,
  months       TINYINT UNSIGNED NULL,
  created_by   VARCHAR(255) NOT NULL,
  created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  used_by      VARCHAR(255) NULL,
  used_at      TIMESTAMP    NULL,
  cancelled_at TIMESTAMP    NULL,
  UNIQUE KEY uq_access_code (code),
  KEY ix_access_used_by (used_by)
) ENGINE=InnoDB
SQL);
        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS app_settings (
  name       VARCHAR(32)  NOT NULL PRIMARY KEY,
  value      VARCHAR(255) NOT NULL,
  updated_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB
SQL);
    }

    public function down(): void
    {
        DB::statement('DROP TABLE IF EXISTS access_codes');
        DB::statement('DROP TABLE IF EXISTS app_settings');
    }
};
