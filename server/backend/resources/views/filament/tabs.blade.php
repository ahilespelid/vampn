{{-- Вкладки раздела: ссылки на его страницы --}}
<nav class="vp-tabs" aria-label="{{ $name }}">
    @foreach ($tabs as $t)
        <a href="{{ $t['url'] }}" @if ($t['active']) aria-current="page" @endif>{{ $t['label'] }}</a>
    @endforeach
</nav>
