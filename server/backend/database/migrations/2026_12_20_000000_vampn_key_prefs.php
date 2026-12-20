<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Ключи v2.
 * key_prefs - закрепление и своя подпись ключа у человека (почты): для своих ключей и для принятых от других.
 *   Ключ ищется по имени: при замене ключа имя то же, закрепление и подпись остаются.
 * key_shares.via += 'file' - передача файлом .vampn: тот же одноразовый код, что у QR, но живёт 7 дней.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS key_prefs (
  email       VARCHAR(255) NOT NULL,
  key_name    VARCHAR(64)  NOT NULL,
  pinned      TINYINT(1)   NOT NULL DEFAULT 0,
  label       VARCHAR(40)  NULL,
  updated_at  TIMESTAMP    NULL,
  PRIMARY KEY (email, key_name)
) ENGINE=InnoDB
SQL);
        DB::statement("ALTER TABLE key_shares MODIFY via ENUM('email','qr','file') NOT NULL");
    }

    public function down(): void
    {
        DB::statement("UPDATE key_shares SET via='qr' WHERE via='file'");
        DB::statement("ALTER TABLE key_shares MODIFY via ENUM('email','qr') NOT NULL");
        DB::statement('DROP TABLE IF EXISTS key_prefs');
    }
};
