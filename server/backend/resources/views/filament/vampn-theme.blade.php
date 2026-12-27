{{-- Оформление веб-админки vampn. Рабочие страницы спокойные; ночной город и заставка - только на входе.
     Без сборки: обычный CSS поверх Filament. Макет: mobile/design/mockups/04-admin.html --}}
@php($vpLogin = request()->routeIs('filament.admin.auth.login'))
@if ($vpLogin)
<script>
  window.VAMPN_NIGHT = {page: 'login', pulse: null};
  (function () {
    var play = true;
    try { play = ! window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    if (play) { document.documentElement.classList.add('vp-intro'); }
  })();
</script>
@endif
<style>
  :root {
    --vp-night: #0d0409; --vp-rail: #15060d; --vp-wine: #1b0710; --vp-wine2: #2c0f1b; --vp-line: #3a1a26; --vp-edge: #7d4455;
    --vp-moon: #f8ead2; --vp-muted: #bda9a0; --vp-blood: #d11f41; --vp-rose: #ff9aa8; --vp-gold: #f2c65c; --vp-ok: #58c896;
    --vp-gold-soft: rgba(242,198,92,.35); --vp-serif: 'Cormorant Garamond', Georgia, serif;
  }
  [x-cloak] { display: none !important; }
  html.dark, html.dark body.fi-body { background: var(--vp-night); color: var(--vp-moon); }
  .fi-body { font-size: 15px; font-variant-numeric: tabular-nums; }
  :focus-visible { outline: 2px solid var(--vp-gold); outline-offset: 2px; }
  /* меню */
  html.dark .fi-sidebar { background: var(--vp-rail) !important; border-right: 1px solid var(--vp-line); }
  html.dark .fi-sidebar-header, html.dark .fi-sidebar-header-ctn { background: transparent !important; box-shadow: none !important; border: 0 !important; }
  .fi-sidebar-nav { padding-inline: 14px !important; }
  .fi-sidebar-nav-groups, .fi-sidebar-group-items { row-gap: 2px !important; }
  .fi-sidebar-item-btn { padding: 10px 12px !important; border-radius: 10px !important; }
  html.dark .fi-sidebar-item-label { color: var(--vp-muted); font-weight: 400; font-size: 15px; }
  html.dark .fi-sidebar-item-btn:hover { background: transparent !important; }
  html.dark .fi-sidebar-item-btn:hover .fi-sidebar-item-label { color: var(--vp-moon); }
  html.dark .fi-sidebar-item.fi-active .fi-sidebar-item-btn { background: var(--vp-wine2) !important; }
  html.dark .fi-sidebar-item.fi-active .fi-sidebar-item-label { color: var(--vp-moon) !important; font-weight: 600; }
  .fi-sidebar-item-badge-ctn .fi-badge { background: var(--vp-blood) !important; color: #fff !important; border-radius: 11px; box-shadow: none !important; }
  .fi-sidebar-item-badge-ctn .fi-badge * { color: #fff !important; }
  html.dark .fi-sidebar-footer { border-top: 0; }

  /* страница */
  .fi-main { padding: 34px 40px 80px !important; max-width: 1240px !important; margin-inline: 0 !important; }
  .fi-page-header-main-ctn { padding-block: 0 !important; row-gap: 22px !important; }
  .fi-page-content { row-gap: 22px !important; }
  .fi-header { align-items: center !important; }
  .fi-header-heading { font-family: var(--vp-serif) !important; font-weight: 600 !important; font-size: 38px !important; line-height: 1.1 !important; letter-spacing: 0 !important; color: var(--vp-moon) !important; overflow-wrap: anywhere; }
  html.dark .fi-header-subheading { color: var(--vp-muted); font-size: 15px; max-width: 46rem; }
  .vp-back { display: inline-block; color: var(--vp-muted); margin-bottom: 14px; }
  .vp-back:hover { color: var(--vp-moon); }
  .vp-hero { display: flex; gap: 22px; align-items: center; font-size: 32px; }
  .vp-hero svg { flex-shrink: 0; }

  /* вкладки */
  .vp-tabs { display: flex; gap: 4px; flex-wrap: wrap; }
  .vp-tabs a, .vp-tabs button { padding: 8px 12px; border-radius: 9px; color: var(--vp-muted); cursor: pointer; }
  .vp-tabs a:hover, .vp-tabs button:hover { color: var(--vp-moon); }
  .vp-tabs [aria-current], .vp-tabs [aria-pressed=true] { background: var(--vp-wine2); color: var(--vp-moon); font-weight: 600; }

  /* карточки, таблицы, окна */
  html.dark .fi-section:not(.fi-section-not-contained), html.dark .fi-ta-ctn { background: var(--vp-wine); border-radius: 16px; box-shadow: none; border: 0; }
  html.dark .fi-ta-header-cell, html.dark .fi-ta-row.fi-striped { background: transparent; }
  html.dark .fi-ta-header-cell { color: var(--vp-muted); }
  html.dark .fi-ta-row:hover, html.dark .fi-ta-record:hover { background: var(--vp-wine2) !important; }
  @media (min-width: 861px) {
    html.dark .fi-ta-table td:has(.fi-ta-actions) { position: sticky; right: 0; z-index: 1; background: var(--vp-wine); }
    html.dark .fi-ta-row:hover td:has(.fi-ta-actions) { background: var(--vp-wine2); }
  }
  html.dark .fi-dropdown-panel { background: var(--vp-wine2) !important; border: 1px solid var(--vp-edge); border-radius: 12px; box-shadow: 0 14px 34px rgba(0,0,0,.45) !important; }
  html.dark .fi-dropdown-list-item:not(.fi-disabled):hover { background: #431a2a; }
  html.dark .fi-modal-window { background: var(--vp-wine) !important; box-shadow: none !important; }
  html.dark .fi-modal-close-overlay { background: rgba(3,1,3,.72); }
  .fi-modal-heading { font-family: var(--vp-serif) !important; font-weight: 600 !important; font-size: 30px !important; line-height: 1.1 !important; color: var(--vp-moon) !important; }
  html.dark .fi-modal-description { color: var(--vp-muted); font-size: 15px; }
  html.dark .fi-input-wrp { background: var(--vp-night); box-shadow: inset 0 0 0 1px var(--vp-edge); border-radius: 10px; }
  .fi-btn { min-height: 40px; border-radius: 10px !important; font-size: 15px !important; box-shadow: none !important; }
  html.dark .fi-btn.fi-color-primary:not(.fi-outlined) { background: var(--vp-blood); color: #fff; }
  html.dark .fi-btn.fi-color-primary:not(.fi-outlined):hover { background: #e12c4e; }
  html.dark input:not(:checked) + .fi-btn { background: transparent !important; border: 1px solid var(--vp-edge); color: var(--vp-moon) !important; font-weight: 400; }
  html.dark .fi-btn:not(.fi-color) { background: transparent; border: 1px solid var(--vp-edge); font-weight: 400; color: var(--vp-moon); }
  html.dark .fi-btn:not(.fi-color):hover { background: var(--vp-wine2); }

  /* общие мелочи */
  .vp-muted { color: var(--vp-muted); } .vp-small { font-size: 13.5px; }
  .vp-good { color: var(--vp-ok); } .vp-bad { color: var(--vp-rose); } .vp-warn { color: var(--vp-gold); }
  .vp-h2 { font-weight: 600; font-size: 18px; line-height: 1.3; }
  .vp-acts { display: flex; gap: 6px; align-items: center; justify-content: flex-end; flex-wrap: wrap; }
  .vp-list { list-style: none; margin: 8px 0 0; padding: 0; }
  .vp-list > li { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--vp-line); }
  .vp-list > li > :first-child { min-width: 0; overflow-wrap: anywhere; }
  .vp-nothing { padding: 26px 0; border-top: 1px solid var(--vp-line); color: var(--vp-muted); }
  .vp-link { color: var(--vp-gold); text-decoration: underline; text-underline-offset: 3px; }
  .vp-headline { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; }
  .vp-block { margin-top: 12px; }
  .vp-note { border-left: 3px solid var(--vp-gold); padding: 2px 0 2px 14px; }

  /* обзор */
  .vp-cols { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 44px; align-items: start; }
  .vp-side { display: grid; gap: 30px; }
  .vp-todo { list-style: none; margin: 12px 0 0; padding: 0; }
  .vp-todo li { display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 14px 0; border-top: 1px solid var(--vp-line); }
  .vp-todo b { display: block; font-weight: 600; overflow-wrap: anywhere; }
  .vp-money { background: var(--vp-wine); border-radius: 16px; padding: 20px 22px; }
  .vp-sum { font: 600 46px/1.1 var(--vp-serif); font-variant-numeric: lining-nums; margin: 4px 0 2px; }
  .vp-bars { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; align-items: end; height: 84px; margin-top: 18px; }
  .vp-bars div { display: grid; align-content: end; gap: 5px; height: 100%; text-align: center; font-size: 12.5px; color: var(--vp-muted); }
  .vp-bars i { display: block; background: #6b2a3c; border-radius: 4px 4px 0 0; }
  .vp-bars div:last-child { color: var(--vp-moon); } .vp-bars div:last-child i { background: var(--vp-gold); }

  /* люди */
  .vp-people .fi-ta-ctn { background: transparent !important; }
  .vp-people .fi-ta-record { border-radius: 0 !important; }
  .vp-people .fi-ta-actions .fi-btn { min-width: 122px; }
  .vp-person { display: grid; grid-template-columns: 34px minmax(0, 1.5fr) minmax(0, 1.25fr) minmax(0, 1fr); gap: 16px; align-items: center; width: 100%; }
  .vp-person b { font-weight: 600; overflow-wrap: anywhere; }
  .vp-legend { display: flex; gap: 20px; flex-wrap: wrap; color: var(--vp-muted); font-size: 13.5px; }
  .vp-legend span { display: inline-flex; gap: 8px; align-items: center; }
  .vp-keyrow { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr) auto; gap: 16px; align-items: center; padding: 13px 0; border-top: 1px solid var(--vp-line); }
  .vp-keyrow:first-of-type { margin-top: 10px; }

  /* подключение */
  .vp-ways { display: grid; grid-template-columns: 1.35fr 1fr; gap: 20px; }
  .vp-way { background: var(--vp-wine); border-radius: 16px; padding: 22px 24px; display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
  .vp-way > :last-child { margin-top: auto; }
  .vp-flow { list-style: none; margin: 0; padding: 0; }
  .vp-flow > li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.9fr) 150px; gap: 22px; align-items: center; padding: 16px 0; border-top: 1px solid var(--vp-line); }
  .vp-flow a { font-weight: 600; overflow-wrap: anywhere; } .vp-flow a:hover { text-decoration: underline; text-underline-offset: 3px; }
  .vp-path { display: grid; grid-template-columns: repeat(4, 1fr); list-style: none; margin: 0; padding: 0; }
  .vp-path li { position: relative; padding: 20px 8px 0 0; font-size: 13.5px; color: var(--vp-muted); }
  .vp-path li::before { content: ''; position: absolute; top: 6px; left: 0; right: 0; height: 2px; background: var(--vp-line); }
  .vp-path li:last-child::before { display: none; }
  .vp-path li::after { content: ''; position: absolute; top: 0; left: 0; width: 14px; height: 14px; border-radius: 50%; background: var(--vp-night); border: 2px solid var(--vp-edge); }
  .vp-path .vp-done { color: var(--vp-moon); }
  .vp-path .vp-done::after { background: var(--vp-moon); border-color: var(--vp-moon); }
  .vp-path .vp-done:has(+ .vp-done)::before { background: var(--vp-moon); }
  .vp-path .vp-now { color: var(--vp-gold); } .vp-path .vp-now::after { border-color: var(--vp-gold); }
  .vp-code { font-weight: 600; letter-spacing: .04em; }
  .vp-bigcode { background: var(--vp-night); border: 1px dashed var(--vp-gold); border-radius: 12px; padding: 20px; text-align: center; font-size: 25px; user-select: all; }
  .vp-set { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 30px; padding: 20px 0; border-top: 1px solid var(--vp-line); align-items: start; }
  .vp-opt { display: grid; grid-template-columns: 20px 1fr; gap: 12px; padding: 12px 14px; border: 1px solid var(--vp-line); border-radius: 12px; margin-bottom: 8px; cursor: pointer; }
  .vp-opt:hover { border-color: var(--vp-edge); }
  .vp-opt:has(input:checked) { border-color: var(--vp-gold); background: var(--vp-wine2); }
  .vp-opt input { accent-color: var(--vp-gold); width: 18px; height: 18px; margin: 2px 0 0; }
  .vp-opt b { display: block; font-weight: 600; }
  .vp-field { display: grid; gap: 7px; margin-bottom: 14px; }
  .vp-field select { background: var(--vp-night); color: var(--vp-moon); border: 1px solid var(--vp-edge); border-radius: 10px; padding: 9px 13px; min-height: 42px; max-width: 320px; width: 100%; }
  .vp-steps { margin: 0; padding-left: 1.3em; display: grid; gap: 12px; list-style: decimal; }

  /* серверы */
  .vp-now { background: var(--vp-wine); border-radius: 16px; padding: 22px 26px; display: flex; justify-content: space-between; align-items: center; gap: 20px; }
  .vp-now h2 { font: 600 28px/1.15 var(--vp-serif); margin-bottom: 4px; }
  .vp-trouble { background: #3a0d1a; }
  .vp-land { padding-bottom: 10px; } .vp-land span { font-weight: 400; margin-left: 8px; }
  .vp-srv { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1.4fr) minmax(0, .9fr) auto; gap: 18px; align-items: center; padding: 14px 10px; border-top: 1px solid var(--vp-line); }
  .vp-srv:hover { background: var(--vp-wine); }
  .vp-nm { font-weight: 600; font-size: 16.5px; text-align: left; cursor: pointer; overflow-wrap: anywhere; } .vp-nm:hover { text-decoration: underline; text-underline-offset: 3px; }
  .vp-st { display: flex; gap: 9px; align-items: baseline; }
  .vp-st::before { content: ''; flex: none; width: 9px; height: 9px; border-radius: 50%; background: var(--vp-muted); }
  .vp-st-ok::before { background: var(--vp-ok); } .vp-st-wait::before { background: var(--vp-gold); } .vp-st-bad::before { background: var(--vp-rose); }
  .vp-fold { border-top: 1px solid var(--vp-line); padding-top: 14px; }
  .vp-fold summary { cursor: pointer; color: var(--vp-muted); } .vp-fold summary:hover { color: var(--vp-moon); } .vp-fold[open] summary { margin-bottom: 8px; }
  .vp-act { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: center; padding: 11px 0; border-top: 1px solid var(--vp-line); }
  .vp-act b { font-weight: 600; display: block; }
  .vp-sheet { display: grid; gap: 26px; } .vp-sheet h3 { margin-bottom: 8px; }

  /* просьбы людей: шкала критической массы */
  .vp-grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr)); }
  .vp-card { border: 1px solid var(--vp-line); border-radius: 14px; padding: 1rem 1.1rem; }
  .vp-card.vp-hot { border-color: var(--vp-blood); }
  .vp-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; }
  .vp-right { text-align: right; }
  .vp-kicker { font-size: 13.5px; color: var(--vp-muted); }
  .vp-title { font-weight: 600; font-size: 18px; line-height: 1.3; }
  .vp-num { font: 600 34px/1 var(--vp-serif); font-variant-numeric: lining-nums; }
  .vp-meter { height: .5rem; border-radius: 999px; background: var(--vp-line); position: relative; margin: .9rem 0 .7rem; }
  .vp-meter > i { position: absolute; inset: 0 auto 0 0; border-radius: 999px; background: var(--vp-blood); }
  .vp-meter > b { position: absolute; top: -.3rem; bottom: -.3rem; width: 2px; background: var(--vp-gold); }
  .vp-facts { display: flex; flex-wrap: wrap; gap: .35rem 1.2rem; font-size: 14px; color: var(--vp-muted); }
  .vp-facts b { color: var(--vp-moon); font-weight: 600; }
  .vp-alarm { color: var(--vp-rose); font-weight: 600; }
  .vp-who { display: flex; flex-wrap: wrap; gap: .3rem; margin-top: .7rem; }
  .vp-who span { font-size: 13px; padding: .12rem .5rem; border-radius: 999px; border: 1px solid var(--vp-line); color: var(--vp-muted); }
  .vp-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin-top: 1rem; }
  .vp-empty { display: flex; align-items: center; gap: 1rem; color: var(--vp-muted); padding: .5rem 0; }
  .vp-empty img { opacity: .5; }
  .vp-pre { white-space: pre-wrap; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .82rem; line-height: 1.45;
    background: var(--vp-night); border: 1px solid var(--vp-line); border-radius: 10px; padding: .8rem 1rem; max-height: 32rem; overflow: auto; }

  /* окно ключа */
  .vp-key-grid { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: 1.4rem; align-items: start; }
  .vp-key-qr { background: #fff; border-radius: 12px; padding: .6rem; max-width: 15rem; }
  .vp-key-qr img { display: block; width: 100%; height: auto; image-rendering: pixelated; }
  .vp-key-link { width: 100%; resize: none; word-break: break-all; }
  .vp-key-note { margin-top: .5rem; font-size: 14px; color: var(--vp-rose); }
  .vp-key-conf { margin-top: 1rem; } .vp-key-conf summary { cursor: pointer; color: var(--vp-muted); margin-bottom: .5rem; }
  .vp-btn { padding: 8px 14px; min-height: 40px; border-radius: 10px; font-weight: 600; color: #fff; background: var(--vp-blood); cursor: pointer; }
  .vp-btn:hover { background: #e12c4e; }

  @media (max-width: 1080px) { .vp-cols { grid-template-columns: 1fr; } }
  @media (max-width: 860px) {
    .fi-main { padding: 14px 16px 70px !important; }
    .fi-header-heading { font-size: 32px !important; }
    .fi-header { align-items: flex-start !important; text-align: left; }
    .vp-hero { font-size: 26px; gap: 14px; }
    .vp-person { grid-template-columns: 34px minmax(0, 1fr); gap: 4px 12px; } .vp-person > :nth-child(n+3) { grid-column: 2; }
    .vp-keyrow { grid-template-columns: 1fr; gap: 6px; } .vp-keyrow .vp-acts { justify-content: flex-start; }
    .vp-todo li { grid-template-columns: 34px minmax(0, 1fr); } .vp-todo .vp-acts { grid-column: 2; justify-content: flex-start; }
    .vp-ways, .vp-set, .vp-flow > li, .vp-key-grid { grid-template-columns: 1fr; gap: 14px; }
    .vp-flow .vp-acts { justify-content: flex-start; }
    .vp-now { flex-direction: column; align-items: flex-start; padding: 18px; }
    .vp-srv { grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; padding: 14px 0; } .vp-srv > :nth-child(-n+3) { grid-column: 1; } .vp-srv > :last-child { grid-column: 2; grid-row: 1 / span 3; }
  }
@if ($vpLogin)
  /* ---------- вход: ночной город и заставка ---------- */
  html.dark .fi-simple-main { background: rgba(16,4,9,.8) !important; border: 1px solid rgba(212,175,55,.18); backdrop-filter: blur(10px); }
  .fi-simple-header-heading { font-family: var(--vp-serif) !important; font-size: 34px !important; color: var(--vp-moon) !important; }
  .fi-simple-main { position: relative; overflow: hidden; }
  .fi-simple-main::before {
    content: ''; position: absolute; inset: -30% -10% auto auto; width: 70%; height: 70%;
    background: url('{{ asset('vampn/mark.svg') }}') no-repeat center / contain; opacity: .07; pointer-events: none; transform: rotate(-8deg);
  }
  {!! file_get_contents(resource_path('night/intro.css')) !!}
  html.vp-night-on, html.vp-night-on .fi-simple-layout { background: #040205 !important; }
  html.vp-night-on body.fi-body, html.vp-night-on .fi-simple-layout { background: transparent !important; }
  .fi-simple-layout { position: relative; z-index: 1; }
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
  html.vp-intro .fi-simple-main, html.vp-intro .fi-simple-layout header { opacity: 0; transform: translateY(30px) scale(.985); filter: blur(14px); }
  .fi-simple-main { transition: opacity 1.4s ease, transform 1.6s cubic-bezier(.2,.8,.2,1), filter 1.6s ease; }
@endif
</style>
