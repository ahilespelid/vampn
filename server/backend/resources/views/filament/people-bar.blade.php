{{-- «Люди»: поиск, отбор и кнопки одной строкой --}}
@php
    use App\Filament\Support\People;
    $counts = $this->counts();
    $picked = $this->state !== 'all' || $this->server !== '' || trim((string) $this->tableSearch) !== '';
@endphp
<header class="vp-bar">
    <h1 class="vp-unseen">Люди</h1>
    <input type="search" class="vp-find" wire:model.live.debounce.300ms="tableSearch" wire:keydown.enter="openFound" placeholder="Почта, ключ или устройство"
        aria-label="Найти человека или ключ" autocomplete="off" spellcheck="false" x-init="matchMedia('(pointer: fine)').matches && $el.focus()">
    <select wire:model.live="state" aria-label="Подписка">
        @foreach (People::FILTERS as $id => $label)
            <option value="{{ $id }}">{{ $label }}, {{ $counts[$id] }}</option>
        @endforeach
    </select>
    <select wire:model.live="server" aria-label="Сервер">
        <option value="">Все серверы</option>
        @foreach ($this->servers() as $n)
            <option value="{{ $n }}">Сервер {{ $n }}</option>
        @endforeach
    </select>
    @if ($picked)
        <button type="button" class="vp-reset" wire:click="clear">Сбросить</button>
    @endif
    <x-filament::actions :actions="$this->getCachedHeaderActions()" class="vp-bar-acts" />
</header>
