<?php

namespace App\Filament\Pages;

use App\Filament\Support\ActsOnKeys;
use App\Filament\Support\IssuesAccess;
use App\Filament\Support\People;
use App\Models\Order;
use App\Support\Time;
use Filament\Pages\Dashboard as BaseDashboard;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/** Обзор: что требует внимания, деньги за месяц и что сейчас работает. */
class Dashboard extends BaseDashboard
{
    use ActsOnKeys;
    use IssuesAccess;

    public const FRESH_DAYS = 7;

    protected static ?string $title = 'Обзор';

    protected string $view = 'filament.dashboard';

    protected function getHeaderActions(): array
    {
        return [$this->issueAction()];
    }

    public function checks(): Collection
    {
        return Order::query()->where('status', 'receipt_uploaded')->orderBy('id')->limit(20)->get();
    }

    public function ending(): Collection
    {
        return People::filter(People::query(), 'soon')->orderBy('users.paid_until')->limit(20)->get();
    }

    /** Завели учётку на этой неделе, но не оплатили. */
    public function waiting(): Collection
    {
        return People::filter(People::query(), 'wait')->having('joined_at', '>=', Time::db(Time::now()->subDays(self::FRESH_DAYS)))
            ->orderByDesc('users.id')->limit(20)->get();
    }

    public function votes(): Collection
    {
        return DB::table('vote_rounds')->whereIn('status', ['open', 'alerted'])->orderByDesc('id')->limit(10)->get();
    }

    public function failedJobs(): int
    {
        return DB::table('jobs')->where('created_at', '>=', Time::db(Time::now()->subDay()))->whereIn('status', ['failed', 'expired'])->count();
    }

    /** Деньги за полгода по месяцам. Отклонённые, отменённые и неоплаченные заказы не считаются. */
    public function money(): array
    {
        $tz = config('vampn.admin_tz');
        $start = Time::now()->setTimezone($tz)->startOfMonth()->subMonths(5);
        $months = [];
        for ($i = 0; $i < 6; $i++) {
            $m = $start->addMonths($i)->locale('ru');
            $months[$m->format('Y-m')] = ['name' => $m->isoFormat('MMMM'), 'short' => mb_substr($m->isoFormat('MMM'), 0, 3), 'sum' => 0, 'unchecked' => 0];
        }
        $rows = DB::table('orders')->whereIn('status', ['receipt_uploaded', 'verified'])
            ->whereRaw('COALESCE(receipt_at, checked_at, created_at) >= ?', [Time::db($start->utc())])->get(['amount', 'status', DB::raw('COALESCE(receipt_at, checked_at, created_at) as at')]);
        foreach ($rows as $o) {
            $key = Time::parse($o->at)->setTimezone($tz)->format('Y-m');
            if (isset($months[$key])) {
                $months[$key]['sum'] += (int) $o->amount;
                $months[$key]['unchecked'] += $o->status === 'receipt_uploaded' ? (int) $o->amount : 0;
            }
        }
        return array_values($months);
    }
}
