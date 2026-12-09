-- vampn: подписка (декабрь 2026). Можно запускать повторно: что уже есть, не трогается, данные не меняются.
--   docker exec -i vampn_percona mysql -uroot -p vampn < migrate-2026-12-subscription.sql
SET NAMES utf8mb4;

DROP PROCEDURE IF EXISTS vampn_add_column;
DELIMITER //
CREATE PROCEDURE vampn_add_column(IN t VARCHAR(64), IN c VARCHAR(64), IN ddl TEXT)
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = t AND COLUMN_NAME = c) = 0 THEN
    SET @s = CONCAT('ALTER TABLE `', t, '` ADD COLUMN ', ddl);
    PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
  END IF;
END //
DELIMITER ;

CALL vampn_add_column('users', 'subscription_exempt', 'subscription_exempt TINYINT(1) NOT NULL DEFAULT 0');
CALL vampn_add_column('users', 'paid_until', 'paid_until TIMESTAMP NULL');
CALL vampn_add_column('users', 'reminded_at', 'reminded_at TIMESTAMP NULL');
DROP PROCEDURE vampn_add_column;

CREATE TABLE IF NOT EXISTS payment_methods (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  bank         VARCHAR(64)  NOT NULL,
  holder_name  VARCHAR(128) NOT NULL,
  card_number  VARCHAR(32)  NULL,
  sbp_phone    VARCHAR(32)  NULL,
  active       TINYINT(1)   NOT NULL DEFAULT 1,
  last_used_at TIMESTAMP    NULL,
  created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS orders (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       INT UNSIGNED NOT NULL,
  email         VARCHAR(255) NOT NULL,
  months        TINYINT UNSIGNED NOT NULL,
  amount        INT UNSIGNED NOT NULL,
  status        ENUM('created','receipt_uploaded','verified','rejected','cancelled') NOT NULL DEFAULT 'created',
  method_id     INT UNSIGNED NULL,
  pay_bank      VARCHAR(64)  NULL,
  pay_holder    VARCHAR(128) NULL,
  pay_card      VARCHAR(32)  NULL,
  pay_phone     VARCHAR(32)  NULL,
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
) ENGINE=InnoDB;

SELECT 'subscription schema ok' AS result;
