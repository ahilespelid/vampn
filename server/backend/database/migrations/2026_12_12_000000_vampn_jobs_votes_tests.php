<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Новые таблицы бэкенда на Laravel. Только добавляет, прежние таблицы не трогает.
 *
 * jobs        - журнал заданий vampn: API пишет задание, исполнитель на хосте (vampn jobs) выполняет и пишет вывод.
 * vote_rounds - сбор голосов по ячейке за одно действие (сменить IP, аварийный, перезагрузка) и решение админа.
 * votes       - каждое нажатие: кто, с какого ключа, на какой ячейке, когда.
 * vpn_tests   - результаты «тестировать VPN» из приложения: кто, когда, что проверял и подробности замеров.
 * admin_sessions - сессии веб-админки (/admin); таблица sessions занята сессиями приложения.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS jobs (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sub           VARCHAR(32)  NOT NULL,
  arg           VARCHAR(4000) NOT NULL DEFAULT '',
  cell          TINYINT UNSIGNED NULL,
  has_stdin     TINYINT(1)   NOT NULL DEFAULT 0,
  timeout_s     SMALLINT UNSIGNED NOT NULL DEFAULT 180,
  status        ENUM('preparing','queued','running','done','failed','expired') NOT NULL DEFAULT 'queued',
  exit_code     SMALLINT     NULL,
  output        MEDIUMTEXT   NULL,
  error         TEXT         NULL,
  source        ENUM('app','admin','vote','system') NOT NULL DEFAULT 'app',
  requested_by  VARCHAR(255) NULL,
  vote_id       BIGINT UNSIGNED NULL,
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at    TIMESTAMP    NULL,
  finished_at   TIMESTAMP    NULL,
  PRIMARY KEY (id),
  KEY ix_jobs_status (status, id),
  KEY ix_jobs_created (created_at),
  KEY ix_jobs_vote (vote_id)
) ENGINE=InnoDB
SQL);

        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS vote_rounds (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cell           TINYINT UNSIGNED NOT NULL,
  action         ENUM('rotate','emergency','reboot') NOT NULL,
  status         ENUM('open','alerted','approved','rejected','expired') NOT NULL DEFAULT 'open',
  presses        INT UNSIGNED NOT NULL DEFAULT 0,
  voters         INT UNSIGNED NOT NULL DEFAULT 0,
  active_users   INT UNSIGNED NOT NULL DEFAULT 0,
  percent        DECIMAL(5,1) NOT NULL DEFAULT 0,
  alert_percent  TINYINT UNSIGNED NOT NULL,
  window_minutes SMALLINT UNSIGNED NOT NULL,
  opened_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_press_at  TIMESTAMP    NULL,
  alerted_at     TIMESTAMP    NULL,
  decided_by     VARCHAR(255) NULL,
  decided_at     TIMESTAMP    NULL,
  decision_note  VARCHAR(255) NULL,
  job_id         BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  KEY ix_rounds_live (cell, action, status),
  KEY ix_rounds_status (status, id)
) ENGINE=InnoDB
SQL);

        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS votes (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  round_id    BIGINT UNSIGNED NOT NULL,
  action      ENUM('rotate','emergency','reboot') NOT NULL,
  cell        TINYINT UNSIGNED NOT NULL,
  user_id     INT UNSIGNED NULL,
  email       VARCHAR(255) NOT NULL,
  key_name    VARCHAR(64)  NULL,
  platform    VARCHAR(16)  NULL,
  ip          VARCHAR(45)  NULL,
  created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_votes_round (round_id, email),
  KEY ix_votes_email (email, action, created_at),
  CONSTRAINT fk_votes_round FOREIGN KEY (round_id) REFERENCES vote_rounds(id) ON DELETE CASCADE
) ENGINE=InnoDB
SQL);

        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS vpn_tests (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       INT UNSIGNED NULL,
  email         VARCHAR(255) NOT NULL,
  key_name      VARCHAR(64)  NULL,
  cell          TINYINT UNSIGNED NULL,
  platform      ENUM('android','ios') NOT NULL,
  app_version   VARCHAR(32)  NULL,
  device        VARCHAR(128) NULL,
  tunnel_on     TINYINT(1)   NOT NULL DEFAULT 0,
  target_kind   ENUM('app','service') NOT NULL,
  target        VARCHAR(255) NOT NULL,
  target_label  VARCHAR(255) NULL,
  started_at    TIMESTAMP    NULL,
  duration_ms   INT UNSIGNED NULL,
  ping_avg_ms   DECIMAL(8,1) NULL,
  ping_min_ms   DECIMAL(8,1) NULL,
  ping_max_ms   DECIMAL(8,1) NULL,
  jitter_ms     DECIMAL(8,1) NULL,
  loss_pct      DECIMAL(5,1) NULL,
  down_kbps     DECIMAL(10,1) NULL,
  up_kbps       DECIMAL(10,1) NULL,
  verdict       ENUM('ok','slow','unstable','down') NULL,
  details       JSON         NULL,
  note          VARCHAR(500) NULL,
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_tests_created (created_at),
  KEY ix_tests_email (email, created_at),
  KEY ix_tests_cell (cell, created_at)
) ENGINE=InnoDB
SQL);

        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS admin_sessions (
  id            VARCHAR(255) NOT NULL,
  user_id       INT UNSIGNED NULL,
  ip_address    VARCHAR(45)  NULL,
  user_agent    TEXT         NULL,
  payload       LONGTEXT     NOT NULL,
  last_activity INT          NOT NULL,
  PRIMARY KEY (id),
  KEY ix_admin_sessions_user (user_id),
  KEY ix_admin_sessions_activity (last_activity)
) ENGINE=InnoDB
SQL);
    }

    public function down(): void
    {
        foreach (['votes', 'vote_rounds', 'jobs', 'vpn_tests', 'admin_sessions'] as $t) {
            DB::statement("DROP TABLE IF EXISTS {$t}");
        }
    }
};
