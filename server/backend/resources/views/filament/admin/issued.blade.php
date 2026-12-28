<div style="display:grid;grid-template-columns:minmax(0,1fr);gap:18px">
    <ul class="vp-list">
        <li><span class="vp-muted">Кому</span><span>{{ $u->email }}</span></li>
        <li><span class="vp-muted">Подписка</span><span>{{ $sub[0] }}, {{ $sub[1] }}</span></li>
        <li><span class="vp-muted">Ключ</span><span>уже ждёт в приложении, вход по этой почте</span></li>
    </ul>
    {!! $key !!}
</div>
