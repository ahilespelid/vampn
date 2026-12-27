@php
    use App\Filament\Support\People;
    $u = $getRecord();
    [$main, $more, $color] = People::subscription($u);
    [$seen, $seenColor] = People::seen(People::seenAt($u));
@endphp
<div class="vp-person">
    {{ People::moon($u) }}
    <div><b>{{ $u->email ?? $u->name }}</b><div class="vp-muted vp-small">{{ People::keys($u) }}</div></div>
    <div>{{ $main }}<div class="vp-small {{ $color }}">{{ $more }}</div></div>
    <div class="vp-small {{ $seenColor }}">{{ $seen }}</div>
</div>
