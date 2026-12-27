@php
    use App\Filament\Pages\CellsPage;
    $lands = $this->lands();
    $sum = $this->summary();
    $job = $this->progress();
    $gone = array_filter($this->cells(), fn ($c) => $c['st']['kind'] === 'gone');
@endphp
<x-filament-panels::page>
    <section class="vp-now {{ $sum['bad'] ? 'vp-trouble' : '' }}" role="status">
        <div><h2>{{ $sum['title'] }}</h2><p class="vp-muted">{{ $sum['text'] }}</p></div>
        @if ($sum['cell'])
            <x-filament::button color="gray" wire:click="mountAction('server', { cell: {{ $sum['cell'] }} })">Открыть</x-filament::button>
        @endif
    </section>

    @if ($job && $job['title'] !== '')
        <section class="vp-note" @if ($job['busy']) wire:poll.10s="refreshCells" @endif>
            <b>{{ $job['title'] }}</b><br><span class="vp-muted">{{ $job['text'] }}{{ $job['busy'] ? '. Страницу можно закрыть, работа продолжится.' : '' }}</span>
        </section>
    @endif

    @foreach ($lands as $land => $cells)
        <section wire:key="land-{{ $land }}">
            <h2 class="vp-h2 vp-land">{{ $land !== '' ? $land : 'Страна пока не определена' }} <span class="vp-muted vp-small">{{ CellsPage::plural(count($cells), 'сервер', 'сервера', 'серверов') }}</span></h2>
            @foreach ($cells as $c)
                <div class="vp-srv" wire:key="cell-{{ $c['cell'] }}">
                    <div><button type="button" class="vp-nm" wire:click="mountAction('server', { cell: {{ $c['cell'] }} })">{{ $c['label'] }}</button><div class="vp-muted vp-small">{{ $c['ip'] ?? 'адреса ещё нет' }}</div></div>
                    <div><div class="vp-st vp-st-{{ $c['st']['kind'] }}">{{ $c['st']['text'] }}</div><div class="vp-muted vp-small">{{ $c['st']['more'] }}</div></div>
                    <div>{{ $c['users'] }} чел.<div class="vp-muted vp-small">есть место для {{ max(0, $c['limit'] - $c['users']) }}</div></div>
                    <x-filament::button color="gray" wire:click="mountAction('server', { cell: {{ $c['cell'] }} })">Открыть</x-filament::button>
                </div>
            @endforeach
        </section>
    @endforeach

    <details class="vp-fold" wire:ignore.self>
        <summary>Для мастера: редкие и технические действия</summary>
        @foreach ($this->master() as [$name, $title, $text, $button])
            <div class="vp-act"><div><b>{{ $title }}</b><span class="vp-muted vp-small">{{ $text }}</span></div>
                <x-filament::button color="gray" wire:click="mountAction('{{ $name }}')">{{ $button }}</x-filament::button></div>
        @endforeach
        @foreach ($gone as $c)
            <div class="vp-act"><div><b>{{ $c['label'] }}</b><span class="vp-muted vp-small">Удалён у хостинга, людей {{ $c['users'] }}</span></div>
                <x-filament::button color="gray" wire:click="mountAction('server', { cell: {{ $c['cell'] }} })">Открыть</x-filament::button></div>
        @endforeach
    </details>
</x-filament-panels::page>
