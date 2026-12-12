<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class VpnTest extends Model
{
    protected $table = 'vpn_tests';
    public $timestamps = false;
    protected $guarded = ['*'];
    protected $casts = ['tunnel_on' => 'boolean', 'details' => 'array', 'started_at' => 'datetime', 'created_at' => 'datetime',
        'ping_avg_ms' => 'float', 'ping_min_ms' => 'float', 'ping_max_ms' => 'float', 'jitter_ms' => 'float', 'loss_pct' => 'float',
        'down_kbps' => 'float', 'up_kbps' => 'float'];
}
