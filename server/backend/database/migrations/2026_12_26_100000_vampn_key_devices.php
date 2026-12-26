<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Ключ как устройство: key_prefs.kind - какое устройство выбрал человек (телефон, ноутбук...), device и device_at -
 * на каком устройстве приложение vampn включало этот ключ последним. Выполнять до выкладки нового кода; прежнему коду не мешает.
 */
return new class extends Migration
{
    private const COLUMNS = [
        'kind' => 'VARCHAR(16) NULL',
        'device' => 'VARCHAR(64) NULL',
        'device_at' => 'TIMESTAMP NULL',
    ];

    private function has(string $column): bool
    {
        return (int) DB::selectOne('SELECT COUNT(*) AS c FROM information_schema.columns WHERE table_schema = DATABASE() '
            ."AND table_name = 'key_prefs' AND column_name = ?", [$column])->c > 0;
    }

    public function up(): void
    {
        foreach (self::COLUMNS as $name => $type) {
            if (! $this->has($name)) {
                DB::statement("ALTER TABLE key_prefs ADD COLUMN {$name} {$type}");
            }
        }
    }

    public function down(): void
    {
        foreach (array_keys(self::COLUMNS) as $name) {
            if ($this->has($name)) {
                DB::statement("ALTER TABLE key_prefs DROP COLUMN {$name}");
            }
        }
    }
};
