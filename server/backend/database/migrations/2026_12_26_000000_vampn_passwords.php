<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Вход по почте и паролю.
 * login_passwords - хеш пароля почты (у человека одна почта и сколько угодно ключей, поэтому пароль не в users).
 * login_codes: сколько раз код просили, когда в последний раз и ушло ли письмо - повторный запрос шлёт тот же код.
 * Выполнять до выкладки нового кода: запрос кода пишет в эти столбцы. Прежнему коду они не мешают.
 */
return new class extends Migration
{
    private const COLUMNS = [
        'sent_count' => 'SMALLINT UNSIGNED NOT NULL DEFAULT 1',
        'last_sent_at' => 'TIMESTAMP NULL',
        'mailed' => 'TINYINT(1) NOT NULL DEFAULT 1',
    ];

    private function has(string $column): bool
    {
        return (int) DB::selectOne('SELECT COUNT(*) AS c FROM information_schema.columns WHERE table_schema = DATABASE() '
            ."AND table_name = 'login_codes' AND column_name = ?", [$column])->c > 0;
    }

    public function up(): void
    {
        DB::statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS login_passwords (
  email      VARCHAR(255) NOT NULL PRIMARY KEY,
  hash       VARCHAR(255) NOT NULL,
  created_at TIMESTAMP    NULL,
  updated_at TIMESTAMP    NULL
) ENGINE=InnoDB
SQL);
        foreach (self::COLUMNS as $name => $type) {
            if (! $this->has($name)) {
                DB::statement("ALTER TABLE login_codes ADD COLUMN {$name} {$type}");
            }
        }
    }

    public function down(): void
    {
        foreach (array_keys(self::COLUMNS) as $name) {
            if ($this->has($name)) {
                DB::statement("ALTER TABLE login_codes DROP COLUMN {$name}");
            }
        }
        DB::statement('DROP TABLE IF EXISTS login_passwords');
    }
};
