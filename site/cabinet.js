/* Вход и личный кабинет. Аккаунт тот же, что в приложениях: почта и пароль, всё через их API (/v1).
   На сайте этот адрес отдаёт nginx (server/site/nginx.conf), поэтому запросы идут на свой же домен. */
(function () {
  const TOKEN = 'vampn.site.token';
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
  const rub = v => `${String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0₽`;
  const word = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
  const months = n => `${n} ${word(n, 'месяц', 'месяца', 'месяцев')}`;
  const day = iso => {
    const d = new Date(iso);
    return iso && !isNaN(d) ? d.toLocaleDateString('ru-RU', {day: 'numeric', month: 'long', year: 'numeric'}).replace(/\s*г\.$/, '') : '';
  };
  const store = {
    get() {
      try {
        return localStorage.getItem(TOKEN) || '';
      } catch {
        return '';
      }
    },
    set(v) {
      try {
        v ? localStorage.setItem(TOKEN, v) : localStorage.removeItem(TOKEN);
      } catch {
        // приватный режим: вход до закрытия вкладки
      }
    },
  };

  const st = {
    token: store.get(), user: null, mine: null, plans: [], payable: false, orders: [], busy: false, tab: 'sub', more: '', months: 12, bill: null, failed: '',
    gate: {step: 'enter', email: '', password: '', reset: false, wait: 0, error: ''},
  };

  /* ---------- API ---------- */
  class Fail extends Error {
    constructor(status, body) {
      super((body && body.message) || 'Сервер не ответил. Повторите через минуту.');
      this.status = status;
      this.body = body || {};
      this.code = this.body.error || '';
    }
  }
  async function api(method, path, body) {
    const token = st.token;
    const headers = {Accept: 'application/json'};
    if (body) {
      headers['Content-Type'] = 'application/json';
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    let res;
    try {
      res = await fetch(path, {method, headers, body: body && JSON.stringify(body), cache: 'no-store'});
    } catch {
      throw new Fail(0, {message: 'Нет связи. Проверьте интернет и повторите.'});
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      if (res.status === 401 && token && !path.startsWith('/v1/auth/')) {
        if (st.token === token) {
          leave('Вход устарел. Войдите ещё раз.');
        }
      }
      throw new Fail(res.status, data);
    }
    return data;
  }
  function tell(e) {
    if (!(e instanceof Fail)) {
      return 'Что-то пошло не так. Обновите страницу и повторите.';
    }
    const b = e.body;
    if (e.code === 'locked') {
      const min = Math.ceil((b.retry_after || 0) / 60);
      return min ? `Слишком много попыток. Повторите ${min >= 60 ? 'через час' : `через ${min} мин.`}` : 'Слишком много попыток. Повторите позже.';
    }
    if (e.code === 'invalid_code') {
      return b.attempts_left > 0 ? `Код не подошёл. Осталось попыток: ${b.attempts_left}.` : 'Код не подошёл или устарел. Запросите новый.';
    }
    if (e.code === 'invalid_password') {
      return 'Почта или пароль не подошли. Если раньше вы входили по коду из письма, пароля у вас ещё нет: задайте его сейчас.';
    }
    if (e.code === 'subscription_required') {
      return 'Для этого нужна подписка.';
    }
    const m = e.message;
    return m.charAt(0).toUpperCase() + m.slice(1);
  }

  /* ---------- экраны ---------- */
  const views = {'#login': 'login', '#cabinet': 'cabinet'};
  let now = '';
  function route() {
    let next = views[location.hash] || 'home';
    if (next === 'cabinet' && !st.token) {
      return void location.replace('#login');
    }
    if (next === 'login' && st.token) {
      return void location.replace('#cabinet');
    }
    document.querySelector('.enter').textContent = st.token ? 'Кабинет' : 'Войти';
    document.querySelector('.enter').href = st.token ? '#cabinet' : '#login';
    if (next === now) {
      return;
    }
    const first = !now;
    now = next;
    document.body.dataset.view = next;
    document.querySelector('meta[name="theme-color"]').content = next === 'cabinet' ? '#7cc6ff' : '#0b0e16';
    for (const el of document.querySelectorAll('[data-screen]')) {
      el.inert = el.dataset.screen !== next;
    }
    if (next === 'login') {
      st.gate = {...st.gate, step: 'enter', reset: false, denied: false, password: ''};
      gate();
      st.gate.error = '';
    }
    if (next === 'cabinet') {
      room();
      refresh();
    }
    scene.show(next);
    if (!first) {
      const at = document.querySelector(`[data-screen="${next}"] :is([data-first], h1)`);
      at && at.focus({preventScroll: true});
    }
  }
  function enter(r) {
    st.token = r.token;
    store.set(r.token);
    st.user = r.user;
    st.gate = {step: 'enter', email: '', password: '', reset: false, wait: 0, error: ''};
    location.hash = '#cabinet';
  }
  function leave(text) {
    st.token = '';
    store.set('');
    Object.assign(st, {user: null, mine: null, orders: [], bill: null, failed: ''});
    $('ask').close();
    $('room').replaceChildren();
    st.gate.error = text || '';
    if (location.hash === '#cabinet') {
      location.hash = text ? '#login' : '';
    }
    route();
  }
  let toastTimer;
  function toast(text) {
    $('toast').textContent = text;
    $('toast').classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('on'), 5000);
  }

  /* ---------- вход ---------- */
  function gate() {
    const g = st.gate;
    const off = st.busy ? ' disabled' : '';
    const oops = g.error ? `<p class="oops" role="alert">${esc(g.error)}</p>` : '';
    $('gate').innerHTML = g.step === 'code'
      ? `<h2>Введите код</h2><p>Отправили 4 цифры на ${esc(g.email)}. Если письма нет, проверьте «Спам».</p>
        <form data-form="code"><label class="field">Код из письма<span class="box"><input class="code" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="4" required data-first></span></label>
        ${oops}<button class="btn"${off}>Войти</button></form>
        <div class="more"><button type="button" class="plain" data-do="back">Назад</button><button type="button" class="plain" data-do="again"${g.wait > 0 || st.busy ? ' disabled' : ''}>${g.wait > 0 ? `Новый код через ${g.wait} с` : 'Прислать новый код'}</button></div>`
      : `<h2>${g.reset ? 'Новый пароль' : 'Личный кабинет'}</h2>
        <p>${g.reset ? 'Придумайте пароль, а почту подтвердим кодом. Он подойдёт и в приложении.' : 'Почта и пароль те же, что в приложении vampn.'}</p>
        <form data-form="${g.reset ? 'reset' : 'enter'}">
          <label class="field">Почта<span class="box"><input type="email" name="email" autocomplete="username" required value="${esc(g.email)}" data-first></span></label>
          <label class="field">${g.reset ? 'Новый пароль: от 5 знаков: латинские буквы, цифры и знаки вроде ! и @' : 'Пароль'}<span class="box"><input type="password" name="password" autocomplete="${g.reset ? 'new-password' : 'current-password'}" required maxlength="128"${g.reset ? ' minlength="5"' : ''} value="${esc(g.password)}"><button type="button" class="peek" data-do="peek">Показать</button></span></label>
          ${oops}<button class="btn"${off}>${g.reset ? 'Получить код' : 'Войти'}</button></form>
        <div class="more"><button type="button" class="${g.denied ? 'btn ghost' : 'plain'}" data-do="${g.reset ? 'back' : 'reset'}">${g.reset ? 'Назад ко входу' : g.denied ? 'Задать пароль' : 'Забыли пароль или ещё не задали?'}</button></div>
        ${g.reset || g.denied ? '' : '<p style="font-size:15px">Нет аккаунта? <a href="#">Скачайте vampn</a> и зарегистрируйтесь в приложении.</p>'}`;
    scene.measure();
  }
  let ticking;
  function countdown(seconds) {
    clearInterval(ticking);
    st.gate.wait = seconds || 0;
    ticking = setInterval(() => {
      st.gate.wait -= 1;
      const b = $('gate').querySelector('[data-do="again"]');
      if (b) {
        b.disabled = st.gate.wait > 0;
        b.textContent = st.gate.wait > 0 ? `Новый код через ${st.gate.wait} с` : 'Прислать новый код';
      }
      if (st.gate.wait <= 0) {
        clearInterval(ticking);
      }
    }, 1000);
  }
  async function pass(work) {
    if (st.busy) {
      return;
    }
    const g = st.gate;
    st.busy = true;
    g.error = '';
    g.denied = false;
    $('gate').querySelector('.btn').disabled = true;
    try {
      await work(g);
    } catch (e) {
      g.error = tell(e);
      g.denied = e.code === 'invalid_password' && !g.reset;   // у прежних людей пароля нет: предлагаем задать его сразу
      if (g.step === 'code' && (e.code === 'weak_password' || e.code === 'invalid_password')) {
        g.step = 'enter';
      }
      scene.act('sad', 1.8);
    }
    st.busy = false;
    if (now === 'login' && !st.token) {
      gate();
      const first = $('gate').querySelector(g.error && g.step === 'enter' ? '[name="password"]' : '[data-first]');
      first && first.focus();
    }
  }
  /** Вход паролем; суперадмину сервер вместо входа отвечает «нужен код». */
  const login = code => pass(async g => {
    const r = await api('POST', '/v1/auth/login', {email: g.email, password: g.password, trial: 'ask', ...(code && {code})});
    if (r.code_required) {
      g.step = 'code';
      countdown(r.resend_in);
    } else {
      enter(r);
    }
  });
  const askCode = () => pass(async g => {
    const r = await api('POST', '/v1/auth/request', {email: g.email});
    g.step = 'code';
    countdown(r.resend_in);
  });
  const verify = code => pass(async g => enter(await api('POST', '/v1/auth/verify', {email: g.email, code, password: g.password, trial: 'ask'})));

  const RU_KEYS = 'йцукенгшщзхъфывапролджэячсмитьбюёіїєЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮЁІЇЄ';
  const EN_KEYS = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`s]'QWERTYUIOP{}ASDFGHJKL:\"ZXCVBNM<>~S}\"";
  $('gate').addEventListener('submit', e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    const kind = e.target.dataset.form;
    if (kind === 'code') {
      return void (st.gate.reset ? verify : login)(v.code.trim());
    }
    st.gate.email = v.email.trim();
    st.gate.password = v.password;
    kind === 'reset' ? askCode() : login();
  });
  $('gate').addEventListener('input', e => {
    if (e.target.name === 'code') {
      e.target.value = e.target.value.replace(/\D/g, '');
      if (e.target.value.length === 4) {
        e.target.form.requestSubmit();
      }
    } else if (e.target.name === 'password' && st.gate.reset) {   // русская раскладка: ставим латинские буквы с тех же клавиш
      e.target.value = [...e.target.value].map(c => EN_KEYS[RU_KEYS.indexOf(c)] ?? c).join('');
    }
  });
  $('gate').addEventListener('click', e => {
    const act = e.target.closest('[data-do]')?.dataset.do;
    const g = st.gate;
    if (act === 'peek') {
      const input = $('gate').querySelector('[name="password"]');
      const open = input.type === 'password';
      input.type = open ? 'text' : 'password';
      e.target.textContent = open ? 'Скрыть' : 'Показать';
      scene.mood(open ? '' : 'shy');
      return;
    }
    if (act === 'again') {
      return void (g.reset ? askCode() : login());
    }
    if (act === 'reset' || act === 'back') {
      const typed = $('gate').querySelector('[name="email"]');
      Object.assign(g, {email: typed ? typed.value.trim() : g.email, reset: act === 'reset' || (g.step === 'code' && g.reset), step: 'enter', password: '', error: '', denied: false});
      gate();
      $('gate').querySelector('[data-first]').focus();
    }
  });
  /* пока набирают пароль, крылан закрывается крыльями и не подглядывает */
  $('gate').addEventListener('focusin', e => scene.mood(e.target.name === 'password' && e.target.type === 'password' ? 'shy' : ''));
  $('gate').addEventListener('focusout', () => scene.mood(''));

  /* ---------- кабинет ---------- */
  async function refresh() {
    const token = st.token;
    try {
      const [user, mine, plans, orders] = await Promise.all([api('GET', '/v1/me?trial=ask'), api('GET', '/v1/keys/mine'), api('GET', '/v1/plans'), api('GET', '/v1/orders')]);
      if (st.token !== token) {
        return;
      }
      Object.assign(st, {user, mine, plans: plans.plans, payable: plans.methods.includes('tbank'), orders: orders.orders, failed: ''});
    } catch (e) {
      if (st.token !== token) {
        return;
      }
      if (st.mine) {
        toast(tell(e));
      } else {
        st.failed = tell(e);
      }
    }
    room();
  }

  /** Подписка одна на человека; сначала то, что требует внимания (как в приложении: mobile/src/purchase.ts). */
  function subscription() {
    const order = ['suspended', 'unpaid', 'pending', 'active', 'free', 'exempt', 'admin'];
    const acc = st.user.accounts.filter(a => a.subscription).sort((a, b) => order.indexOf(a.subscription.state) - order.indexOf(b.subscription.state))[0];
    if (!acc) {
      return {title: 'Подписки нет', note: '', state: ''};
    }
    const {state, paid_until: until} = acc.subscription;
    const left = until ? Math.max(0, Math.ceil((new Date(until) - Date.now()) / 864e5)) : 0;
    const pay = acc.name;
    switch (state) {
      case 'admin':
        return {state, title: 'Доступ без оплаты', note: 'Вы суперадмин, подписка не нужна.'};
      case 'exempt':
        return {state, title: 'Бесплатный доступ', note: 'Без срока, платить ничего не нужно.'};
      case 'free':
        return {state, pay, title: 'Бесплатный доступ', note: `${acc.subscription.trial_until ? `До ${day(acc.subscription.trial_until)}. ` : ''}Один ключ для одного устройства. С подпиской ключей будет три.`};
      case 'active':
        return {state, pay, title: until ? `Подписка до ${day(until)}` : 'Подписка оплачена', note: left > 1 ? `Осталось ${left} ${word(left, 'день', 'дня', 'дней')}. Новый срок прибавится к этому.` : until ? 'Заканчивается сегодня.' : ''};
      case 'pending':
        return st.user.trial_days
          ? {state, pay, title: `${st.user.trial_days} ${word(st.user.trial_days, 'день', 'дня', 'дней')} бесплатно`, note: 'Войдите в приложение с этой же почтой: дни начнутся сами.'}
          : {state, pay, title: 'Осталось оплатить', note: 'Ключ появится сразу после оплаты.'};
      case 'suspended':
        return {state, pay, title: 'Ключи отключены', note: 'Оплатите подписку, и они снова заработают.'};
      default:
        return {state, pay, title: until ? 'Срок закончился' : 'Подписка не оплачена', note: until ? `Была оплачена до ${day(until)}.` : 'Ключи пока работают.'};
    }
  }
  const ORDER = {created: 'не оплачен', receipt_uploaded: 'проверяем', verified: 'оплачен', rejected: 'возвращён', cancelled: 'отменён'};
  function subPanel() {
    const s = subscription();
    const off = st.busy ? ' disabled' : '';
    const single = st.plans.find(p => p.months === 1);
    const pick = st.plans.find(p => p.months === st.months) || st.plans[0];
    let pay = '';
    if (s.pay && st.bill) {
      pay = `<div class="bill"><b>Ждём оплату ${rub(st.bill.amount)}</b><p>Как только банк её подтвердит, срок обновится здесь сам.</p>
        <div class="acts"><a class="plain" href="${esc(st.bill.url)}" target="_blank" rel="noopener">Открыть страницу банка</a><button type="button" class="plain" data-do="check"${off}>Я оплатил</button><button type="button" class="plain" data-do="unbill">Выбрать другой срок</button></div></div>`;
    } else if (s.pay && st.payable && pick) {
      pay = `<fieldset class="plans"><legend>${s.state === 'active' ? 'Продлить на' : 'Оплатить'}</legend>${st.plans.map(p => {
        const save = single ? single.total * p.months - p.total : 0;
        return `<label><input type="radio" name="months" value="${p.months}"${p === pick ? ' checked' : ''}><span>${months(p.months)}<small>${rub(p.per_month)} в месяц${save > 0 ? `, выгода ${rub(save)}` : ''}</small></span><b>${rub(p.total)}</b></label>`;
      }).join('')}</fieldset><button type="button" class="btn" data-do="pay"${off}>Оплатить ${rub(pick.total)}</button>
      <p class="fine">Картой или через СБП на странице Т-Банка. Сама подписка не продлевается. <a href="oferta.html" target="_blank">Условия</a> и <a href="vozvrat.html" target="_blank">возврат</a>.</p>`;
    } else if (s.pay) {
      pay = '<p class="empty">Оплата на сайте скоро откроется.</p>';
    }
    const past = st.orders.filter(o => o.status !== 'cancelled' && o.status !== 'created');
    return `<section class="panel p-sub"><h2 tabindex="-1">${esc(s.title)}</h2>${s.note ? `<p class="sub">${esc(s.note)}</p>` : ''}${pay}
      ${past.length ? `<details class="past"><summary>Платежи</summary><ul>${past.map(o => `<li><span>${day(o.created_at)}, ${months(o.months)}</span><span>${rub(o.amount)}, ${ORDER[o.status] || ''}</span></li>`).join('')}</ul></details>` : ''}</section>`;
  }

  const title = k => k.label || k.profile || k.name || 'Ключ';
  function badge(k) {
    if (k.share) {
      return ['', k.share.status === 'accepted' ? 'передан' : k.share.expires_at && new Date(k.share.expires_at) < Date.now() ? 'не вставили вовремя' : 'ждёт получателя'];
    }
    if (!k.active && k.revoked_reason === 'revoked_by_owner') {
      return ['', 'остановлен вами'];
    }
    return {pending: ['bad', 'ждёт оплаты'], suspended: ['bad', 'отключён'], unpaid: ['bad', 'не оплачен']}[k.state] || (k.active ? ['ok', 'работает'] : ['bad', 'отключён']);
  }
  function keyRow(k) {
    const [tone, text] = badge(k);
    const b = (act, label, kind = '') => `<button type="button" class="plain ${kind}" data-do="${act}" data-name="${esc(k.name)}">${label}</button>`;
    const paused = !k.active && k.revoked_reason === 'revoked_by_owner';
    let line = k.label ? k.profile || k.name : k.created_at ? `Выпущен ${day(k.created_at)}` : '';
    let acts;
    if (k.share) {
      line = k.share.to_email ? `Получатель: ${k.share.to_email}` : 'Скопирован. Заработает у того, кто вставит его в vampn.';
      acts = b('recall', k.share.status === 'accepted' ? 'Забрать' : 'Отменить передачу') + b('delete', 'Удалить', 'danger');
    } else if (paused) {
      acts = b('restore', 'Включить снова') + b('label', 'Подписать') + b('delete', 'Удалить', 'danger');
    } else {
      acts = (k.active && k.state !== 'free' ? b('share', 'Передать') : '') + b('label', 'Подписать')
        + `<button type="button" class="plain" data-do="more" data-name="${esc(k.name)}" aria-expanded="${st.more === k.name}">${st.more === k.name ? 'Скрыть' : 'Ещё'}</button>`
        + (st.more === k.name ? `<span class="extra">${k.active ? b('reissue', 'Обновить') + b('revoke', 'Остановить') : ''}${b('delete', 'Удалить', 'danger')}</span>` : '');
    }
    return `<li><div class="key-top"><b>${esc(title(k))}</b><span class="state ${tone}">${text}</span></div>${line ? `<p>${esc(line)}</p>` : ''}<div class="acts">${acts}</div></li>`;
  }
  function guestRow(s) {
    const b = (act, label) => `<button type="button" class="plain" data-do="${act}" data-id="${esc(s.id)}">${label}</button>`;
    return `<li><div class="key-top"><b>${esc(title(s))}</b><span class="state ${s.status === 'accepted' && s.active ? 'ok' : ''}">${s.status !== 'accepted' ? 'предлагают вам' : s.active ? 'работает' : 'отключён владельцем'}</span></div>
      <p>От ${esc(s.owner_email)}</p><div class="acts">${s.status === 'accepted' ? b('giveback', 'Вернуть владельцу') : b('accept', 'Принять') + b('decline', 'Отказаться')}</div></li>`;
  }
  function keysPanel() {
    const m = st.mine;
    const keys = m.keys.filter(k => k.in_pool);
    const room_ = m.limit === null || m.count < m.limit;
    const paid = keys.some(k => ['active', 'exempt', 'admin'].includes(k.state));
    const off = st.busy ? ' disabled' : '';
    return `<section class="panel p-keys"><h2>Ключи${m.limit ? ` ${m.count} из ${m.limit}` : ''}</h2>
      <p class="sub">Один ключ на одно устройство. Войдите в приложение, и ключ подключится сам.</p>
      ${keys.length || m.incoming.length ? `<ul class="keys">${keys.map(keyRow).join('')}${m.incoming.map(guestRow).join('')}</ul>` : '<p class="empty">Здесь появится первый ключ, когда подписка будет оплачена.</p>'}
      ${paid && room_ ? `<button type="button" class="btn" data-do="new"${off}>Выпустить ключ</button>` : ''}
      <div class="acts" style="margin-top:8px"><button type="button" class="plain" data-do="paste">Вставить ключ, который вам прислали</button></div></section>`;
  }
  function room() {
    const el = $('room');
    if (!st.token) {
      return;
    }
    const scrolled = [...el.querySelectorAll('.panel')].map(p => p.scrollTop);
    const focus = el.contains(document.activeElement) ? document.activeElement : null;
    const back = focus && (focus.dataset.do ? `[data-do="${focus.dataset.do}"]${focus.dataset.name ? `[data-name="${CSS.escape(focus.dataset.name)}"]` : ''}` : focus.name ? `[name="${focus.name}"]:checked` : '');
    const open = !!el.querySelector('details[open]');
    el.dataset.tab = st.tab;
    $('who').textContent = st.user?.email || '';
    if (!st.mine) {
      el.innerHTML = st.failed ? `<div class="panel wait"><p>${esc(st.failed)}</p><button type="button" class="btn" data-do="retry">Повторить</button></div>` : '<p class="wait" role="status">Открываем кабинет…</p>';
      return;
    }
    const tab = (id, label) => `<button type="button" data-do="tab" data-name="${id}" aria-pressed="${st.tab === id}">${label}</button>`;
    el.innerHTML = `<div class="tabs">${tab('sub', 'Подписка')}${tab('keys', 'Ключи')}</div>${subPanel()}${keysPanel()}`;
    el.querySelectorAll('.panel').forEach((p, i) => {
      p.scrollTop = scrolled[i] || 0;
    });
    if (open && el.querySelector('details')) {
      el.querySelector('details').open = true;
    }
    back && el.querySelector(back)?.focus({preventScroll: true});
  }
  /** Одно действие за раз; ошибка - в окне, если оно открыто, иначе сообщением. */
  async function run(work, done) {
    if (st.busy) {
      return;
    }
    st.busy = true;
    room();
    const dialog = $('ask');
    dialog.querySelectorAll('.btn').forEach(b => (b.disabled = true));
    try {
      await work();
      st.busy = false;
      if (done) {
        dialog.close();
        toast(done);
      }
      await refresh();
    } catch (e) {
      st.busy = false;
      if (st.token) {
        const slot = dialog.open && dialog.querySelector('.oops');
        slot ? (slot.textContent = tell(e)) : toast(tell(e));
        dialog.querySelectorAll('.btn').forEach(b => (b.disabled = false));
        room();
      }
    }
  }

  /* ---------- оплата ---------- */
  const bankUrl = v => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' || u.hostname === 'localhost' ? u.href : '';
    } catch {
      return '';
    }
  };
  function pay() {
    const account = subscription().pay;
    const tab = window.open('', '_blank'); // сразу по нажатию, иначе браузер сочтёт окно рекламой
    run(async () => {
      try {
        const o = await api('POST', '/v1/orders', {months: st.months, account, kind: 'tbank'});
        const url = bankUrl(o.pay_url);
        if (!url) {
          throw new Fail(0, {message: 'Банк не открыл оплату. Повторите через минуту.'});
        }
        st.bill = {id: o.id, amount: o.amount, url, until: Date.now() + 20 * 60e3};
        if (tab) {
          tab.opener = null;
          tab.location.replace(url);
        }
        watch();
      } catch (e) {
        tab?.close();
        throw e;
      }
    });
  }
  let watching;
  function watch() {
    clearTimeout(watching);
    if (st.bill && Date.now() < st.bill.until) {
      watching = setTimeout(async () => {
        if (!document.hidden) {
          await check().catch(() => {});
        }
        watch();
      }, 5000);
    }
  }
  async function check(asked) {
    const bill = st.bill;
    if (!bill) {
      return;
    }
    const r = await api('GET', `/v1/orders/${bill.id}`);
    if (st.bill !== bill) {
      return;
    }
    if (r.order.status === 'verified') {
      st.bill = null;
      scene.act('cheer', 3);
      scene.boost(2);
      toast(r.note || 'Оплата прошла, подписка продлена.');
      await refresh();
    } else if (r.order.status === 'rejected' || r.order.status === 'cancelled') {
      st.bill = null;
      toast('Платёж не прошёл. Попробуйте ещё раз.');
      room();
    } else if (asked) {
      toast('Банк пока не подтвердил оплату. Обычно это занимает до минуты.');
    }
  }

  /* ---------- окна ---------- */
  let onYes = null;
  function ask(html, yes) {
    onYes = yes;
    $('ask').innerHTML = `<form>${html}<p class="oops" role="alert"></p></form>`;
    $('ask').showModal();
  }
  const row = (yes, no = 'Отмена') => `<div class="row"><button class="btn">${yes}</button><button type="button" class="plain" data-do="close">${no}</button></div>`;
  const confirm = (head, text, yes, work, done) => ask(`<h2>${head}</h2><p>${esc(text)}</p>${row(yes)}`, () => run(work, done));
  $('ask').addEventListener('submit', e => {
    e.preventDefault();
    onYes && onYes(Object.fromEntries(new FormData(e.target)));
  });
  $('ask').addEventListener('click', e => {
    const act = e.target.closest('[data-do]')?.dataset.do;
    if (act === 'close' || e.target === $('ask')) {
      $('ask').close();
    }
  });
  const enc = encodeURIComponent;
  function share(k) {
    ask(`<h2>Передать ключ</h2><p>«${esc(title(k))}» заработает у того, кто вставит его в vampn, а у вас отключится. Скопированный ключ подойдёт один раз в течение 7 дней.</p>${row('Скопировать ключ')}`, () => run(async () => {
      const r = await api('POST', `/v1/keys/${enc(k.name)}/share`, {file: true});
      const copied = await navigator.clipboard.writeText(r.qr).then(() => true, () => false);
      // Safari не даёт копировать после ожидания ответа: тогда копируем по второму нажатию
      onYes = () => (copied ? Promise.resolve() : navigator.clipboard.writeText(r.qr).then(() => toast('Ключ скопирован.'))).then(() => $('ask').close(), () => toast('Выделите ключ и скопируйте его сами.'));
      $('ask').innerHTML = `<form><h2>${copied ? 'Ключ скопирован' : 'Скопируйте ключ'}</h2><p class="secret">${esc(r.qr)}</p><p>На другом устройстве откройте в vampn «Ключи» и нажмите «Мне прислали».</p><div class="row"><button class="btn">${copied ? 'Готово' : 'Скопировать'}</button><button type="button" class="plain" data-do="close">Закрыть</button></div></form>`;
    }));
  }

  $('out').addEventListener('click', () => {
    api('POST', '/v1/auth/logout').catch(() => {});
    leave();
  });
  $('room').addEventListener('change', e => {
    if (e.target.name === 'months') {
      st.months = Number(e.target.value);
      room();
    }
  });
  $('room').addEventListener('click', e => {
    const el = e.target.closest('[data-do]');
    if (!el) {
      return;
    }
    const {do: act, name, id} = el.dataset;
    const k = st.mine?.keys.find(x => x.name === name);
    const post = (path, body) => () => api('POST', path, body || {});
    const key = verb => post(`/v1/keys/${enc(name)}/${verb}`);
    switch (act) {
      case 'tab':
        st.tab = name;
        return room();
      case 'retry':
        st.failed = '';
        room();
        return refresh();
      case 'more':
        st.more = st.more === name ? '' : name;
        return room();
      case 'pay':
        return pay();
      case 'check':
        return run(() => check(true));
      case 'unbill':
        st.bill = null;
        return room();
      case 'new':
        return run(async () => {
          await api('POST', '/v1/keys/new', {});
          scene.act('cheer', 2);
          toast('Новый ключ выпущен.');
        });
      case 'paste':
        return ask(`<h2>Вставить ключ</h2><p>Скопируйте ключ из сообщения целиком.</p><label class="field">Ключ<span class="box"><input type="text" name="code" required autocomplete="off" placeholder="vampn://share/…"></span></label>${row('Добавить ключ')}`,
          v => run(post('/v1/shares/redeem', {code: v.code.trim()}), 'Ключ добавлен.'));
      case 'share':
        return share(k);
      case 'label':
        return ask(`<h2>Подписать ключ</h2><p>Например, «телефон» или «ноутбук мамы». Подпись видна только вам.</p><label class="field">Подпись<span class="box"><input type="text" name="label" maxlength="40" value="${esc(k.label)}"></span></label>${row('Сохранить')}`,
          v => run(post('/v1/keys/prefs', {name, label: v.label.trim()}), 'Подпись сохранена.'));
      case 'reissue':
        return confirm('Обновить ключ?', 'Ключ получит новое шифрование. Приложение подхватит его само.', 'Обновить', key('reissue'), 'Ключ обновлён.');
      case 'revoke':
        return confirm('Остановить ключ?', `«${title(k)}» перестанет работать, пока вы не включите его снова.`, 'Остановить', key('revoke'), 'Ключ остановлен.');
      case 'restore':
        return run(key('restore'));
      case 'recall':
        return k.share.status === 'accepted'
          ? confirm('Забрать ключ?', `У получателя «${title(k)}» перестанет работать, а у вас заработает снова.`, 'Забрать', key('recall'), 'Ключ снова у вас.')
          : confirm('Отменить передачу?', 'Отправленный ключ больше не подойдёт, а у вас останется рабочим.', 'Отменить передачу', key('recall'), 'Передача отменена.');
      case 'delete':
        return confirm('Удалить ключ?', `«${title(k)}» перестанет работать везде. Вернуть его нельзя.`, 'Удалить', key('delete'), 'Ключ удалён.');
      case 'accept':
        return run(post(`/v1/shares/${enc(id)}/accept`));
      case 'decline':
        return run(post(`/v1/shares/${enc(id)}/decline`));
      case 'giveback':
        return confirm('Вернуть ключ?', 'У вас он перестанет работать и снова заработает у владельца.', 'Вернуть', post(`/v1/shares/${enc(id)}/return`), 'Ключ возвращён.');
    }
  });

  /* ---------- загрузки ---------- */
  const ua = navigator.userAgent;
  const mine = /Android/i.test(ua) ? 'android' : /iPhone|iPad/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? '' : /Windows/i.test(ua) ? 'windows' : /Macintosh/i.test(ua) ? 'macos' : '';
  for (const a of document.querySelectorAll('[data-download]')) {
    a.classList.toggle('mine', a.dataset.download === mine);
    a.addEventListener('pointerenter', () => scene.boost(.8));
    a.addEventListener('click', () => {
      scene.act('cheer', 2.6);
      scene.boost(3);
    });
  }
  addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && now === 'cabinet' && st.bill) {
      check().catch(() => {});
    }
  });
  route();
})();
