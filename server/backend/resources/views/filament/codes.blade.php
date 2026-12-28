@php
    use App\Filament\Support\People;
    $codes = $this->codes();
@endphp
<x-filament-panels::page>
    @if ($codes->isEmpty())
        <p class="vp-nothing">Кодов пока нет. Нажмите «Выпустить код» и отправьте его человеку в любом мессенджере.</p>
    @else
        <ul class="vp-list">
            @foreach ($codes as $c)
                <li wire:key="code-{{ $c->id }}">
                    <span><span class="vp-code">{{ $c->code }}</span><br><span class="vp-muted vp-small">{{ $c->note ?: 'без пометки' }}, {{ $c->months ? People::months((int) $c->months) : 'бесплатно, без срока' }}, выпущен {{ People::date($c->created_at) }}</span></span>
                    <span class="vp-acts">
                        @if ($c->used_at)
                            <span class="vp-good">активировал {{ $c->used_by }}</span>
                        @else
                            <span class="vp-warn">ещё не ввели</span>
                            @include('filament.admin.copy', ['text' => $c->code, 'label' => 'Скопировать'])
                            {{ ($this->dropCodeAction)(['id' => $c->id]) }}
                        @endif
                    </span>
                </li>
            @endforeach
        </ul>
    @endif
</x-filament-panels::page>
