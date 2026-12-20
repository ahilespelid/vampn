{{-- Ночная сцена и заставка (крылан, эпиграф, надпись vampn): одна разметка для админки и кабинета.
     $vpEpi - Epigraph::forDisplay() или null, $vpSkip - подпись внизу. --}}
@php
    $vpEpiLines = $vpEpi ? $vpEpi['lines'] : [];
    $vpEpiCount = count(array_filter($vpEpiLines, fn ($l) => $l !== ''));
    $vpEpiGaps = count($vpEpiLines) - $vpEpiCount;
    $vpEpiI = 0;
    $vpSkip = $vpSkip ?? 'нажмите, чтобы войти';
@endphp
<div id="vp-stage" aria-hidden="true"></div>
<div id="vp-intro" aria-hidden="true" data-epi="{{ $vpEpi ? $vpEpiCount : 0 }}">
    @if ($vpEpi)
        <div class="vp-epi" style="--n: {{ $vpEpiCount }}; --g: {{ $vpEpiGaps }}; --t: {{ $vpEpi['title'] !== '' ? 1 : 0 }}">
            @if ($vpEpi['title'] !== '')
                <div class="vp-epi-title"><span>{{ $vpEpi['title'] }}</span></div>
            @endif
            @foreach ($vpEpiLines as $line)
                @if ($line === '')
                    <div class="vp-epi-gap"></div>
                @else
                    <div class="vp-epi-line{{ $vpEpiI === $vpEpiCount - 1 ? ' vp-epi-last' : '' }}" style="--i: {{ $vpEpiI++ }}">{{ $line }}</div>
                @endif
            @endforeach
            @if ($vpEpi['author'] !== '')
                <div class="vp-epi-author" style="--i: {{ $vpEpiCount + 1 }}">{{ $vpEpi['author'] }}</div>
            @endif
        </div>
    @endif
    <div class="vp-intro-title">@foreach (str_split('vampn') as $i => $ch)<span style="--d: {{ $i * 0.12 }}s">{{ $ch }}</span>@endforeach</div>
    <div class="vp-intro-sub">your network.</div>
    <div class="vp-intro-skip">{{ $vpSkip }}</div>
</div>
