<?php

namespace App\Filament\Widgets;

use App\Support\Time;
use Filament\Widgets\StatsOverviewWidget;
use Filament\Widgets\StatsOverviewWidget\Stat;
use Illuminate\Support\Facades\DB;

/** Главные цифры: кто сейчас в сети, активные за сутки, голоса, задания, тесты. */
class Overview extends StatsOverviewWidget
{
    protected ?string $pollingInterval = '15s';

    protected static ?int $sort = 1;

    protected function getStats(): array
    {
        $now = Time::now();
        $online = DB::table('key_stats')->where('last_seen_at', '>=', Time::db($now->subMinutes(3)))->count();
        $day = DB::table('key_stats')->where('last_seen_at', '>=', Time::db($now->subDay()))->count();
        $users = DB::table('users')->where('active', 1)->count();
        $live = DB::table('vote_rounds')->whereIn('status', ['open', 'alerted'])->count();
        $hot = DB::table('vote_rounds')->where('status', 'alerted')->count();
        $queued = DB::table('jobs')->whereIn('status', ['queued', 'running'])->count();
        $jobsDay = DB::table('jobs')->where('created_at', '>=', Time::db($now->subDay()))->count();
        $failedDay = DB::table('jobs')->where('created_at', '>=', Time::db($now->subDay()))->whereIn('status', ['failed', 'expired'])->count();
        $tests = DB::table('vpn_tests')->where('created_at', '>=', Time::db($now->subDay()))->count();
        $bad = DB::table('vpn_tests')->where('created_at', '>=', Time::db($now->subDay()))->whereIn('verdict', ['slow', 'unstable', 'down'])->count();
        $hourly = [];
        for ($h = 23; $h >= 0; $h--) {
            $hourly[] = (int) DB::table('metrics')->where('server', 'vpn')->where('metric', 'users_online')
                ->whereBetween('ts', [Time::db($now->subHours($h + 1)), Time::db($now->subHours($h))])->max('value');
        }

        return [
            Stat::make('в сети сейчас', $online)->description("за сутки подключались {$day} из {$users}")->color('success')->chart($hourly),
            Stat::make('просьбы пользователей', $live)->description($hot ? "критическая масса: {$hot}" : 'критической массы нет')
                ->color($hot ? 'danger' : 'gray'),
            Stat::make('задания vampn', $queued ? "{$queued} в работе" : $jobsDay)
                ->description($failedDay ? "за сутки {$jobsDay}, с ошибкой {$failedDay}" : "за сутки {$jobsDay}")->color($failedDay ? 'warning' : 'gray'),
            Stat::make('тесты VPN за сутки', $tests)->description($bad ? "с проблемами: {$bad}" : 'проблем не найдено')->color($bad ? 'warning' : 'success'),
        ];
    }
}
