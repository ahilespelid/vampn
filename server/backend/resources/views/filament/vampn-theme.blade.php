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
    backdrop-filter: blur(6px);
  }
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
  /* ---------- ночная сцена (three.js) под страницей ---------- */
  #vp-stage { position: fixed; inset: 0; z-index: 0; pointer-events: none; }
  #vp-stage canvas { display: block; width: 100% !important; height: 100% !important; }
  html.vp-night-on, html.vp-night-on body.fi-body, html.vp-night-on .fi-simple-layout { background: #040205 !important; }
  html.vp-night-on body.fi-body { background: transparent !important; }
  .fi-layout, .fi-simple-layout { position: relative; z-index: 1; }
  html.vp-night-on .fi-simple-layout { background: transparent !important; }
  html.vp-night-on .fi-main-ctn, html.vp-night-on .fi-body > div { background: transparent !important; }
  html.vp-night-on .fi-sidebar { background: linear-gradient(180deg, rgba(14,3,8,.78), rgba(6,1,4,.86)) !important; backdrop-filter: blur(10px); }
  html.vp-night-on .fi-topbar, html.vp-night-on .fi-topbar nav { background: rgba(10,2,6,.55) !important; backdrop-filter: blur(12px); }
  html.vp-night-on .fi-section, html.vp-night-on .fi-ta-ctn, html.vp-night-on .fi-wi-stats-overview-stat, html.vp-night-on .fi-simple-main {
    background: rgba(16,4,9,.8) !important; backdrop-filter: blur(10px) saturate(1.2);
  }
  /* вход: пока крылан летит, страницы не видно; потом она поднимается из тумана */
  #vp-intro { position: fixed; inset: 0; z-index: 40; display: flex; flex-direction: column; align-items: center; justify-content: flex-end;
    padding-bottom: 9vh; opacity: 0; pointer-events: none; transition: opacity 1.1s ease; cursor: pointer; }
  html.vp-intro #vp-intro { opacity: 1; pointer-events: auto; }
  #vp-intro .vp-intro-title { font-family: 'Cormorant Garamond', Georgia, serif; font-weight: 600; font-size: clamp(3.4rem, 11vw, 9rem); letter-spacing: .22em;
    padding-left: .22em; line-height: 1.1; filter: drop-shadow(0 0 26px rgba(196,30,58,.6)); perspective: 600px; }
  #vp-intro .vp-intro-title span { display: inline-block; opacity: 0; transform: translateY(40px) rotateX(70deg);
    background: linear-gradient(180deg, #fff1c4 0%, #e2b14a 45%, #8a5a14 80%, #4a2c06); -webkit-background-clip: text; background-clip: text; color: transparent; }
  #vp-intro .vp-intro-sub { margin-top: 1.2rem; letter-spacing: .6em; text-transform: uppercase; font-size: .78rem; color: rgba(240,210,170,.75); opacity: 0; }
  /* надпись vampn встаёт, когда крылан улетел и эпиграф дочитан (класс ставит сцена) */
  html.vp-title-on #vp-intro .vp-intro-title span { animation: vp-letter 1.2s cubic-bezier(.2,.9,.2,1) var(--d) forwards; }
  html.vp-title-on #vp-intro .vp-intro-sub { animation: vp-fade 1.4s .8s forwards; }
  /* эпиграф: по центру над городом, строки проступают по одной; размер - чтобы всё стихотворение влезло в экран */
  #vp-intro .vp-epi { position: absolute; left: 50%; top: 47%; transform: translate(-50%, -50%); width: min(720px, 88vw); text-align: center;
    font-family: 'Cormorant Garamond', Georgia, serif; font-style: italic; font-weight: 500; color: #efe3cf; line-height: 1.38;
    font-size: clamp(13px, calc(76vh / (var(--n) * 1.38 + var(--g) * .7 + var(--t) * 2.4 + 2.4)), 30px);
    text-shadow: 0 1px 2px rgba(0,0,0,.9), 0 0 22px rgba(4,2,5,.95); visibility: hidden; }
  #vp-intro .vp-epi::before { content: ''; position: absolute; inset: -14% -22%; z-index: -1; border-radius: 50%; opacity: 0;
    background: radial-gradient(ellipse at center, rgba(4,2,5,.62) 0%, rgba(4,2,5,.4) 42%, rgba(4,2,5,0) 70%); }
  html.vp-epi-on #vp-intro .vp-epi { visibility: visible; }
  html.vp-epi-on #vp-intro .vp-epi::before { animation: vp-fade 1.6s ease forwards; }
  .vp-epi-title { font-style: normal; font-weight: 600; text-transform: uppercase; letter-spacing: .34em; font-size: .62em; color: #e2b14a;
    display: flex; align-items: center; justify-content: center; gap: 1em; margin-bottom: 1.3em; opacity: 0; }
  .vp-epi-title::before, .vp-epi-title::after { content: ''; height: 1px; flex: 0 1 4.5em; background: linear-gradient(90deg, rgba(226,177,74,0), rgba(226,177,74,.8)); }
  .vp-epi-title::after { transform: scaleX(-1); }
  .vp-epi-line, .vp-epi-author { opacity: 0; text-wrap: balance; }
  .vp-epi-gap { height: .7em; }
  .vp-epi-last { color: #ff4f61; font-size: 1.18em; font-weight: 600; letter-spacing: .06em; margin-top: .25em; }
  .vp-epi-author { font-style: normal; font-weight: 600; font-size: .6em; letter-spacing: .38em; text-transform: uppercase; color: #e2b14a; margin-top: 1.6em; }
  .vp-epi-author::before { content: '— '; }
  html.vp-epi-on .vp-epi-title { animation: vp-fade 1.8s ease .1s forwards; }
  html.vp-epi-on .vp-epi-line, html.vp-epi-on .vp-epi-author { animation: vp-ink 1.7s cubic-bezier(.2,.7,.2,1) calc(.9s + var(--i) * .34s) forwards; }
  html.vp-epi-on .vp-epi-last { animation: vp-ink 1.7s cubic-bezier(.2,.7,.2,1) calc(.9s + var(--i) * .34s) forwards, vp-flare 2.4s ease calc(2.1s + var(--i) * .34s) 1 forwards; }
  @keyframes vp-ink { 0% { opacity: 0; filter: blur(10px); transform: translateY(.55em); letter-spacing: .14em; color: #f3d98c; }
    45% { opacity: 1; color: #f6e2a4; } 100% { opacity: 1; filter: none; transform: none; } }
  @keyframes vp-flare { 0% { text-shadow: 0 1px 2px rgba(0,0,0,.9); } 30% { text-shadow: 0 0 18px rgba(255,40,70,.95), 0 0 46px rgba(255,40,70,.7); }
    100% { text-shadow: 0 0 10px rgba(255,40,70,.6), 0 0 26px rgba(255,40,70,.35); } }
  html.vp-epi-out #vp-intro .vp-epi { animation: vp-epi-out 1.6s ease forwards; }
  @keyframes vp-epi-out { to { opacity: 0; filter: blur(8px); transform: translate(-50%, -54%) scale(.97); } }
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
  html.vp-epi-on:not(.vp-epi-out) #vp-stage::before { opacity: 1; }
  #vp-stage::before { content: ''; position: absolute; inset: 0; z-index: 1; pointer-events: none; opacity: 0; transition: opacity 2s ease; background: rgba(2,1,3,.26); }
  #vp-intro .vp-intro-skip { position: absolute; bottom: 2.2rem; font-size: .72rem; letter-spacing: .3em; text-transform: uppercase; color: rgba(240,220,205,.4);
    animation: vp-blink 2.4s 1.5s infinite; }
  @keyframes vp-letter { to { opacity: 1; transform: none; } }
  @keyframes vp-fade { to { opacity: 1; } }
  @keyframes vp-blink { 50% { opacity: .2; } }
  html.vp-intro .fi-layout, html.vp-intro .fi-topbar-ctn, html.vp-intro .fi-topbar, html.vp-intro .fi-simple-main, html.vp-intro .fi-simple-layout header { opacity: 0; transform: translateY(30px) scale(.985); filter: blur(14px); }
  .fi-layout, .fi-topbar-ctn, .fi-topbar, .fi-simple-main { transition: opacity 1.4s ease, transform 1.6s cubic-bezier(.2,.8,.2,1), filter 1.6s ease; }
  /* страница: всё входит волной */
  @keyframes vp-rise { from { opacity: 0; transform: translateY(26px) scale(.98); filter: blur(8px); } to { opacity: 1; transform: none; filter: none; } }
  @keyframes vp-slide { from { opacity: 0; transform: translateX(-30px); } to { opacity: 1; transform: none; } }
  .fi-main .fi-header, .fi-main .fi-wi-widget, .fi-main .fi-section, .fi-main .fi-ta-ctn, .fi-wi-stats-overview-stat { animation: vp-rise .9s cubic-bezier(.2,.8,.2,1) both; }
  .fi-wi-stats-overview-stat:nth-child(2) { animation-delay: .08s; } .fi-wi-stats-overview-stat:nth-child(3) { animation-delay: .16s; } .fi-wi-stats-overview-stat:nth-child(4) { animation-delay: .24s; }
  .fi-main .fi-wi-widget:nth-child(2) { animation-delay: .18s; } .fi-main .fi-wi-widget:nth-child(3) { animation-delay: .3s; } .fi-main .fi-wi-widget:nth-child(4) { animation-delay: .42s; } .fi-main .fi-wi-widget:nth-child(5) { animation-delay: .54s; }
  .fi-sidebar-item { animation: vp-slide .7s cubic-bezier(.2,.8,.2,1) both; }
  .fi-sidebar-item:nth-child(2) { animation-delay: .06s; } .fi-sidebar-item:nth-child(3) { animation-delay: .12s; } .fi-sidebar-item:nth-child(4) { animation-delay: .18s; }
  html.vp-intro .fi-main .fi-wi-widget, html.vp-intro .fi-main .fi-section, html.vp-intro .fi-wi-stats-overview-stat, html.vp-intro .fi-sidebar-item { animation-play-state: paused; }
  .fi-header-heading { background-size: 200% 100% !important; animation: vp-shimmer 7s linear infinite; }
  @keyframes vp-shimmer { 0% { background-position: 0% 50%; } 100% { background-position: 200% 50%; } }
  html.dark .fi-header-heading { background-image: linear-gradient(100deg, #b8892a 0%, #f6e0a0 25%, #b8892a 50%, #f6e0a0 75%, #b8892a 100%) !important; }
  .fi-wi-stats-overview-stat, .vp-card { transition: transform .35s cubic-bezier(.2,.8,.2,1), box-shadow .35s; }
  .fi-wi-stats-overview-stat:hover, .vp-card:hover { transform: translateY(-4px); box-shadow: 0 0 0 1px rgba(212,175,55,.35), 0 26px 60px -24px rgba(196,30,58,.7) !important; }
  /* крыло рядом с камерой и критическая масса */
  #vp-stage::after { content: ''; position: absolute; inset: 0; pointer-events: none; opacity: 0; transition: opacity .25s;
    background: radial-gradient(ellipse at center, transparent 35%, rgba(120,0,20,.55) 100%); }
  html.vp-wingpass #vp-stage::after { opacity: 1; }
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
