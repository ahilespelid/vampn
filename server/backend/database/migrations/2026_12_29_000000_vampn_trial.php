<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** users.trial_until - до какого момента идут бесплатные дни. Пусто у прежних бесплатных ключей: они без срока. Прежнему коду не мешает. */
return new class extends Migration
{
    private function has(): bool
    {
        return (int) DB::selectOne('SELECT COUNT(*) AS c FROM information_schema.columns WHERE table_schema = DATABASE() '
            ."AND table_name = 'users' AND column_name = 'trial_until'")->c > 0;
    }

    public function up(): void
    {
        if (! $this->has()) {
            DB::statement('ALTER TABLE users ADD COLUMN trial_until TIMESTAMP NULL DEFAULT NULL');
        }
    }

    public function down(): void
    {
        if ($this->has()) {
            DB::statement('ALTER TABLE users DROP COLUMN trial_until');
        }
    }
};
