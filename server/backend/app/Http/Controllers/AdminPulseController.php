<?php

namespace App\Http\Controllers;

use App\Filament\Resources\JobResource;
use App\Filament\Resources\VpnTestResource;
use App\Services\Votes;
use App\Support\Time;
use Illuminate\Routing\Controller;
use Illuminate\Support\Facades\DB;

/** Для ночной сцены веб-админки: кто в сети, живые просьбы, последние задания и тесты (опрос раз в 4 секунды). */
class AdminPulseController extends Controller
{
    public function __invoke(Votes $votes)
    {
        $now = Time::now();
        $online = DB::table('key_stats')->where('last_seen_at', '>=', Time::db($now->subMinutes(3)))->count();
        $active = DB::table('key_stats')->where('last_seen_at', '>=', Time::db($now->subDay()))->count();
        $jobs = DB::table('jobs')->orderByDesc('id')->limit(15)->get(['id', 'sub', 'cell', 'status', 'created_at'])
            ->map(fn ($j) => ['id' => (int) $j->id, 'sub' => $j->sub === 'notify' ? 'telegram' : $j->sub, 'cell' => $j->cell ? (int) $j->cell : null,
                'status' => $j->status, 'status_text' => JobResource::statusLabel($j->status), 'created_at' => Time::iso(Time::parse($j->created_at))]);
        $tests = DB::table('vpn_tests')->orderByDesc('id')->limit(10)->get(['id', 'cell', 'target', 'target_label', 'verdict', 'created_at'])
            ->map(fn ($t) => ['id' => (int) $t->id, 'cell' => $t->cell ? (int) $t->cell : null, 'target' => $t->target_label ?: $t->target,
                'verdict' => $t->verdict, 'verdict_text' => VpnTestResource::verdictLabel($t->verdict), 'created_at' => Time::iso(Time::parse($t->created_at))]);
        $live = array_map(fn ($v) => array_intersect_key($v, array_flip(['id', 'cell', 'action', 'title', 'status', 'presses', 'voters', 'active', 'percent', 'last_press_at'])),
            $votes->list('live', 20));
        return response()->json(['now' => Time::iso($now), 'online' => $online, 'active24' => $active, 'votes' => $live, 'jobs' => $jobs, 'tests' => $tests],
            200, ['Cache-Control' => 'no-store'], JSON_UNESCAPED_UNICODE);
    }
}
