{{-- Ночная сцена (three.js) на входе: крылан прилетает, проступает эпиграф, встаёт надпись vampn, открывается страница.
     Сборка сцены: resources/night. Эпиграф - таблица epigraph, правится на странице «Эпиграф». --}}
@php
    $vpEpi = \App\Models\Epigraph::forDisplay();
@endphp
@include('night-intro', ['vpEpi' => $vpEpi])
<script type="module" src="{{ asset('vampn/night.js') }}?v={{ @filemtime(public_path('vampn/night.js')) }}"></script>
