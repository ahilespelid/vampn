<x-filament-widgets::widget>
    <x-filament::section heading="Просьбы по ячейкам" description="Голос - нажатие «сменить IP», «аварийный» или «перезагрузить» у обычного пользователя. Процент - сколько разных людей просят от активных на ячейке за {{ $this->activeHours() }} ч; золотая черта - порог критической массы.">
        <div wire:poll.5s class="vp-grid">
            @forelse ($this->getRounds() as $r)
                @php($hot = $r['status'] === 'alerted')
                <div class="vp-card {{ $hot ? 'vp-hot' : '' }}">
                    <div class="vp-row">
                        <div>
                            <div class="vp-kicker">ячейка {{ $r['cell'] }} · {{ $this->since($r['opened_at']) }}</div>
                            <div class="vp-title">{{ $r['title'] }}</div>
                        </div>
                        <div class="vp-right">
                            <div class="vp-num">{{ rtrim(rtrim(number_format($r['percent'], 1, '.', ''), '0'), '.') }}%</div>
                            <div class="vp-kicker">порог {{ $r['alert_percent'] }}%</div>
                        </div>
                    </div>
                    <div class="vp-meter"><i style="width: {{ min(100, $r['percent']) }}%"></i><b style="left: {{ min(100, $r['alert_percent']) }}%"></b></div>
                    <div class="vp-facts">
                        <span>просят <b>{{ $r['voters'] }}</b> из {{ $r['active'] }} активных</span>
                        <span>нажатий <b>{{ $r['presses'] }}</b></span>
                        @if ($hot)<span class="vp-alarm">критическая масса</span>@endif
                    </div>
                    <div class="vp-who">
                        @foreach ($r['voters_list'] as $v)
                            <span title="ключ {{ $v['key'] }}">{{ $v['email'] }}{{ $v['presses'] > 1 ? ' ×'.$v['presses'] : '' }}</span>
                        @endforeach
                    </div>
                    <div class="vp-actions">
                        <x-filament::button size="sm" color="primary" wire:click="decide({{ $r['id'] }}, true)"
                            wire:confirm="Выполнить «{{ $r['title'] }}» для ячейки {{ $r['cell'] }}?">выполнить</x-filament::button>
                        @if ($r['action'] !== 'emergency')
                            <x-filament::button size="sm" color="warning" outlined wire:click="decide({{ $r['id'] }}, true, true)"
                                wire:confirm="{{ $r['action'] === 'rotate' ? 'Сменить IP без резерва и пауз (--force)?' : 'Жёсткая перезагрузка (hard)?' }}">{{ $r['action'] === 'rotate' ? '--force' : 'жёстко' }}</x-filament::button>
                        @endif
                        <x-filament::button size="sm" color="gray" outlined wire:click="decide({{ $r['id'] }}, false)">отклонить</x-filament::button>
                        <a class="vp-link" href="{{ \App\Filament\Resources\VoteRoundResource::getUrl('view', ['record' => $r['id']]) }}">подробно</a>
                    </div>
                </div>
            @empty
                <div class="vp-empty">
                    <img src="{{ asset('vampn/mark.svg') }}" alt="" width="96">
                    <div>Сейчас никто ничего не просит. Тихая ночь.</div>
                </div>
            @endforelse
        </div>
    </x-filament::section>
</x-filament-widgets::widget>
