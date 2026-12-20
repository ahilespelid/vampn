{{-- Ночная сцена (three.js) под страницей и вход: крылан прилетает, проступает эпиграф, встаёт надпись vampn, открывается страница.
     Сборка сцены: resources/night. Эпиграф - таблица epigraph, правится на странице «Эпиграф». --}}
@php
    $vpIntroPage = request()->routeIs('filament.admin.auth.login') || request()->routeIs('filament.admin.pages.dashboard');
    $vpEpi = $vpIntroPage ? \App\Models\Epigraph::forDisplay() : null;
@endphp
@include('night-intro', ['vpEpi' => $vpEpi])
<script type="module" src="{{ asset('vampn/night.js') }}?v={{ @filemtime(public_path('vampn/night.js')) }}"></script>
