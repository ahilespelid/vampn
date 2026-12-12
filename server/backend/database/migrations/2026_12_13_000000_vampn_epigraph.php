<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * epigraph - стихи для входа в веб-админку (после пролёта крылана, до надписи vampn) и для карточки «эпиграф»
 * на экране «Сервис» в приложении. Одна строка (id = 1); текст вписывает суперадмин в админке, страница «Эпиграф».
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS epigraph (
  id          TINYINT UNSIGNED NOT NULL,
  title       VARCHAR(200) NOT NULL DEFAULT '',
  body        TEXT         NULL,
  author      VARCHAR(100) NOT NULL DEFAULT '',
  shown       TINYINT(1)   NOT NULL DEFAULT 1,
  updated_by  VARCHAR(255) NULL,
  updated_at  TIMESTAMP    NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB
SQL);
    }

    public function down(): void
    {
        DB::statement('DROP TABLE IF EXISTS epigraph');
    }
};
