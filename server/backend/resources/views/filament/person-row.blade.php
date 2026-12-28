@php
    use App\Filament\Resources\UserResource;
    use App\Filament\Support\People;
    $u = $getRecord();
    [$main, $more, $color] = People::subscription($u);
    [$seen, $seenColor] = People::seen(People::seenAt($u));
    $keys = People::keyNames($u, (string) $this->tableSearch);
@endphp
<div class="vp-person">
    {{ People::moon($u) }}
    <div>
        <a class="vp-open" href="{{ UserResource::getUrl('view', ['record' => $u]) }}">{{ $u->email ?? $u->name }}</a>
        <div class="vp-keys vp-small">
            @foreach (array_slice($keys, 0, 3, true) as $id => $name)
                <a href="{{ People::keyUrl($id) }}" title="Открыть ключ {{ $name }}">{{ $name }}</a>
            @endforeach
            @if (count($keys) > 3)
                <span class="vp-muted">и ещё {{ count($keys) - 3 }}</span>
            @endif
        </div>
    </div>
    <div>{{ $main }}<div class="vp-small {{ $color }}">{{ $more }}</div></div>
    <div class="vp-small {{ $seenColor }}">{{ $seen }}</div>
</div>
