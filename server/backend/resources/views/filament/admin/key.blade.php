{{-- Ключ человека для суперадмина: QR для AmneziaVPN, ключ (токен) vpn:// с кнопкой «скопировать», .conf. --}}
<div class="vp-key" x-data="{ copied: false }">
    <div class="vp-key-grid">
        <div class="vp-key-qr"><img src="{{ $qr }}" alt="QR-код ключа для AmneziaVPN"></div>
        <div class="vp-key-side">
            <div class="vp-kicker">профиль в AmneziaVPN</div>
            <div class="vp-title">{{ $k['profile'] ?? $k['name'] }}</div>
            @if ($k['with_friend'])
                <p class="vp-key-note">Ключ сейчас у друга: {{ $k['with_friend'] }}. У владельца он не работает, пока друг его не вернёт.</p>
            @endif
            <div class="vp-kicker" style="margin-top:1rem">ключ (токен)</div>
            <textarea x-ref="link" readonly rows="5" class="vp-pre vp-key-link" x-on:focus="$el.select()">{{ $k['link'] }}</textarea>
            <div class="vp-actions" style="margin-top:.6rem">
                <button type="button" class="vp-btn"
                        x-on:click="navigator.clipboard.writeText($refs.link.value).then(() => { copied = true; setTimeout(() => copied = false, 1600) })">
                    <span x-show="!copied">скопировать ключ</span><span x-show="copied" x-cloak>скопировано</span>
                </button>
                <span class="vp-muted" style="font-size:.8rem">AmneziaVPN: «+» → «Вставить ключ» или «Сканировать QR»</span>
            </div>
        </div>
    </div>
    @if ($k['conf'])
        <details class="vp-key-conf">
            <summary>.conf (WireGuard / AmneziaWG)</summary>
            <div class="vp-pre">{{ $k['conf'] }}</div>
        </details>
    @endif
</div>
