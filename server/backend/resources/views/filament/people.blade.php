<x-filament-panels::page>
    <div class="vp-people">
        <div class="vp-person vp-person-head vp-small">
            <span></span>
            <span>Человек</span>
            <span>Подписка</span>
            <button type="button" wire:click="turnSort" title="Поменять порядок">
                Подключался: {{ $this->sort === 'seen-asc' ? 'сначала кто давно не был' : 'сначала кто в сети' }}
                <x-filament::icon :icon="$this->sort === 'seen-asc' ? \Filament\Support\Icons\Heroicon::ChevronUp : \Filament\Support\Icons\Heroicon::ChevronDown" />
            </button>
        </div>
        {{ $this->table }}
    </div>
</x-filament-panels::page>
