<?php

namespace App\Http\Controllers\Api;

use App\Services\Store;
use App\Support\ApiError;
use App\Support\Time;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Журнал заданий vampn для суперадмина: что, кто, откуда, когда, чем кончилось. */
class JobsController extends Base
{
    public static function view(array $j, bool $full = false): array
    {
        $v = ['id' => (int) $j['id'], 'sub' => $j['sub'], 'arg' => $j['arg'], 'cell' => $j['cell'] !== null ? (int) $j['cell'] : null,
            'status' => $j['status'], 'exit_code' => $j['exit_code'] !== null ? (int) $j['exit_code'] : null, 'source' => $j['source'],
            'requested_by' => $j['requested_by'], 'vote_id' => $j['vote_id'] !== null ? (int) $j['vote_id'] : null,
            'created_at' => Time::iso($j['created_at']), 'started_at' => Time::iso($j['started_at']), 'finished_at' => Time::iso($j['finished_at'])];
        if ($full) {
            $v += ['output' => $j['output'], 'error' => $j['error']];
        }
        return $v;
    }

    public function index(Request $r)
    {
        $q = DB::table('jobs')->orderByDesc('id')->limit(max(1, min((int) $r->query('limit', 100), 500)));
        foreach (['status', 'source', 'sub'] as $f) {
            if ($r->query($f)) {
                $q->where($f, (string) $r->query($f));
            }
        }
        return ['jobs' => $q->get(['id', 'sub', 'arg', 'cell', 'status', 'exit_code', 'source', 'requested_by', 'vote_id', 'created_at', 'started_at', 'finished_at'])
            ->map(fn ($j) => self::view(Store::row($j)))->all()];
    }

    public function show(int $id)
    {
        $j = DB::table('jobs')->where('id', $id)->first();
        if (! $j) {
            throw ApiError::notFound('нет такого задания');
        }
        return self::view(Store::row($j), true);
    }
}
