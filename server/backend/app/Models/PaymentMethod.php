<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Реквизиты для оплаты подписки (перевод по карте или СБП, Alipay). Меняются только через AdminOps - с проверкой полей. */
class PaymentMethod extends Model
{
    protected $table = 'payment_methods';
    protected $guarded = ['*'];
    protected $casts = ['active' => 'boolean', 'last_used_at' => 'datetime'];
}
