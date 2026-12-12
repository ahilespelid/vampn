<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Таблицы, которые уже есть в базе vampn (их создавал прежний API, server/api/schema.sql). На homeserv эта миграция
 * ничего не меняет (CREATE TABLE IF NOT EXISTS), она нужна, чтобы с нуля база собиралась той же, что в бою.
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach ([
            <<<'SQL'
CREATE TABLE IF NOT EXISTS users (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name           VARCHAR(64)  NOT NULL,
  email          VARCHAR(255) NOT NULL,
  role           ENUM('admin','user') NOT NULL DEFAULT 'user',
  active         TINYINT(1)   NOT NULL DEFAULT 1,
  revoked_at     TIMESTAMP    NULL,
  revoked_reason VARCHAR(64)  NULL,
  in_file        TINYINT(1)   NOT NULL DEFAULT 0,
  file_email     VARCHAR(255) NULL,
  cell           TINYINT UNSIGNED NULL,
  subscription_exempt TINYINT(1) NOT NULL DEFAULT 0,
  paid_until     TIMESTAMP    NULL,
  reminded_at    TIMESTAMP    NULL,
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_name (name),
  KEY ix_users_email (email)
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS devices (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id         INT UNSIGNED NOT NULL,
  platform        ENUM('android','ios') NOT NULL,
  device_name     VARCHAR(128) NULL,
  push_token      VARCHAR(512) NOT NULL,
  push_token_hash CHAR(64) AS (SHA2(push_token, 256)) STORED,
  last_seen_at    TIMESTAMP NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_devices_token (push_token_hash),
  KEY ix_devices_user (user_id),
  CONSTRAINT fk_devices_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS login_codes (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  email       VARCHAR(255) NOT NULL,
  code_hash   CHAR(64)     NOT NULL,
  attempts    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expires_at  TIMESTAMP    NOT NULL,
  used_at     TIMESTAMP    NULL,
  ip          VARCHAR(45)  NULL,
  created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_codes_email_created (email, created_at)
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS login_attempts (
  scope_key    VARCHAR(255) NOT NULL,
  fails        INT UNSIGNED NOT NULL DEFAULT 0,
  locked_until TIMESTAMP    NULL,
  updated_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (scope_key)
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS sessions (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      INT UNSIGNED NOT NULL,
  device_id    INT UNSIGNED NULL,
  token_hash   CHAR(64)     NOT NULL,
  created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TIMESTAMP    NULL,
  expires_at   TIMESTAMP    NOT NULL,
  revoked_at   TIMESTAMP    NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sessions_token (token_hash),
  KEY ix_sessions_user (user_id),
  CONSTRAINT fk_sessions_user   FOREIGN KEY (user_id)   REFERENCES users(id)   ON DELETE CASCADE,
  CONSTRAINT fk_sessions_device FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS `keys` (
  id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id   INT UNSIGNED NOT NULL,
  key_name  VARCHAR(128) NOT NULL,
  reason    ENUM('created','reissued','resent') NOT NULL DEFAULT 'created',
  issued_by VARCHAR(64)  NOT NULL DEFAULT 'system',
  issued_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_keys_user_issued (user_id, issued_at),
  CONSTRAINT fk_keys_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS notifications (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       INT UNSIGNED NOT NULL,
  key_id        BIGINT UNSIGNED NULL,
  kind          ENUM('key','alert','info') NOT NULL DEFAULT 'key',
  title         VARCHAR(255) NOT NULL,
  email_sent_at TIMESTAMP NULL,
  push_sent_at  TIMESTAMP NULL,
  delivered_at  TIMESTAMP NULL,
  read_at       TIMESTAMP NULL,
  error         VARCHAR(512) NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_notif_user_created (user_id, created_at),
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_notif_key  FOREIGN KEY (key_id)  REFERENCES `keys`(id) ON DELETE SET NULL
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS metrics (
  id     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ts     TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  server VARCHAR(32) NOT NULL,
  metric VARCHAR(64) NOT NULL,
  value  DOUBLE      NOT NULL,
  labels JSON        NULL,
  PRIMARY KEY (id),
  KEY ix_metrics_lookup (server, metric, ts)
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS user_events (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    INT UNSIGNED NOT NULL,
  event      ENUM('created','email_changed','revoked','restored','role_changed','conflict','paid','exempt_changed','replaced') NOT NULL,
  old_value  VARCHAR(255) NULL,
  new_value  VARCHAR(255) NULL,
  source     ENUM('file','db','app','system') NOT NULL DEFAULT 'system',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_events_user (user_id, created_at),
  CONSTRAINT fk_events_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS key_stats (
  key_name       VARCHAR(64)  NOT NULL,
  up_total       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  down_total     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  connections    INT UNSIGNED NOT NULL DEFAULT 0,
  tracked_since  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  first_seen_at  TIMESTAMP    NULL,
  last_seen_at   TIMESTAMP    NULL,
  last_client_ip VARCHAR(45)  NULL,
  last_server    VARCHAR(16)  NULL,
  last_server_ip VARCHAR(45)  NULL,
  updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (key_name)
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS key_traffic (
  key_name   VARCHAR(64) NOT NULL,
  hour       TIMESTAMP   NOT NULL,
  up_bytes   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  down_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (key_name, hour),
  KEY ix_traffic_hour (hour)
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS key_events (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ts         TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  key_name   VARCHAR(64) NULL,
  kind       ENUM('connect','client_ip','server_ip','server_switch') NOT NULL,
  old_value  VARCHAR(64) NULL,
  new_value  VARCHAR(64) NULL,
  server     VARCHAR(16) NULL,
  server_ip  VARCHAR(45) NULL,
  PRIMARY KEY (id),
  KEY ix_kev_key (key_name, ts),
  KEY ix_kev_ts (ts)
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS payment_methods (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  kind         ENUM('transfer','alipay') NOT NULL DEFAULT 'transfer',
  bank         VARCHAR(64)  NOT NULL,
  holder_name  VARCHAR(128) NOT NULL,
  card_number  VARCHAR(32)  NULL,
  sbp_phone    VARCHAR(32)  NULL,
  alipay_account VARCHAR(64) NULL,
  active       TINYINT(1)   NOT NULL DEFAULT 1,
  last_used_at TIMESTAMP    NULL,
  created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS orders (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       INT UNSIGNED NOT NULL,
  email         VARCHAR(255) NOT NULL,
  months        TINYINT UNSIGNED NOT NULL,
  amount        INT UNSIGNED NOT NULL,
  status        ENUM('created','receipt_uploaded','verified','rejected','cancelled') NOT NULL DEFAULT 'created',
  method_id     INT UNSIGNED NULL,
  pay_kind      ENUM('transfer','alipay') NOT NULL DEFAULT 'transfer',
  pay_bank      VARCHAR(64)  NULL,
  pay_holder    VARCHAR(128) NULL,
  pay_card      VARCHAR(32)  NULL,
  pay_phone     VARCHAR(32)  NULL,
  pay_alipay    VARCHAR(64)  NULL,
  receipt_file  VARCHAR(255) NULL,
  receipt_mime  VARCHAR(32)  NULL,
  receipt_at    TIMESTAMP    NULL,
  period_from   TIMESTAMP    NULL,
  period_until  TIMESTAMP    NULL,
  checked_by    VARCHAR(255) NULL,
  checked_at    TIMESTAMP    NULL,
  reject_reason VARCHAR(255) NULL,
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_orders_user (user_id),
  KEY ix_orders_status (status, id)
) ENGINE=InnoDB
SQL,
            <<<'SQL'
CREATE TABLE IF NOT EXISTS key_shares (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  key_user_id      INT UNSIGNED NOT NULL,
  owner_email      VARCHAR(255) NOT NULL,
  to_email         VARCHAR(255) NULL,
  via              ENUM('email','qr') NOT NULL,
  status           ENUM('offered','accepted','declined','returned','recalled','revoked','expired','cancelled') NOT NULL DEFAULT 'offered',
  token_hash       CHAR(64)     NULL,
  token_expires_at TIMESTAMP    NULL,
  created_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  accepted_at      TIMESTAMP    NULL,
  ended_at         TIMESTAMP    NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_shares_token (token_hash),
  KEY ix_shares_key (key_user_id, status),
  KEY ix_shares_to (to_email, status),
  CONSTRAINT fk_shares_key FOREIGN KEY (key_user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB
SQL,
        ] as $sql) {
            DB::statement($sql);
        }
    }

    public function down(): void
    {
        // прежние таблицы не удаляются никогда: в них вся история пользователей
    }
};
