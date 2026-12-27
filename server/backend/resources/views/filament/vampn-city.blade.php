{{-- Ночной город на входе в админку: public/vampn/city.js (WebGL2, без библиотек). Форма доступна сразу, сцена её не ждёт. --}}
<div id="vp-city" aria-hidden="true"></div>
<script defer src="{{ asset('vampn/city.js') }}?v={{ @filemtime(public_path('vampn/city.js')) }}"></script>
