@php
    use App\Filament\Support\People;
    $counts = $this->counts();
@endphp
<x-filament-panels::page>
    <div class="vp-tabs" role="group" aria-label="Кого показать">
        @foreach (People::FILTERS as $id => $label)
            @if ($id === 'all' || $counts[$id] || $id === $state)
                <button type="button" wire:click="pick('{{ $id }}')" aria-pressed="{{ $id === $state ? 'true' : 'false' }}">{{ $label }} {{ $counts[$id] }}</button>
            @endif
        @endforeach
    </div>
    <div class="vp-people">{{ $this->table }}</div>
    <div class="vp-legend">
        <span>{{ People::moon(null, 20, 'active') }}больше месяца</span>
        <span>{{ People::moon(null, 20, 'active', .35) }}срок убывает</span>
        <span>{{ People::moon(null, 20, 'exempt') }}бесплатно</span>
        <span>{{ People::moon(null, 20, 'pending') }}ждёт оплаты</span>
        <span>{{ People::moon(null, 20, 'suspended') }}отключён</span>
    </div>
</x-filament-panels::page>
