<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Свои ячейки людей.
 * own_cell_requests - заявка на свою ячейку: кто, какой сервер, какое условие и когда принял, каким заданием vampn ушла.
 *   Пароль и ключ ssh сюда не попадают (они идут заданию через файл секрета и нигде не хранятся).
 * users.own_cell - номер своей ячейки, если это свой ключ ячейки человека (до 30 сверх обычных трёх; в счёт трёх не идёт).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS own_cell_requests (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email          VARCHAR(255) NOT NULL,
  ip             VARCHAR(45)  NOT NULL,
  ssh_port       SMALLINT UNSIGNED NOT NULL DEFAULT 22,
  ssh_login      VARCHAR(32)  NOT NULL DEFAULT 'root',
  terms_version  VARCHAR(16)  NOT NULL,
  terms_accepted_at TIMESTAMP NOT NULL,
  job_id         BIGINT UNSIGNED NULL,
  created_at     TIMESTAMP NULL,
  KEY ix_ocr_email (email, id),
  KEY ix_ocr_ip (ip)
) ENGINE=InnoDB
SQL);
        $has = DB::selectOne("SELECT COUNT(*) AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'own_cell'");
        if ((int) $has->c === 0) {
            DB::statement('ALTER TABLE users ADD COLUMN own_cell SMALLINT UNSIGNED NULL');
        }
    }

    public function down(): void
    {
        $has = DB::selectOne("SELECT COUNT(*) AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'own_cell'");
        if ((int) $has->c > 0) {
            DB::statement('ALTER TABLE users DROP COLUMN own_cell');
        }
        DB::statement('DROP TABLE IF EXISTS own_cell_requests');
    }
};
