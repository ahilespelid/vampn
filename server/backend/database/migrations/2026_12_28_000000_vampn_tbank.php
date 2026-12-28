<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** Оплата через Т-Банк: способ tbank, номер платежа в банке и адрес страницы оплаты. Выполнять до выкладки нового кода; прежнему коду не мешает. */
return new class extends Migration
{
    private function has(): bool
    {
        return (int) DB::selectOne('SELECT COUNT(*) AS c FROM information_schema.columns WHERE table_schema = DATABASE() '
            ."AND table_name = 'orders' AND column_name = 'payment_id'")->c > 0;
    }

    public function up(): void
    {
        if (! $this->has()) {
            DB::statement("ALTER TABLE orders MODIFY pay_kind ENUM('transfer','alipay','tbank') NOT NULL DEFAULT 'transfer', "
                .'ADD COLUMN payment_id VARCHAR(32) NULL, ADD COLUMN pay_url VARCHAR(500) NULL, ADD UNIQUE KEY uq_orders_payment (payment_id)');
        }
    }

    public function down(): void
    {
        if ($this->has()) {
            DB::statement('ALTER TABLE orders DROP KEY uq_orders_payment, DROP COLUMN payment_id, DROP COLUMN pay_url');
        }
    }
};
