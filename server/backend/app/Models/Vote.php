<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Vote extends Model
{
    protected $table = 'votes';
    public $timestamps = false;
    protected $guarded = ['*'];
    protected $casts = ['created_at' => 'datetime'];
}
