<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Order extends Model
{
    protected $table = 'orders';
    protected $guarded = ['*'];
    protected $casts = ['receipt_at' => 'datetime', 'period_from' => 'datetime', 'period_until' => 'datetime', 'checked_at' => 'datetime'];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
