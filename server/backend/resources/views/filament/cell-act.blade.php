<div class="vp-act"><div><b>{{ $label }}</b><span class="vp-muted vp-small">{{ $text }}</span></div>
    <x-filament::button color="gray" wire:click="replaceMountedAction('{{ $name }}', { cell: {{ $n }} })">{{ $button }}</x-filament::button></div>
