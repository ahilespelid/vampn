{{-- Кнопка «скопировать»: $text, $label --}}
<span x-data="{ copied: false }">
    <x-filament::button color="gray" x-on:click="navigator.clipboard.writeText({{ \Illuminate\Support\Js::from($text) }}).then(() => { copied = true; setTimeout(() => copied = false, 1600) })">
        <span x-show="! copied">{{ $label }}</span><span x-show="copied" x-cloak>Скопировано</span>
    </x-filament::button>
</span>
