{{-- Оформление веб-админки vampn: ночь, кровь и золото. Без сборки: обычный CSS поверх Filament. --}}
@php
    $vpPage = request()->routeIs('filament.admin.auth.login') ? 'login' : (request()->routeIs('filament.admin.pages.dashboard') ? 'dashboard' : 'inner');
    $vpPulse = auth()->check() ? route('admin.pulse') : null;
@endphp
<script>
  window.VAMPN_NIGHT = {page: @json($vpPage), pulse: @json($vpPulse)};
  (function () {
    var play = false;
    try {
      var seen = sessionStorage.getItem('vp-intro-seen');
      play = @json($vpPage) === 'login' || (@json($vpPage) === 'dashboard' && !seen);
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { play = false; }
    } catch (e) {}
    if (play) { document.documentElement.classList.add('vp-intro'); }
  })();
</script>
<link rel="preconnect" href="https://fonts.bunny.net">
<link href="https://fonts.bunny.net/css?family=cormorant-garamond:500,500i,600,600i,700&display=swap" rel="stylesheet" />
<style>
  :root {
    --vp-blood: #c41e3a; --vp-blood-deep: #5b0a16; --vp-gold: #d4af37; --vp-gold-soft: rgba(212,175,55,.28);
    --vp-night: #07020a; --vp-ink: #120509; --vp-card: rgba(22,6,11,.82); --vp-line: rgba(212,175,55,.18);
  }
  html.dark { background: #050204; }
  html.dark body.fi-body, html.dark .fi-simple-layout {
    background:
      radial-gradient(1200px 600px at 85% -10%, rgba(196,30,58,.20), transparent 60%),
      radial-gradient(900px 500px at -10% 110%, rgba(120,20,60,.22), transparent 60%),
      radial-gradient(2px 2px at 20% 30%, rgba(255,240,200,.35), transparent 50%),
      radial-gradient(1.5px 1.5px at 70% 20%, rgba(255,240,200,.30), transparent 50%),
      radial-gradient(1.5px 1.5px at 40% 80%, rgba(255,240,200,.22), transparent 50%),
      linear-gradient(180deg, #0b0309 0%, var(--vp-night) 55%, #030104 100%) !important;
    background-attachment: fixed !important;
  }
  html.dark .fi-sidebar, html.dark .fi-topbar, html.dark .fi-topbar nav {
    background: linear-gradient(180deg, rgba(18,4,9,.96), rgba(9,2,5,.96)) !important;
    border-color: var(--vp-line) !important;
  }
  html.dark .fi-sidebar { border-right: 1px solid var(--vp-line); }
  html.dark .fi-sidebar-item-button:hover, html.dark .fi-sidebar-item.fi-active .fi-sidebar-item-button {
    background: linear-gradient(90deg, rgba(196,30,58,.28), rgba(196,30,58,.04)) !important;
  }
  html.dark .fi-sidebar-item.fi-active .fi-sidebar-item-label, html.dark .fi-sidebar-item.fi-active .fi-sidebar-item-icon { color: var(--vp-gold) !important; }
  html.dark .fi-sidebar-group-label { color: rgba(212,175,55,.7) !important; letter-spacing: .18em; text-transform: uppercase; font-size: .68rem; }
  .fi-header-heading, .fi-simple-header-heading, .fi-section-header-heading, .fi-wi-stats-overview-stat-value, .vp-serif {
    font-family: 'Cormorant Garamond', Georgia, serif !important; letter-spacing: .02em;
  }
  html.dark .fi-header-heading, html.dark .fi-simple-header-heading {
    background: linear-gradient(180deg, #f4dc93, #b8892a); -webkit-background-clip: text; background-clip: text; color: transparent !important;
    font-weight: 700; font-size: 2.1rem;
  }
  html.dark .fi-section, html.dark .fi-ta-ctn, html.dark .fi-wi-stats-overview-stat, html.dark .fi-simple-main, html.dark .fi-modal-window, html.dark .fi-dropdown-panel {
    background: var(--vp-card) !important; border: 1px solid var(--vp-line) !important;
    box-shadow: 0 0 0 1px rgba(0,0,0,.4), 0 18px 50px -20px rgba(196,30,58,.35), inset 0 1px 0 rgba(255,220,150,.05) !important;
  }
  /* размытие фона - только у карточек без меню внутри: backdrop-filter делает элемент «рамкой» для fixed-меню,
     и выпадающие меню таблиц и разделов обрезались бы его краем */
  html.dark .fi-wi-stats-overview-stat, html.dark .fi-simple-main { backdrop-filter: blur(6px); }
  html.dark .fi-section, html.dark .fi-ta-ctn { background: rgba(20,5,10,.9) !important; }
  /* меню и окна читаются поверх таблицы: почти непрозрачные */
  html.dark .fi-dropdown-panel { background: rgba(17,4,9,.97) !important; }
  html.dark .fi-modal-window { background: linear-gradient(180deg, rgba(26,6,12,.98), rgba(12,3,7,.98)) !important; }
  html.dark .fi-dropdown-list:not(:first-child) { border-top: 1px solid var(--vp-line); }
  html.dark .fi-modal-heading { font-family: 'Cormorant Garamond', Georgia, serif; font-size: 1.55rem !important; color: #f3d98c; }
  html.dark .fi-wi-stats-overview-stat-value { color: #f3d98c !important; font-size: 2.3rem !important; }
  html.dark .fi-wi-stats-overview-stat-label { color: rgba(240,220,200,.75) !important; text-transform: uppercase; letter-spacing: .12em; font-size: .7rem; }
  html.dark .fi-ta-header-cell { background: rgba(40,8,16,.55) !important; }
  html.dark .fi-ta-row:hover { background: rgba(196,30,58,.08) !important; }
  html.dark .fi-btn-color-primary, html.dark .fi-color-primary.fi-btn {
    background: linear-gradient(180deg, #d42645, #8e0f25) !important; box-shadow: 0 6px 20px -8px rgba(196,30,58,.8), inset 0 1px 0 rgba(255,255,255,.18) !important;
  }
  .fi-simple-main { position: relative; overflow: hidden; }
  .fi-simple-main::before {
    content: ''; position: absolute; inset: -30% -10% auto auto; width: 70%; height: 70%;
    background: url('{{ asset('vampn/mark.svg') }}') no-repeat center / contain; opacity: .07; pointer-events: none; transform: rotate(-8deg);
  }
  .fi-logo img { filter: drop-shadow(0 0 12px rgba(196,30,58,.45)); }
  /* голоса: шкала критической массы */
  .vp-meter { height: .55rem; border-radius: 999px; background: rgba(255,255,255,.06); position: relative; overflow: visible; }
  .vp-meter > i { position: absolute; inset: 0 auto 0 0; border-radius: 999px; background: linear-gradient(90deg, #7a0f1f, #e0284a); box-shadow: 0 0 14px rgba(224,40,74,.6); }
  .vp-meter > b { position: absolute; top: -.35rem; bottom: -.35rem; width: 2px; background: var(--vp-gold); box-shadow: 0 0 8px var(--vp-gold); }
  .vp-card { border: 1px solid var(--vp-line); border-radius: 1rem; padding: 1rem 1.1rem; background: linear-gradient(180deg, rgba(40,8,16,.55), rgba(14,3,7,.7)); }
  .vp-card.vp-hot { border-color: rgba(224,40,74,.55); box-shadow: 0 0 0 1px rgba(224,40,74,.25), 0 0 40px -10px rgba(224,40,74,.6); animation: vp-pulse 2.4s ease-in-out infinite; }
  @keyframes vp-pulse { 50% { box-shadow: 0 0 0 1px rgba(224,40,74,.45), 0 0 55px -8px rgba(224,40,74,.85); } }
  .vp-grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr)); }
  .vp-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; }
  .vp-right { text-align: right; }
  .vp-kicker { font-size: .7rem; text-transform: uppercase; letter-spacing: .14em; color: rgba(240,220,205,.55); }
  .vp-title { font-family: 'Cormorant Garamond', Georgia, serif; font-size: 1.6rem; line-height: 1.15; color: #f3d98c; margin-top: .15rem; }
  .vp-card .vp-meter { margin: .9rem 0 .7rem; }
  .vp-facts { display: flex; flex-wrap: wrap; gap: .35rem 1.2rem; font-size: .85rem; color: rgba(240,220,205,.75); }
  .vp-facts b { color: #f3d98c; font-weight: 600; }
  .vp-alarm { color: #ff6b81; font-weight: 600; text-transform: uppercase; letter-spacing: .1em; font-size: .72rem; align-self: center; }
  .vp-who { display: flex; flex-wrap: wrap; gap: .3rem; margin-top: .7rem; }
  .vp-who span { font-size: .72rem; padding: .12rem .5rem; border-radius: 999px; background: rgba(255,255,255,.05); border: 1px solid var(--vp-line); color: rgba(240,220,205,.8); }
  .vp-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin-top: 1rem; }
  .vp-link { font-size: .8rem; color: var(--vp-gold); margin-left: auto; text-decoration: underline; text-underline-offset: 3px; opacity: .85; }
  .vp-empty { display: flex; align-items: center; gap: 1rem; color: rgba(240,220,205,.6); font-size: .95rem; padding: .5rem 0; }
  .vp-empty img { opacity: .5; }
  .vp-num { font-family: 'Cormorant Garamond', Georgia, serif; font-size: 2.6rem; line-height: 1; color: #f3d98c; }
  .vp-muted { color: rgba(240,220,205,.62); }
  .vp-pre { white-space: pre-wrap; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .78rem; line-height: 1.45;
    background: rgba(0,0,0,.45); border: 1px solid var(--vp-line); border-radius: .6rem; padding: .8rem 1rem; max-height: 32rem; overflow: auto; }
  /* управление: окно ключа, таблицы на странице человека, ячейки */
  .vp-key-grid { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: 1.4rem; align-items: start; }
  @media (max-width: 720px) { .vp-key-grid { grid-template-columns: 1fr; } }
  .vp-key-qr { background: #fff; border-radius: .9rem; padding: .6rem; box-shadow: 0 0 0 1px var(--vp-gold-soft), 0 18px 40px -18px rgba(196,30,58,.7); }
  .vp-key-qr img { display: block; width: 100%; height: auto; image-rendering: pixelated; }
  .vp-key-link { width: 100%; resize: none; word-break: break-all; color: rgba(240,225,210,.9); }
  .vp-key-note { margin-top: .5rem; font-size: .85rem; color: #ffb3bf; }
  .vp-key-conf { margin-top: 1rem; }
  .vp-key-conf summary { cursor: pointer; color: var(--vp-gold); font-size: .85rem; margin-bottom: .5rem; }
  .vp-btn { display: inline-flex; align-items: center; gap: .4rem; padding: .45rem .9rem; border-radius: .6rem; font-size: .85rem; font-weight: 600; color: #fff;
    background: linear-gradient(180deg, #d42645, #8e0f25); box-shadow: 0 6px 20px -8px rgba(196,30,58,.8), inset 0 1px 0 rgba(255,255,255,.18); }
  .vp-btn:hover { filter: brightness(1.12); }
  .vp-mini { width: 100%; border-collapse: collapse; font-size: .85rem; }
  .vp-mini th { text-align: left; font-weight: 500; font-size: .68rem; text-transform: uppercase; letter-spacing: .12em; color: rgba(240,220,205,.55);
    padding: .35rem .6rem; border-bottom: 1px solid var(--vp-line); }
  .vp-mini td { padding: .45rem .6rem; border-bottom: 1px solid rgba(212,175,55,.08); color: rgba(240,225,210,.88); }
  .vp-mini tr.vp-me td { background: rgba(196,30,58,.12); }
  .vp-mini a { color: #f3d98c; text-decoration: underline; text-underline-offset: 3px; }
  .vp-tag { font-size: .68rem; padding: .05rem .45rem; border-radius: 999px; border: 1px solid var(--vp-gold-soft); color: #f3d98c; margin-left: .3rem; }
  [x-cloak] { display: none !important; }
  /* ---------- ночная сцена (three.js) под страницей ---------- */
  {!! file_get_contents(resource_path('night/intro.css')) !!}
  html.vp-night-on, html.vp-night-on body.fi-body, html.vp-night-on .fi-simple-layout { background: #040205 !important; }
  html.vp-night-on body.fi-body { background: transparent !important; }
  .fi-layout, .fi-simple-layout { position: relative; z-index: 1; }
  html.vp-night-on .fi-simple-layout { background: transparent !important; }
  html.vp-night-on .fi-main-ctn, html.vp-night-on .fi-body > div { background: transparent !important; }
  html.vp-night-on .fi-sidebar { background: linear-gradient(180deg, rgba(14,3,8,.78), rgba(6,1,4,.86)) !important; backdrop-filter: blur(10px); }
  html.vp-night-on .fi-topbar, html.vp-night-on .fi-topbar nav { background: rgba(10,2,6,.84) !important; }
  html.vp-night-on .fi-wi-stats-overview-stat, html.vp-night-on .fi-simple-main {
    background: rgba(16,4,9,.8) !important; backdrop-filter: blur(10px) saturate(1.2);
  }
  html.vp-night-on .fi-section, html.vp-night-on .fi-ta-ctn { background: rgba(16,4,9,.9) !important; }
  /* «ещё раз» на карточке входа: медальон с золотым треугольником, сложенные за ним крылья раскрываются при наведении */
  .vp-replay { position: absolute; top: 18px; left: 34px; z-index: 5; display: flex; align-items: center; height: 44px; padding: 0;
    background: none; border: none; cursor: pointer; -webkit-tap-highlight-color: transparent; }
  .vp-replay-bat { position: relative; width: 38px; height: 38px; flex-shrink: 0; }
  .vp-replay-disc { position: absolute; inset: 0; z-index: 1; border-radius: 50%; display: grid; place-items: center;
    background: radial-gradient(circle at 36% 30%, #6b1222 0%, #2a060d 55%, #120306 100%); border: 1px solid rgba(226,177,74,.6);
    box-shadow: inset 0 0 8px rgba(0,0,0,.85), 0 0 0 3px rgba(196,30,58,.12), 0 0 14px rgba(196,30,58,.35);
    animation: vp-replay-beat 3.2s ease-in-out infinite; transition: transform .25s ease, box-shadow .25s ease; }
  .vp-replay-disc svg { width: 20px; height: 20px; margin-left: 2px; filter: drop-shadow(0 0 4px rgba(243,217,140,.45)); }
  .vp-replay-wing { position: absolute; top: 6px; width: 30px; height: 18px; fill: #6e1020; stroke: rgba(226,177,74,.6); stroke-width: .8;
    transition: transform .4s cubic-bezier(.3,1.5,.5,1); }
  .vp-replay-wing-l { right: 26px; transform-origin: 100% 45%; transform: rotate(30deg) scaleX(.5); }
  .vp-replay-wing-r { left: 26px; transform-origin: 0% 45%; transform: rotate(-30deg) scaleX(.5); }
  .vp-replay-label { margin-left: 32px; font-family: ui-monospace, 'IBM Plex Mono', monospace; font-size: 10px; letter-spacing: .3em; text-transform: uppercase;
    color: rgba(243,217,140,.85); opacity: 0; transform: translateX(-6px); transition: opacity .25s ease, transform .25s ease; white-space: nowrap; }
  .vp-replay:hover .vp-replay-disc, .vp-replay:focus-visible .vp-replay-disc { transform: scale(1.06);
    box-shadow: inset 0 0 8px rgba(0,0,0,.85), 0 0 0 3px rgba(196,30,58,.25), 0 0 24px rgba(255,40,70,.7); }
  .vp-replay:hover .vp-replay-wing-l, .vp-replay:focus-visible .vp-replay-wing-l { transform: rotate(-4deg) scaleX(1); animation: vp-flap-l .5s ease-in-out .4s 2; }
  .vp-replay:hover .vp-replay-wing-r, .vp-replay:focus-visible .vp-replay-wing-r { transform: rotate(4deg) scaleX(1); animation: vp-flap-r .5s ease-in-out .4s 2; }
  .vp-replay:hover .vp-replay-label, .vp-replay:focus-visible .vp-replay-label { opacity: 1; transform: none; }
  .vp-replay:focus-visible { outline: none; }
  .vp-replay:focus-visible .vp-replay-disc { outline: 2px solid rgba(243,217,140,.8); outline-offset: 3px; }
  .vp-replay:active .vp-replay-disc { transform: scale(.94); }
  @keyframes vp-replay-beat { 0%, 100% { box-shadow: inset 0 0 8px rgba(0,0,0,.85), 0 0 0 3px rgba(196,30,58,.12), 0 0 14px rgba(196,30,58,.35); }
    8% { box-shadow: inset 0 0 8px rgba(0,0,0,.85), 0 0 0 4px rgba(196,30,58,.22), 0 0 22px rgba(255,40,70,.6); }
    16% { box-shadow: inset 0 0 8px rgba(0,0,0,.85), 0 0 0 3px rgba(196,30,58,.12), 0 0 14px rgba(196,30,58,.35); }
    24% { box-shadow: inset 0 0 8px rgba(0,0,0,.85), 0 0 0 4px rgba(196,30,58,.2), 0 0 20px rgba(255,40,70,.5); } }
  @keyframes vp-flap-l { 50% { transform: rotate(16deg) scaleX(.75); } }
  @keyframes vp-flap-r { 50% { transform: rotate(-16deg) scaleX(.75); } }
  @media (prefers-reduced-motion: reduce) { .vp-replay-disc { animation: none; } }
  html.vp-intro .fi-layout, html.vp-intro .fi-topbar-ctn, html.vp-intro .fi-topbar, html.vp-intro .fi-simple-main, html.vp-intro .fi-simple-layout header { opacity: 0; transform: translateY(30px) scale(.985); filter: blur(14px); }
  .fi-layout, .fi-topbar-ctn, .fi-topbar, .fi-simple-main { transition: opacity 1.4s ease, transform 1.6s cubic-bezier(.2,.8,.2,1), filter 1.6s ease; }
  /* страница: всё входит волной */
  @keyframes vp-rise { from { opacity: 0; transform: translateY(26px) scale(.98); filter: blur(8px); } to { opacity: 1; transform: none; filter: none; } }
  @keyframes vp-slide { from { opacity: 0; transform: translateX(-30px); } to { opacity: 1; transform: none; } }
  .fi-main .fi-header, .fi-main .fi-wi-widget, .fi-main .fi-section, .fi-main .fi-ta-ctn, .fi-wi-stats-overview-stat { animation: vp-rise .9s cubic-bezier(.2,.8,.2,1) backwards; }
  .fi-wi-stats-overview-stat:nth-child(2) { animation-delay: .08s; } .fi-wi-stats-overview-stat:nth-child(3) { animation-delay: .16s; } .fi-wi-stats-overview-stat:nth-child(4) { animation-delay: .24s; }
  .fi-main .fi-wi-widget:nth-child(2) { animation-delay: .18s; } .fi-main .fi-wi-widget:nth-child(3) { animation-delay: .3s; } .fi-main .fi-wi-widget:nth-child(4) { animation-delay: .42s; } .fi-main .fi-wi-widget:nth-child(5) { animation-delay: .54s; }
  .fi-sidebar-item { animation: vp-slide .7s cubic-bezier(.2,.8,.2,1) backwards; }
  .fi-sidebar-item:nth-child(2) { animation-delay: .06s; } .fi-sidebar-item:nth-child(3) { animation-delay: .12s; } .fi-sidebar-item:nth-child(4) { animation-delay: .18s; }
  html.vp-intro .fi-main .fi-wi-widget, html.vp-intro .fi-main .fi-section, html.vp-intro .fi-wi-stats-overview-stat, html.vp-intro .fi-sidebar-item { animation-play-state: paused; }
  .fi-header-heading { background-size: 200% 100% !important; animation: vp-shimmer 7s linear infinite; }
  @keyframes vp-shimmer { 0% { background-position: 0% 50%; } 100% { background-position: 200% 50%; } }
  html.dark .fi-header-heading { background-image: linear-gradient(100deg, #b8892a 0%, #f6e0a0 25%, #b8892a 50%, #f6e0a0 75%, #b8892a 100%) !important; }
  .fi-wi-stats-overview-stat, .vp-card { transition: transform .35s cubic-bezier(.2,.8,.2,1), box-shadow .35s; }
  .fi-wi-stats-overview-stat:hover, .vp-card:hover { transform: translateY(-4px); box-shadow: 0 0 0 1px rgba(212,175,55,.35), 0 26px 60px -24px rgba(196,30,58,.7) !important; }
  html.vp-heartbeat body::after { content: ''; position: fixed; inset: 0; z-index: 30; pointer-events: none; box-shadow: inset 0 0 120px 20px rgba(220,20,50,.0);
    animation: vp-beat 1.1s ease-in-out infinite; }
  @keyframes vp-beat { 0%, 100% { box-shadow: inset 0 0 80px 0 rgba(220,20,50,.0); } 15% { box-shadow: inset 0 0 140px 30px rgba(220,20,50,.55); } 30% { box-shadow: inset 0 0 70px 0 rgba(220,20,50,.15); } 45% { box-shadow: inset 0 0 120px 20px rgba(220,20,50,.45); } }
  /* пульс ночи: лента событий */
  .vp-pulse { display: grid; gap: 1rem; grid-template-columns: minmax(0, 13rem) minmax(0, 1fr); align-items: start; }
  @media (max-width: 800px) { .vp-pulse { grid-template-columns: 1fr; } }
  .vp-pulse-online { text-align: center; padding: 1rem; border: 1px solid var(--vp-line); border-radius: 1rem; background: radial-gradient(circle at 50% 30%, rgba(196,30,58,.25), transparent 70%); }
  .vp-pulse-online b { display: block; font-family: 'Cormorant Garamond', Georgia, serif; font-size: 4rem; line-height: 1; color: #f3d98c; text-shadow: 0 0 24px rgba(243,217,140,.45); }
  .vp-heart { width: 54px; height: 54px; margin: .2rem auto .4rem; border-radius: 50%; background: radial-gradient(circle, #ff3b55 0%, #8e0f25 60%, transparent 70%);
    animation: vp-heart 1.6s ease-in-out infinite; box-shadow: 0 0 30px rgba(255,40,70,.6); }
  @keyframes vp-heart { 0%, 100% { transform: scale(.85); } 12% { transform: scale(1.08); } 24% { transform: scale(.92); } 36% { transform: scale(1.03); } }
  #vp-pulse-feed { list-style: none; margin: 0; padding: 0; display: grid; gap: .35rem; max-height: 22rem; overflow: hidden;
    mask-image: linear-gradient(180deg, #000 75%, transparent); -webkit-mask-image: linear-gradient(180deg, #000 75%, transparent); }
  #vp-pulse-feed li { display: grid; grid-template-columns: 1.8rem 1fr auto; gap: .6rem; align-items: center; padding: .45rem .7rem; border-radius: .7rem;
    background: rgba(255,255,255,.03); border: 1px solid rgba(212,175,55,.08); font-size: .85rem; color: rgba(240,225,210,.85); }
  #vp-pulse-feed li.vp-new { animation: vp-in .9s cubic-bezier(.2,.9,.2,1); }
  @keyframes vp-in { from { opacity: 0; transform: translateX(-28px); background: rgba(196,30,58,.35); } to { opacity: 1; transform: none; } }
  #vp-pulse-feed li time { font-family: ui-monospace, monospace; font-size: .72rem; color: rgba(240,220,205,.45); }
  .vp-feed-i { text-align: center; }
  #vp-pulse-feed .vp-feed-alert { border-color: rgba(255,60,80,.5); background: rgba(160,10,30,.25); }
  #vp-pulse-feed .vp-feed-vote .vp-feed-t { color: #ffb3bf; }
  #vp-pulse-feed .vp-feed-job .vp-feed-t { color: #f3d98c; }
  @media (prefers-reduced-motion: reduce) { .vp-card.vp-hot, .vp-heart, .fi-header-heading { animation: none; } }
</style>
