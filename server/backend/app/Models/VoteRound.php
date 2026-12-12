<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** Сбор голосов по ячейке за одно действие и решение суперадмина (пишет App\Services\Votes). */
class VoteRound extends Model
{
    protected $table = 'vote_rounds';
    public $timestamps = false;
    protected $guarded = ['*'];
    protected $casts = ['percent' => 'float', 'opened_at' => 'datetime', 'last_press_at' => 'datetime', 'alerted_at' => 'datetime',
        'decided_at' => 'datetime'];

    public function votes(): HasMany
    {
        return $this->hasMany(Vote::class, 'round_id');
    }

    public function job(): BelongsTo
    {
        return $this->belongsTo(VampnJob::class, 'job_id');
    }
}
