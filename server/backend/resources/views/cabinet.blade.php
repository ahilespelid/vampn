{{-- Кабинет vampn для всех: вход по коду на почту, свои и принятые ключи. Работает через тот же API, что приложения (/v1).
     Оформление - как у админки: ночная сцена, заставка (крылан, эпиграф, надпись vampn), золото и Cormorant.
     Скрипт: resources/cabinet/cabinet.js (собирается в public/vampn/cabinet.js, см. resources/night/build.sh). --}}
<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#07020a">
<title>vampn · кабинет</title>
<link rel="icon" href="{{ asset('vampn/favicon.png') }}" type="image/png">
<link rel="apple-touch-icon" href="{{ asset('vampn/apple-touch-icon.png') }}">
<link rel="preconnect" href="https://fonts.bunny.net">
<link href="https://fonts.bunny.net/css?family=cormorant-garamond:500,500i,600,600i,700|inter:400,500,600&display=swap" rel="stylesheet">
<script>
  // заставка - один раз за сеанс браузера (как в админке); «ещё раз» - кнопка в углу
  window.VAMPN_NIGHT = {page: 'cabinet', pulse: null};
  (function () {
    try {
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduce && !sessionStorage.getItem('vp-intro-seen')) { document.documentElement.classList.add('vp-intro'); }
    } catch (e) {}
  })();
</script>
<style>
{!! file_get_contents(resource_path('night/intro.css')) !!}
{!! file_get_contents(resource_path('cabinet/cabinet.css')) !!}
</style>
</head>
<body>
@include('night-intro', ['vpEpi' => \App\Models\Epigraph::forDisplay()])
<main id="cab" class="cab" data-api="{{ url('/') }}" aria-live="polite">
    <noscript><p class="cab-note">Кабинету нужен JavaScript.</p></noscript>
</main>
<script type="module" src="{{ asset('vampn/night.js') }}?v={{ @filemtime(public_path('vampn/night.js')) }}"></script>
<script type="module" src="{{ asset('vampn/cabinet.js') }}?v={{ @filemtime(public_path('vampn/cabinet.js')) }}"></script>
</body>
</html>
