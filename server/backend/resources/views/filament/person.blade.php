@php
    use App\Filament\Resources\OrderResource;
    use App\Filament\Resources\UserResource;
    use App\Filament\Support\People;
    $person = $this->person();
    $keys = $this->keys();
    $gone = $keys->where('gone', true);
    $orders = $this->orders();
    $events = UserResource::history((string) $person->email);
@endphp
<x-filament-panels::page>
    <dl class="vp-about">
        @foreach ($this->facts($person) as [$what, $value])
            <div><dt>{{ $what }}</dt><dd>{{ $value }}</dd></div>
        @endforeach
    </dl>
    @if (($path = People::path($person)) && $path[0] < count(People::STAGES))
        <section class="vp-way">
            <h2 class="vp-h2">Ещё не подключился</h2>
            <p class="vp-muted vp-small">{{ $path[1] }}</p>
            <ol class="vp-path">
                @foreach (People::STAGES as $i => $t)
                    <li class="{{ $i < $path[0] ? 'vp-done' : ($i === $path[0] ? 'vp-now' : '') }}">{{ $t }}</li>
                @endforeach
            </ol>
        </section>
    @endif
    <section>
        <div class="vp-headline">
            <h2 class="vp-h2">Ключи</h2>
            @unless (UserResource::blocked($person) || UserResource::paused($person))
                {{ ($this->issueAction)(['email' => $person->email])->color('gray') }}
            @endunless
        </div>
        @foreach ($keys->where('gone', false) as $k)
            @php([$seen, $color] = $k->active ? People::seen($k->seen_at) : [UserResource::REASON[$k->revoked_reason ?? ''] ?? 'отключён', 'vp-bad'])
            <div class="vp-keyrow" id="key-{{ $k->id }}" wire:key="key-{{ $k->id }}">
                <div><b>{{ $k->name }}</b><div class="vp-muted vp-small">{{ People::device($k) }}</div></div>
                <div class="vp-small">{{ $k->cell ? "Сервер {$k->cell}" : 'сервер ещё не выбран' }}
                    <div class="vp-muted">{{ number_format(($k->up_total + $k->down_total) / 1073741824, 1, ',', ' ') }} ГБ всего</div></div>
                <div class="vp-small {{ $color }}">{{ $seen }}</div>
                <div class="vp-acts">
                    @if ($k->active)
                    {{ ($this->keyAction)(['id' => $k->id]) }}
                    {{ ($this->revokeAction)(['id' => $k->id])->label('Отключить')->icon(null)->color('gray')->button() }}
                    @elseif (! UserResource::blocked($k) && ! UserResource::paused($k))
                    {{ ($this->restoreAction)(['id' => $k->id])->label('Включить')->icon(null)->color('gray')->button() }}
                    @endif
                    @unless (UserResource::blocked($k))
                    <x-filament-actions::group label="Ещё" :button="true" color="gray" dropdown-width="sm" :actions="array_map(
                        fn (string $a) => ($this->{$a.'Action'})(['id' => $k->id]),
                        ['reissue', 'move', 'email', 'deleteKey'])" />
                    @endunless
                </div>
            </div>
        @endforeach
        @if ($gone->isNotEmpty())
            <p class="vp-muted vp-small vp-block">Удалённые и заменённые: {{ $gone->pluck('name')->implode(', ') }}</p>
        @endif
    </section>
    <section class="vp-block">
        <h2 class="vp-h2">Оплаты</h2>
        @if ($orders->isEmpty())
            <p class="vp-nothing vp-block">Оплат ещё не было.</p>
        @else
            <ul class="vp-list">
                @foreach ($orders as $o)
                    <li>
                        <span>{{ People::rub((int) $o->amount) }} за {{ People::months((int) $o->months) }}<br><span class="vp-muted vp-small">{{ People::date($o->created_at) }}</span></span>
                        <span class="vp-acts"><span class="{{ OrderResource::statusClass($o->status) }}">{{ OrderResource::STATUS[$o->status] ?? $o->status }}</span>
                            <x-filament::button tag="a" color="gray" :href="OrderResource::getUrl('view', ['record' => $o->id])">Открыть</x-filament::button></span>
                    </li>
                @endforeach
            </ul>
        @endif
    </section>
    <section class="vp-block">
        <h2 class="vp-h2">История</h2>
        @if (! $events)
            <p class="vp-nothing vp-block">Записей нет.</p>
        @else
            <ul class="vp-list">
                @foreach ($events as [$text, $when])
                    <li><span>{{ $text }}</span><span class="vp-muted vp-small">{{ $when }}</span></li>
                @endforeach
            </ul>
        @endif
    </section>
</x-filament-panels::page>
