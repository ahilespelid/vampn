<?php

namespace App\Filament\Widgets;

use App\Services\Votes;
use App\Support\ApiError;
use App\Support\Time;
use Filament\Notifications\Notification;
use Filament\Widgets\Widget;
use Illuminate\Support\Facades\DB;

/** Живые просьбы по ячейкам: шкала критической массы, кто просит, решение в один клик. */
class LiveVotes extends Widget
{
    protected string $view = 'filament.widgets.live-votes';

    protected int|string|array $columnSpan = 'full';

    protected static ?int $sort = 3;

    protected static bool $isLazy = false;

    public function getRounds(): array
    {
        $votes = app(Votes::class);
        return $votes->list('live', 20);
    }

    public function activeHours(): int
    {
        return (int) config('vampn.votes.active_hours');
    }

    public function decide(int $id, bool $approve, bool $strong = false): void
    {
        try {
            $round = DB::table('vote_rounds')->where('id', $id)->first();
            $opts = $round && $round->action === 'rotate' ? ['force' => $strong] : ['hard' => $strong];
            $v = app(Votes::class)->decide($id, $approve, auth()->user()->email, $opts);
            Notification::make()->title($approve ? 'Выполняю: '.$v['title'].' (ячейка '.$v['cell'].')' : 'Отклонено')
                ->body($approve ? 'задание #'.$v['job_id'].' в журнале' : null)->success()->send();
        } catch (ApiError $e) {
            Notification::make()->title($e->getMessage())->danger()->send();
        }
    }

    public function since(?string $iso): string
    {
        return $iso ? Time::parse($iso)->setTimezone(config('vampn.admin_tz'))->locale('ru')->diffForHumans() : '';
    }
}
