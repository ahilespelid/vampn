<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Задание журнала vampn jobs (пишет App\Services\Vampn, выполняет исполнитель на хосте). */
class VampnJob extends Model
{
    protected $table = 'jobs';
    public $timestamps = false;
    protected $guarded = ['*'];
    protected $casts = ['created_at' => 'datetime', 'started_at' => 'datetime', 'finished_at' => 'datetime', 'has_stdin' => 'boolean'];

    public function commandLine(): string
    {
        return trim(($this->cell ? "VAMPN_CELL={$this->cell} " : '').'vampn '.($this->sub === 'notify' ? 'notify' : $this->sub).' '
            .($this->has_stdin ? '(секрет из файла)' : ($this->sub === 'notify' ? '' : $this->arg)));
    }
}
