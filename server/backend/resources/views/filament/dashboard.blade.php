@php
    use App\Filament\Resources\JobResource;
    use App\Filament\Resources\OrderResource;
    use App\Filament\Resources\UserResource;
    use App\Filament\Resources\VoteRoundResource;
    use App\Filament\Support\People;
    use App\Services\Votes;
    [$checks, $ending, $waiting, $votes, $failed, $money] = [$this->checks(), $this->ending(), $this->waiting(), $this->votes(), $this->failedJobs(), $this->money()];
    $month = end($money);
    $top = max(1, ...array_column($money, 'sum'));
    $quiet = $checks->isEmpty() && $ending->isEmpty() && $waiting->isEmpty() && $votes->isEmpty() && ! $failed;
@endphp
<x-filament-panels::page>
    <div class="vp-cols">
        <section>
            <h2 class="vp-h2">Требует внимания</h2>
            @if ($quiet)
                <p class="vp-nothing vp-block">Всё разобрано: чеков на проверку нет, сроки ни у кого не кончаются.</p>
            @else
                <ul class="vp-todo">
                    @foreach ($votes as $v)
                        <li><span></span>
                            <div><b>Просят: {{ Votes::ACTIONS[$v->action]['title'] ?? $v->action }}, сервер {{ $v->cell }}</b><span class="{{ $v->status === 'alerted' ? 'vp-bad' : 'vp-muted' }}">{{ People::plural((int) $v->voters, 'человек', 'человека', 'человек') }} из {{ (int) $v->active_users }}</span></div>
                            <div class="vp-acts"><x-filament::button tag="a" color="gray" :href="VoteRoundResource::getUrl()">Решить</x-filament::button></div></li>
                    @endforeach
                    @foreach ($checks as $o)
                        <li>{{ People::moon(People::find((string) $o->email)) }}
                            <div><b>Проверить чек на {{ People::rub((int) $o->amount) }}</b><span class="vp-muted">{{ $o->email }}, {{ People::months((int) $o->months) }}</span></div>
                            <div class="vp-acts"><x-filament::button tag="a" color="gray" :href="OrderResource::getUrl('view', ['record' => $o->id])">Открыть чек</x-filament::button></div></li>
                    @endforeach
                    @foreach ($ending as $u)
                        <li wire:key="end-{{ $u->id }}">{{ People::moon($u) }}
                            <div><b>{{ $u->email }}</b><span class="vp-warn">Подписка кончится через {{ People::days(People::daysLeft($u)) }}</span></div>
                            <div class="vp-acts">{{ ($this->extendAction)(['id' => $u->id]) }}</div></li>
                    @endforeach
                    @foreach ($waiting as $u)
                        <li>{{ People::moon($u) }}
                            <div><b>{{ $u->email }}</b><span class="vp-muted">Завёл учётку, но не оплатил</span></div>
                            <div class="vp-acts"><x-filament::button tag="a" color="gray" :href="UserResource::getUrl('view', ['record' => $u->id])">Открыть</x-filament::button></div></li>
                    @endforeach
                    @if ($failed)
                        <li><span></span><div><b>{{ People::plural($failed, 'задание не выполнено', 'задания не выполнены', 'заданий не выполнено') }}</b><span class="vp-muted">за последние сутки</span></div>
                            <div class="vp-acts"><x-filament::button tag="a" color="gray" :href="JobResource::getUrl()">Открыть журнал</x-filament::button></div></li>
                    @endif
                </ul>
            @endif
        </section>
        <div class="vp-side">
            <section class="vp-money">
                <h2 class="vp-h2">{{ mb_convert_case($month['name'], MB_CASE_TITLE) }}</h2>
                <p class="vp-sum">{{ People::rub($month['sum']) }}</p>
                <p class="vp-muted vp-small">{{ $month['unchecked'] ? 'из них '.People::rub($month['unchecked']).' по непроверенным чекам' : ($month['sum'] ? 'все чеки проверены' : 'оплат ещё не было') }}</p>
                <div class="vp-bars">
                    @foreach ($money as $m)
                        <div title="{{ $m['name'] }}: {{ People::rub($m['sum']) }}"><i style="height: {{ round($m['sum'] / $top * 60) }}px"></i>{{ $m['short'] }}</div>
                    @endforeach
                </div>
            </section>
            @livewire(\App\Filament\Widgets\RightNow::class, [], key('right-now'))
        </div>
    </div>
</x-filament-panels::page>
