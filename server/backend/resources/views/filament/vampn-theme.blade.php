{{-- Оформление веб-админки vampn: ночь, кровь и золото. Без сборки: обычный CSS поверх Filament. --}}
<link rel="preconnect" href="https://fonts.bunny.net">
<link href="https://fonts.bunny.net/css?family=cormorant-garamond:500,600,700&display=swap" rel="stylesheet" />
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
  /* летящая лисица над страницей (тихо, раз в минуту) */
  .vp-flight { position: fixed; top: 12%; left: -160px; width: 120px; opacity: .0; pointer-events: none; z-index: 1; animation: vp-fly 60s linear infinite; }
  @keyframes vp-fly { 0%, 82% { transform: translateX(0) translateY(0); opacity: 0; } 84% { opacity: .22; }
    92% { transform: translateX(70vw) translateY(-40px) scale(.8); opacity: .18; } 100% { transform: translateX(130vw) translateY(10px) scale(.6); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .vp-flight, .vp-card.vp-hot { animation: none; } }
</style>
