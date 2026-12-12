-- vampn: передача ключей другу и оплата на Alipay (декабрь 2026). Можно запускать повторно: что уже есть, не трогается, данные не меняются.
--   docker exec -i vampn_percona mysql -uroot -p vampn < migrate-2026-12-keys-alipay.sql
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

-- ячейка ключа (из users.conf, её заносит vampn users sync): имя ключа в приложении «vampnЯЧЕЙКА-ИМЯ», как профиль в AmneziaVPN
CALL vampn_add_column('users', 'cell', 'cell TINYINT UNSIGNED NULL AFTER file_email');
-- реквизиты: вид (перевод по карте/СБП или Alipay) и счёт Alipay; уже заведённые реквизиты остаются переводом
CALL vampn_add_column('payment_methods', 'kind', 'kind ENUM(''transfer'',''alipay'') NOT NULL DEFAULT ''transfer'' AFTER id');
CALL vampn_add_column('payment_methods', 'alipay_account', 'alipay_account VARCHAR(64) NULL AFTER sbp_phone');
-- заказ помнит, каким способом его оплачивать
CALL vampn_add_column('orders', 'pay_kind', 'pay_kind ENUM(''transfer'',''alipay'') NOT NULL DEFAULT ''transfer'' AFTER method_id');
CALL vampn_add_column('orders', 'pay_alipay', 'pay_alipay VARCHAR(64) NULL AFTER pay_phone');
DROP PROCEDURE vampn_add_column;

-- история пользователя: оплата, отметка «без подписки», замена ключа новым (на homeserv применено 10.12.2026 отдельно)
ALTER TABLE user_events MODIFY COLUMN event
  ENUM('created','email_changed','revoked','restored','role_changed','conflict','paid','exempt_changed','replaced') NOT NULL;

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
) ENGINE=InnoDB;

SELECT 'keys and alipay schema ok' AS result;
