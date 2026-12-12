<x-filament-widgets::widget>
    <x-filament::section heading="Пульс ночи" description="Что происходит прямо сейчас: задания vampn летят золотыми кометами к луне, просьбы людей - алыми волнами над их ячейкой, тесты VPN - светлыми кругами. Светлячки у луны - кто в сети.">
        <div class="vp-pulse" wire:ignore>
            <div class="vp-pulse-online">
                <div class="vp-heart"></div>
                <b id="vp-pulse-online">—</b>
                <span class="vp-kicker">в сети сейчас</span>
            </div>
            <ul id="vp-pulse-feed"><li><span class="vp-feed-i">…</span><span class="vp-feed-t">слушаю ночь</span><time></time></li></ul>
        </div>
    </x-filament::section>
</x-filament-widgets::widget>
