<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class KeyStat extends Model
{
    protected $table = 'key_stats';
    protected $primaryKey = 'key_name';
    public $incrementing = false;
    protected $keyType = 'string';
    public $timestamps = false;
    protected $guarded = ['*'];
    protected $casts = ['last_seen_at' => 'datetime', 'first_seen_at' => 'datetime', 'tracked_since' => 'datetime'];
}
