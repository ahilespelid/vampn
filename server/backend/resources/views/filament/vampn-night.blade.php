{{-- Ночная сцена (three.js) под страницей и вход: крылан пролетает, потом открывается страница. Сборка: resources/night. --}}
<div id="vp-stage" aria-hidden="true"></div>
<div id="vp-intro" aria-hidden="true">
    <div class="vp-intro-title">@foreach (str_split('vampn') as $i => $ch)<span style="animation-delay: {{ 3.6 + $i * 0.12 }}s">{{ $ch }}</span>@endforeach</div>
    <div class="vp-intro-sub">your network.</div>
    <div class="vp-intro-skip">нажмите, чтобы войти</div>
</div>
<script type="module" src="{{ asset('vampn/night.js') }}?v={{ @filemtime(public_path('vampn/night.js')) }}"></script>
