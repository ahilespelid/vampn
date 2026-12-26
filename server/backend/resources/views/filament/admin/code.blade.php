@php($term = $c->months ? \App\Filament\Support\People::months((int) $c->months).' с дня ввода' : 'бесплатно, без срока')
<div style="display:grid;grid-template-columns:minmax(0,1fr);gap:18px">
    <div class="vp-bigcode vp-code">{{ $c->code }}</div>
    <div>@include('filament.admin.copy', ['text' => $c->code, 'label' => 'Скопировать код'])</div>
    <ul class="vp-list">
        @if ($c->note)<li><span class="vp-muted">Для кого</span><span>{{ $c->note }}</span></li>@endif
        <li><span class="vp-muted">Условия</span><span>{{ $term }}</span></li>
        <li><span class="vp-muted">Сработает</span><span>один раз</span></li>
    </ul>
    <p class="vp-note">Ввести код в приложении пока негде: это поле ещё предстоит добавить. До этого выбирайте «Ключ на почту».</p>
</div>
