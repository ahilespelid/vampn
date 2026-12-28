{{-- Оформление веб-админки vampn. Графит, красный только акцентом. Значка и крыланов приложения здесь нет. Ночной город - только на входе.
     Без сборки: обычный CSS поверх Filament. Макет: mobile/design/mockups/04-admin.html --}}
@php($vpLogin = request()->routeIs('filament.admin.auth.login'))
<style>
  :root {
    --vp-night: #0b0b0e; --vp-rail: #101014; --vp-wine: #16161b; --vp-wine2: #24242c; --vp-line: #2a2a32; --vp-edge: #5c5b66;
    --vp-moon: #f3eee4; --vp-muted: #a5a3ab; --vp-blood: #d11f41; --vp-rose: #ff8f9f; --vp-gold: #e3bd66; --vp-ok: #58c896;
    --vp-head: 'IBM Plex Sans', system-ui, sans-serif;
  }
  [x-cloak] { display: none !important; }
  html.dark, html.dark body.fi-body { background: var(--vp-night); color: var(--vp-moon); }
  .fi-body { font-size: 15px; font-variant-numeric: tabular-nums; }
  :focus-visible { outline: 2px solid var(--vp-gold); outline-offset: 2px; }
  .fi-main:focus-visible { outline: none; }
  /* меню */
  html.dark .fi-sidebar { background: var(--vp-rail) !important; border-right: 1px solid var(--vp-line); }
  html.dark .fi-sidebar-header, html.dark .fi-sidebar-header-ctn { background: transparent !important; box-shadow: none !important; border: 0 !important; }
  .fi-sidebar-header { padding-inline: 6px !important; margin-top: 8px; }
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

  .vp-brand { display: grid; justify-items: start; text-align: left; gap: 1px; line-height: 1.2; }
  .vp-brand b { font-weight: 600; font-size: 21px; letter-spacing: -.01em; color: var(--vp-moon); }
  .vp-brand span { font-size: 13px; font-weight: 400; color: var(--vp-muted); }

  /* страница */
  .fi-main { padding: 34px 40px 80px !important; max-width: none !important; margin-inline: 0 !important; }
  .fi-page-header-main-ctn { padding-block: 0 !important; row-gap: 22px !important; }
  .fi-page-content { row-gap: 22px !important; }
  .fi-header { align-items: center !important; }
  .fi-header-heading { font-family: var(--vp-head) !important; font-weight: 600 !important; font-size: 28px !important; line-height: 1.2 !important; letter-spacing: -.01em !important; color: var(--vp-moon) !important; overflow-wrap: anywhere; }
  html.dark .fi-header-subheading { color: var(--vp-muted); font-size: 15px; max-width: 46rem; }
  .vp-back { display: inline-block; color: var(--vp-muted); margin-bottom: 14px; }
  .vp-back:hover { color: var(--vp-moon); }
  .vp-hero { display: flex; gap: 22px; align-items: center; font-size: 26px; }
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
  .fi-ta-header-cell, .fi-ta-cell .fi-ta-text { padding-inline: 7px !important; }
  .fi-ta-header-cell:first-child { padding-left: 20px !important; }
  .fi-ta-actions { gap: 10px !important; }
  html.dark .fi-ta-row:hover, html.dark .fi-ta-record:hover { background: var(--vp-wine2) !important; }
  @media (min-width: 861px) {
    html.dark .fi-ta-table td:has(.fi-ta-actions) { position: sticky; right: 0; z-index: 1; background: var(--vp-wine); }
    html.dark .fi-ta-row:hover td:has(.fi-ta-actions) { background: var(--vp-wine2); }
  }
  html.dark .fi-dropdown-panel { background: var(--vp-wine2) !important; border: 1px solid var(--vp-edge); border-radius: 12px; box-shadow: 0 14px 34px rgba(0,0,0,.45) !important; }
  html.dark .fi-dropdown-list-item:not(.fi-disabled):hover { background: #32323b; }
  html.dark .fi-modal-window { background: var(--vp-wine) !important; box-shadow: none !important; }
  html.dark .fi-modal-close-overlay { background: rgba(3,1,3,.72); }
  .fi-modal-heading { font-family: var(--vp-head) !important; font-weight: 600 !important; font-size: 21px !important; line-height: 1.25 !important; color: var(--vp-moon) !important; }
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
  .vp-sum { font: 600 36px/1.15 var(--vp-head); font-variant-numeric: lining-nums; margin: 4px 0 2px; }
  .vp-bars { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; align-items: end; height: 84px; margin-top: 18px; }
  .vp-bars div { display: grid; align-content: end; gap: 5px; height: 100%; text-align: center; font-size: 12.5px; color: var(--vp-muted); }
  .vp-bars i { display: block; background: #4a4a56; border-radius: 4px 4px 0 0; }
  .vp-bars div:last-child { color: var(--vp-moon); } .vp-bars div:last-child i { background: var(--vp-gold); }

  /* люди */
  .vp-people .fi-ta-ctn { background: transparent !important; }
  .vp-people .fi-ta-record { border-radius: 0 !important; }
  .vp-people .fi-ta-record { position: relative; }
  .vp-people .fi-ta-filter-indicators { display: none !important; }
  .vp-people .fi-ta-actions, .vp-keys a { position: relative; }
  .vp-people .fi-ta-actions { min-width: 40px; justify-content: flex-end; }
  .vp-people .fi-ta-actions .fi-icon-btn { width: 40px; height: 40px; margin: 0; border-radius: 10px; color: var(--vp-muted); } .vp-people .fi-ta-actions .fi-icon-btn:hover { background: #32323b; color: var(--vp-moon); }
  .vp-open { font-weight: 600; overflow-wrap: anywhere; }
  .vp-open::after { content: ''; position: absolute; inset: 0; }   /* вся строка открывает карточку, ключи и кнопки - поверх */
  .vp-open:focus-visible { outline: none; } .vp-open:focus-visible::after { outline: 2px solid var(--vp-gold); outline-offset: -2px; }
  .vp-keys { display: flex; flex-wrap: wrap; gap: 0 12px; margin-top: 2px; }
  .vp-keys a { color: var(--vp-muted); overflow-wrap: anywhere; } .vp-keys a:hover { color: var(--vp-moon); text-decoration: underline; text-underline-offset: 3px; }
  .vp-bar { display: flex; align-items: center; gap: 10px; }
  .vp-bar input, .vp-bar select { height: 42px; background-color: var(--vp-wine); color: var(--vp-moon); border: 1px solid var(--vp-line); border-radius: 10px; padding-block: 0; font-size: 15px; }
  .vp-bar input:hover, .vp-bar select:hover { border-color: var(--vp-edge); }
  .vp-bar input { flex: 1; min-width: 160px; padding-inline: 14px; } .vp-bar input::placeholder { color: var(--vp-muted); }
  .vp-bar select { max-width: 190px; padding: 0 34px 0 13px; }
  .vp-bar input:focus, .vp-bar select:focus { border-color: var(--vp-moon); outline: none; box-shadow: none; }
  .vp-reset { color: var(--vp-muted); padding: 8px 4px; cursor: pointer; } .vp-reset:hover { color: var(--vp-moon); }
  .vp-bar-acts { flex: none; flex-wrap: nowrap !important; gap: 10px !important; }
  .vp-about { display: flex; flex-wrap: wrap; gap: 14px 44px; margin: 0; } .vp-about dt { color: var(--vp-muted); font-size: 13.5px; } .vp-about dd { margin: 2px 0 0; }
  .vp-keyrow:target { background: var(--vp-wine2); box-shadow: 0 0 0 10px var(--vp-wine2); border-radius: 4px; border-top-color: transparent; }
  .vp-person { display: grid; grid-template-columns: 34px minmax(0, 1.5fr) minmax(0, 1.25fr) minmax(0, 1fr); gap: 16px; align-items: center; width: 100%; }
  .vp-unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }   /* только для чтения вслух */
  .vp-person-head { width: auto; padding: 0 112px 10px 24px; color: var(--vp-muted); }
  .vp-person-head button { display: inline-flex; align-items: center; gap: 6px; justify-self: start; padding: 6px 0; color: var(--vp-moon); text-align: left; cursor: pointer; } .vp-person-head button:hover { text-decoration: underline; text-underline-offset: 3px; } .vp-person-head svg { width: 16px; height: 16px; flex: none; }
  .vp-person b { font-weight: 600; overflow-wrap: anywhere; }
  .vp-keyrow { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, .8fr) 330px; gap: 16px; align-items: center; padding: 13px 0; border-top: 1px solid var(--vp-line); }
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
  section.vp-now { background: var(--vp-wine); border-radius: 16px; padding: 22px 26px; display: flex; justify-content: space-between; align-items: center; gap: 20px; }
  .vp-now h2 { font: 600 21px/1.25 var(--vp-head); margin-bottom: 4px; }
  .vp-trouble { background: #33161d; }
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
  .vp-num { font: 600 28px/1 var(--vp-head); font-variant-numeric: lining-nums; }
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
    .fi-header-heading { font-size: 25px !important; }
    .fi-header { align-items: flex-start !important; text-align: left; }
    .vp-hero { font-size: 23px; gap: 14px; }
    .vp-bar { flex-wrap: wrap; }
    .vp-bar-acts { order: 1; width: auto; } .vp-bar input { order: 2; flex: 1 0 100%; } .vp-bar select { order: 3; flex: 1 1 104px; min-width: 0; max-width: none; padding: 0 22px 0 10px; font-size: 14px; } .vp-reset { order: 4; }
    .vp-people .fi-ta-actions { min-width: 0; justify-content: flex-start; }
    .vp-person { grid-template-columns: 34px minmax(0, 1fr); gap: 4px 12px; } .vp-person > :nth-child(n+3) { grid-column: 2; }
    .vp-person-head { display: block; padding: 0 4px 8px; } .vp-person-head span { display: none; }
    .vp-keyrow { grid-template-columns: 1fr; gap: 6px; } .vp-keyrow .vp-acts { justify-content: flex-start; }
    .vp-todo li { grid-template-columns: 34px minmax(0, 1fr); } .vp-todo .vp-acts { grid-column: 2; justify-content: flex-start; }
    .vp-ways, .vp-set, .vp-flow > li, .vp-key-grid { grid-template-columns: 1fr; gap: 14px; }
    .vp-flow .vp-acts { justify-content: flex-start; }
    section.vp-now { flex-direction: column; align-items: flex-start; padding: 18px; }
    .vp-srv { grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; padding: 14px 0; } .vp-srv > :nth-child(-n+3) { grid-column: 1; } .vp-srv > :last-child { grid-column: 2; grid-row: 1 / span 3; }
  }
@if ($vpLogin)
  /* ---------- вход: панель во всю высоту, рядом ночной город ---------- */
  #vp-city { position: fixed; inset: 0 0 0 var(--vp-panel); overflow: hidden; background: linear-gradient(#0a0a0e 20%, #2a2b33 62%, #111116 63%); }
  #vp-city canvas { display: block; width: 100%; height: 100%; }
  :root { --vp-panel: clamp(400px, 36vw, 540px); }
  .fi-simple-layout { position: relative; z-index: 1; width: var(--vp-panel); min-height: 100dvh; align-items: stretch; background: #101014; }
  .fi-simple-main-ctn { flex: 1; align-items: stretch; justify-content: stretch; }
  html.dark .fi-simple-main { width: 100%; max-width: none; margin: 0; padding: 44px clamp(32px, 4.2vw, 68px); background: transparent; border-radius: 0; box-shadow: none; display: flex; }
  .fi-simple-page { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  .fi-simple-page-content { flex: 1; display: flex; flex-direction: column; row-gap: 32px; }
  .fi-simple-header { flex: none; display: flex; flex-direction: column; align-items: flex-start !important; text-align: left; }
  .fi-simple-header .fi-logo { margin: 0 0 clamp(64px, 23vh, 220px) !important; height: auto !important; }
  .fi-simple-header-heading { margin: 0 !important; font-size: 32px !important; line-height: 1.2 !important; font-weight: 600 !important; letter-spacing: -.015em !important; text-align: left !important; color: var(--vp-moon) !important; }
  html.dark .fi-simple-header-subheading { margin: 10px 0 0 !important; text-align: left !important; font-size: 16px; line-height: 1.5; color: var(--vp-muted); }
  .fi-simple-main .fi-input-wrp { min-height: 50px; align-items: center; }
  .fi-simple-main .fi-input { font-size: 17px !important; padding-inline: 16px !important; height: 48px; }
  .fi-simple-main input[autocomplete=one-time-code] { font-size: 26px !important; font-weight: 600; letter-spacing: .5em; }
  .fi-simple-main .fi-btn { min-height: 50px; font-size: 16px !important; font-weight: 600; }
  .fi-simple-main .fi-input-wrp:focus-within { box-shadow: inset 0 0 0 2px var(--vp-moon) !important; }
  .fi-simple-main:focus-visible, .fi-simple-main input:focus-visible { outline: none; }
  .fi-simple-main .fi-ac { display: grid !important; grid-template-columns: 1fr !important; gap: 16px; }
  .vp-again { justify-self: start; }
  @media (max-width: 860px) {
    :root { --vp-panel: 100%; }
    #vp-city { inset: 0 0 auto 0; height: 25dvh; }
    .fi-simple-layout { margin-top: 25dvh; min-height: 75dvh; }
    html.dark .fi-simple-main { padding: 26px 24px 32px; }
    .fi-simple-header .fi-logo { margin-bottom: 30px !important; }
    .fi-simple-header-heading { font-size: 27px !important; }
  }
@endif
</style>
