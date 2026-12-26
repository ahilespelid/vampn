<section>
    <h2 class="vp-h2">Сейчас</h2>
    <ul class="vp-list">
        <li><span>Людей в сети</span><b>{{ $online }} из {{ $people }}</b></li>
        @if ($cells === null)
            <li><span class="vp-warn">Серверы не ответили</span></li>
        @endif
        @foreach ($cells ?? [] as $c)
            <li><span>Сервер {{ $c['cell'] }}</span><span class="{{ str_starts_with($c['state'], 'актив') ? 'vp-good' : 'vp-bad' }}">{{ str_starts_with($c['state'], 'актив') ? 'работает' : $c['state'] }}</span></li>
        @endforeach
    </ul>
</section>
