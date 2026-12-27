<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** users.free - бесплатный ключ, который человек получил сам при регистрации. Выполнять до выкладки нового кода; прежнему коду не мешает. */
return new class extends Migration
{
    private function has(): bool
    {
        return (int) DB::selectOne('SELECT COUNT(*) AS c FROM information_schema.columns WHERE table_schema = DATABASE() '
            ."AND table_name = 'users' AND column_name = 'free'")->c > 0;
    }

    public function up(): void
    {
        if (! $this->has()) {
            DB::statement('ALTER TABLE users ADD COLUMN free TINYINT(1) NOT NULL DEFAULT 0');
        }
    }

    public function down(): void
    {
        if ($this->has()) {
            DB::statement('ALTER TABLE users DROP COLUMN free');
        }
    }
};
