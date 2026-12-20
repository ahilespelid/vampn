// Кабинет vampn на сайте: вход по коду на почту, свои ключи (выпустить до трёх, удалить, закрепить, подписать, передать
// по почте, QR-кодом или файлом .vampn, выгрузить для AmneziaVPN) и принятые от других (сколько угодно).
// Всё через API приложений (/v1): то же самое, что в мобильном и десктопном vampn.
import qrcode from 'qrcode-generator';

const root = document.getElementById('cab');
const BASE = (root?.dataset.api || '').replace(/\/+$/, '');
const TOKEN_KEY = 'vampn.cabinet.token';
const SHARE_PREFIX = 'vampn://share/';

const st = {
  token: load(TOKEN_KEY),
  email: '',
  step: 'email',          // вход: email -> code
  user: null,
  mine: null,
  busy: '',
  msg: null,              // {kind: 'error' | 'ok', text}
  modal: null,
  pendingCode: shareFromHash(),
};

function load(k) {
  try {
    return localStorage.getItem(k) || '';
  } catch {
    return '';
  }
}
function save(k, v) {
  try {
    if (v) {
      localStorage.setItem(k, v);
    } else {
      localStorage.removeItem(k);
    }
  } catch {
    // приватный режим: вход до закрытия вкладки
  }
}
// код передачи из адреса: /share/КОД (ссылка из приложения) или /#share/КОД
function shareFromHash() {
  const m = location.hash.match(/^#share\/([A-Za-z0-9_-]{16,64})$/) || location.pathname.match(/\/share\/([A-Za-z0-9_-]{16,64})\/?$/);
  return m ? SHARE_PREFIX + m[1] : '';
}

// ---------- API ----------
class ApiErr extends Error {
  constructor(status, body) {
    super((body && body.message) || 'ошибка сервера');
    this.status = status;
    this.body = body || {};
  }
}
async function api(method, path, body) {
  const headers = {Accept: 'application/json'};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (st.token) {
    headers.Authorization = 'Bearer ' + st.token;
  }
  let res;
  try {
    res = await fetch(BASE + path, {method, headers, body: body !== undefined ? JSON.stringify(body) : undefined});
  } catch {
    throw new ApiErr(0, {message: 'нет связи с сервером'});
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    if (res.status === 401 && st.token && !path.startsWith('/v1/auth/')) {
      signedOut('Сессия закончилась: войдите снова.');
    }
    throw new ApiErr(res.status, data);
  }
  return data || {};
}

async function refresh() {
  const [me, mine] = await Promise.all([api('GET', '/v1/me'), api('GET', '/v1/keys/mine')]);
  st.user = me;
  st.mine = mine;
}

function signedOut(text) {
  st.token = '';
  save(TOKEN_KEY, '');
  st.user = null;
  st.mine = null;
  st.step = 'email';
  st.modal = null;
  st.msg = text ? {kind: 'error', text} : null;
  render();
}

// действие с кнопкой «занято» и сообщением об ошибке
async function run(key, fn, okText) {
  if (st.busy) {
    return;
  }
  st.busy = key;
  st.msg = null;
  render();
  try {
    await fn();
    if (okText) {
      st.msg = {kind: 'ok', text: okText};
    }
  } catch (e) {
    if (st.token || !(e instanceof ApiErr && e.status === 401)) {
      st.msg = {kind: 'error', text: errorText(e)};
    }
  } finally {
    st.busy = '';
    render();
  }
}
function errorText(e) {
  if (e instanceof ApiErr) {
    if (e.status === 402) {
      return 'Нужна подписка: оплатить её можно в приложении vampn.';
    }
    if (e.status === 429) {
      return e.message || 'Слишком много попыток, повторите позже.';
    }
    return capital(e.message);
  }
  return 'Что-то пошло не так: ' + (e && e.message ? e.message : e);
}
const capital = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// ---------- разметка ----------
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const attr = esc;
const fmtDate = iso => {
  if (!iso) {
    return '';
  }
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('ru-RU', {day: 'numeric', month: 'long', year: 'numeric'});
};
// дата внутри фразы: без точки после «г.», чтобы не было двух точек подряд
const inDate = iso => fmtDate(iso).replace(/\.$/, '');
const keyTitle = k => k.label || k.profile || k.name || '—';
const btn = (act, title, opts = {}) => `<button type="button" class="cab-btn ${opts.kind || ''}" data-act="${act}"`
  + `${opts.name !== undefined ? ` data-name="${attr(opts.name)}"` : ''}${opts.id !== undefined ? ` data-id="${attr(opts.id)}"` : ''}`
  + `${st.busy || opts.disabled ? ' disabled' : ''}>${st.busy && st.busy === opts.busyKey ? '…' : esc(title)}</button>`;

function badge(k) {
  if (!k.in_pool) {
    return ['muted', k.revoked_reason === 'replaced' ? 'заменён' : k.revoked_reason === 'deleted' ? 'удалён' : 'отозван'];
  }
  const sh = k.share;
  if (sh && sh.status === 'accepted') {
    return ['muted', 'у друга'];
  }
  if (sh && sh.status === 'offered') {
    const alive = sh.expires_at && new Date(sh.expires_at).getTime() > Date.now();
    if (sh.via === 'qr') {
      return ['muted', alive ? 'показан QR' : 'QR устарел'];
    }
    if (sh.via === 'file') {
      return ['muted', alive ? 'отправлен файлом' : 'файл устарел'];
    }
    return ['muted', 'предложен другу'];
  }
  if (!k.active && k.revoked_reason === 'revoked_by_owner') {
    return ['muted', 'отозван вами'];
  }
  return {pending: ['signal', 'ждёт оплаты'], suspended: ['signal', 'отключён'], unpaid: ['signal', 'не оплачен']}[k.state] || ['ok', 'работает'];
}
function shareLine(k) {
  const sh = k.share;
  if (!sh) {
    return '';
  }
  if (sh.status === 'accepted') {
    return `У друга: ${esc(sh.to_email || '—')}${sh.accepted_at ? ' с ' + esc(inDate(sh.accepted_at)) : ''}. Пока ключ у друга, вы им не пользуетесь.`;
  }
  if (sh.via === 'qr') {
    return 'Показан QR-код: ждём, пока друг его отсканирует.';
  }
  if (sh.via === 'file') {
    return `Отправлен файлом .vampn: ждём, пока друг его откроет${sh.expires_at ? ' (до ' + esc(inDate(sh.expires_at)) + ')' : ''}.`;
  }
  return `Предложен другу: ${esc(sh.to_email || '—')}, ждём ответа.`;
}
const byPin = (a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);

let shown = '';          // какой экран на виду: волна карточек - только когда он сменился
let shownModal = null;
function render() {
  if (!root) {
    return;
  }
  const screen = st.token && st.user ? 'cabinet' : st.token ? 'loading' : 'login';
  if (screen !== shown) {
    shown = screen;
    root.classList.add('cab-anim');
    clearTimeout(render.t);
    render.t = setTimeout(() => root.classList.remove('cab-anim'), 1400);
  }
  root.innerHTML = screen === 'cabinet' ? cabinetView() : screen === 'loading' ? loadingView() : loginView();
  root.insertAdjacentHTML('beforeend', st.modal ? modalView(st.modal !== shownModal) : '');
  shownModal = st.modal;
  const auto = root.querySelector('[data-autofocus]');
  if (auto && document.activeElement?.tagName !== 'INPUT') {
    auto.focus();
  }
  if (st.modal && st.modal.type === 'share' && st.modal.result && st.modal.result.expires_at) {
    tick();
  }
}

const topBar = right => `<header class="cab-top">
  <a class="cab-brand" href="${attr(BASE)}/"><img src="${attr(BASE)}/vampn/mark.svg" alt=""><b>vampn</b></a>
  <span class="cab-sp"></span>${right || ''}
  <button type="button" class="cab-replay" data-vp-replay title="Заставка ещё раз" aria-label="Заставка ещё раз">
    <svg viewBox="0 0 20 20"><path d="M5 3l12 7-12 7z" fill="#f3d98c"/></svg></button>
</header>`;
const message = () => (st.msg ? `<div class="cab-msg ${st.msg.kind}">${esc(st.msg.text)}</div>` : '');
const loadingView = () => topBar() + '<p class="cab-note">Загружаю кабинет…</p>' + message();

function loginView() {
  const code = st.step === 'code';
  return topBar() + `<section class="cab-login"><div class="cab-card">
    <h1 class="cab-h1">${code ? 'Код отправлен' : 'Вход в vampn'}</h1>
    <p class="cab-sub">${code ? `Введите 4 цифры из письма на ${esc(st.email)}. Код действует 10 минут.` : 'Пароля нет: код придёт на почту.'}</p>
    <form data-form="${code ? 'verify' : 'request'}">
      ${code ? `<label class="cab-field" for="cab-code">Код из письма</label>
        <input id="cab-code" class="cab-input code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="4" pattern="[0-9]{4}" required data-autofocus>`
    : `<label class="cab-field" for="cab-email">Почта</label>
        <input id="cab-email" class="cab-input" name="email" type="email" autocomplete="email" required value="${attr(st.email)}" data-autofocus>`}
      <div style="margin-top:16px">${`<button class="cab-btn main wide" type="submit"${st.busy ? ' disabled' : ''}>${st.busy ? '…' : code ? 'Войти' : 'Получить код'}</button>`}</div>
      ${code ? `<p class="cab-note" style="margin-top:12px"><button type="button" class="cab-link" data-act="back">другая почта</button></p>` : ''}
    </form>${message()}
    ${st.pendingCode ? '<p class="cab-note" style="margin-top:14px">Вам передали ключ vampn: войдите, и он сразу станет вашим.</p>' : ''}
  </div></section>`;
}

function keyCard(k) {
  const [tone, text] = badge(k);
  const usable = k.in_pool && k.active && !k.share;
  const paused = k.in_pool && !k.active && k.revoked_reason === 'revoked_by_owner';
  const payable = k.in_pool && !paused && (k.state === 'pending' || k.state === 'suspended' || k.state === 'unpaid');
  const n = k.name;
  let acts = '';
  if (k.in_pool && k.share) {
    // ключ отдан другу: отозвать у него (вернётся к вам перевыпущенным) или удалить совсем
    acts = `<p class="cab-line">${shareLine(k)}</p><div class="cab-acts">`
      + btn('recall', k.share.status === 'accepted' ? 'Отозвать у друга' : 'Отменить передачу', {name: n, busyKey: 'recall-' + n})
      + btn('delete', 'Удалить', {name: n, kind: 'danger'}) + '</div>';
  } else if (usable) {
    acts = '<div class="cab-acts">'
      + btn('share', 'Передать', {name: n, kind: 'main'})
      + btn('conf', 'Для AmneziaVPN', {name: n, busyKey: 'conf-' + n})
      + btn('resend', 'На почту', {name: n, busyKey: 'resend-' + n})
      + btn('label', 'Подпись', {name: n})
      + btn('reissue', 'Перевыпустить', {name: n})
      + btn('revoke', 'Отозвать', {name: n})
      + btn('delete', 'Удалить', {name: n, kind: 'danger'}) + '</div>';
  } else if (paused) {
    acts = '<p class="cab-line">Вы отозвали этот ключ: он не работает, пока вы его не вернёте.</p><div class="cab-acts">'
      + btn('restore', 'Вернуть', {name: n, kind: 'main', busyKey: 'restore-' + n})
      + btn('label', 'Подпись', {name: n})
      + btn('delete', 'Удалить', {name: n, kind: 'danger'}) + '</div>';
  } else if (k.in_pool) {
    acts = (payable ? '<p class="cab-line">Оплатить подписку можно в приложении vampn.</p>' : '')
      + '<div class="cab-acts">' + btn('label', 'Подпись', {name: n}) + btn('delete', 'Удалить', {name: n, kind: 'danger'}) + '</div>';
  } else {
    acts = `<p class="cab-line">${k.revoked_reason === 'replaced' ? 'Заменён новым' : k.revoked_reason === 'deleted' ? 'Удалён' : 'Отозван'}`
      + `${k.revoked_at ? ' · ' + esc(fmtDate(k.revoked_at)) : ''}</p>`;
  }
  const star = k.in_pool ? `<button type="button" class="cab-star${k.pinned ? ' on' : ''}" data-act="pin" data-name="${attr(n)}" title="${k.pinned ? 'Открепить' : 'Закрепить'}">${k.pinned ? '★' : '☆'}</button>` : '';
  return `<article class="cab-card${k.pinned ? ' cab-pin' : ''}${k.in_pool ? '' : ' cab-off'}">
    <div class="cab-row"><div><div class="cab-name">${esc(keyTitle(k))}</div>
      <div class="cab-mono">${esc(k.label ? (k.profile || k.name) : k.created_at ? fmtDate(k.created_at) : n)}</div></div>
      <div style="display:flex;align-items:center;gap:4px">${star}<span class="cab-pill ${tone}">${esc(text)}</span></div></div>${acts}</article>`;
}

function incomingCard(s) {
  const pinned = s.pinned;
  const head = `<div class="cab-row"><div><div class="cab-name">${esc(keyTitle(s))}</div>
    <div class="cab-mono">${esc(s.label ? (s.profile || s.name || '') : '')}</div></div>
    <div style="display:flex;align-items:center;gap:4px">${s.status === 'accepted' ? `<button type="button" class="cab-star${pinned ? ' on' : ''}" data-act="pin" data-name="${attr(s.name)}" title="${pinned ? 'Открепить' : 'Закрепить'}">${pinned ? '★' : '☆'}</button>` : ''}
    <span class="cab-pill ${s.status === 'accepted' && s.active ? 'ok' : ''}">${s.status === 'accepted' ? (s.active ? 'у вас' : 'отключён у владельца') : 'предложен вам'}</span></div></div>`;
  const from = `<p class="cab-line">От ${esc(s.owner_email)}${s.accepted_at ? ' · с ' + esc(fmtDate(s.accepted_at)) : s.created_at ? ' · ' + esc(fmtDate(s.created_at)) : ''}</p>`;
  const acts = s.status === 'offered'
    ? '<div class="cab-acts">' + btn('accept', 'Принять', {id: s.id, kind: 'main', busyKey: 'accept-' + s.id}) + btn('decline', 'Отказаться', {id: s.id}) + '</div>'
    : '<div class="cab-acts">' + btn('iconf', 'Для AmneziaVPN', {id: s.id, busyKey: 'iconf-' + s.id})
      + btn('label', 'Подпись', {name: s.name}) + btn('giveback', 'Вернуть владельцу', {id: s.id, busyKey: 'giveback-' + s.id}) + '</div>';
  return `<article class="cab-card${pinned ? ' cab-pin' : ''}">${head}${from}${acts}</article>`;
}

function cabinetView() {
  const u = st.user;
  const m = st.mine || {keys: [], incoming: [], limit: 3, count: 0};
  const live = m.keys.filter(k => k.in_pool).sort(byPin);
  const hist = m.keys.filter(k => !k.in_pool);
  const inc = [...(m.incoming || [])].sort(byPin);
  const full = m.limit !== null && m.limit !== undefined && m.count >= m.limit;
  const right = `<div class="cab-who"><b>${esc(u.email)}</b>${u.role === 'admin' ? `<a href="${attr(BASE)}/admin">админка</a> · ` : ''}`
    + '<button type="button" class="cab-link" data-act="logout">выйти</button></div>';
  return topBar(right) + `<h1 class="cab-h1">Ключи доступа.</h1>
    <p class="cab-sub">Доступ к свободному интернету. Выпускаете сами до ${m.limit ?? '∞'} ключей, принимать от других можно сколько угодно.</p>
    ${message()}
    <div class="cab-kicker">Мои ключи · ${m.count}${m.limit !== null && m.limit !== undefined ? ' из ' + m.limit : ''}</div>
    <div class="cab-acts" style="margin:0 0 14px">${full ? btn('replace', 'Заменить ключ', {kind: 'main'}) : btn('newkey', 'Выпустить ключ', {kind: 'main', busyKey: 'newkey'})}</div>
    ${live.length ? `<div class="cab-grid">${live.map(keyCard).join('')}</div>` : '<p class="cab-note">Своих ключей пока нет.</p>'}
    <div class="cab-kicker">Принятые ключи · ${inc.length}</div>
    ${inc.length ? `<div class="cab-grid">${inc.map(incomingCard).join('')}</div>` : '<p class="cab-note">Вам пока никто не передавал ключ.</p>'}
    <div class="cab-kicker">Добавить ключ</div>
    <div class="cab-card"><div class="cab-drop" data-drop>Перетащите сюда файл <b>.vampn</b> или
      <label class="cab-link" style="display:inline">выберите его<input type="file" accept=".vampn,application/json,text/plain" data-file hidden></label>.
      <form class="cab-inline" data-form="redeem"><input class="cab-input" name="code" placeholder="или вставьте код vampn://share/…" value="${attr(st.pendingCode)}" autocomplete="off">
      <button class="cab-btn gold" type="submit"${st.busy ? ' disabled' : ''}>Принять</button></form></div>
      <p class="cab-note" style="margin:10px 0 0">Какой ключ какой программе - выбирается в приложении vampn на телефоне и компьютере.</p></div>
    ${hist.length ? `<details class="cab-hist"><summary>История ключей · ${hist.length}</summary><div class="cab-grid">${hist.map(keyCard).join('')}</div></details>` : ''}`;
}

// ---------- окна ----------
function qrSvg(text) {
  for (const level of ['M', 'L']) {
    try {
      const q = qrcode(0, level);
      q.addData(text);
      q.make();
      return q.createSvgTag({cellSize: 4, margin: 0, scalable: true});
    } catch {
      // не влезло - уровень коррекции пониже
    }
  }
  return '';
}
// ссылка для друга: с vampn на Android откроет приложение, без него - этот кабинет
const webLink = code => BASE + '/share/' + code.slice(SHARE_PREFIX.length);

function modalView(fresh) {
  const md = st.modal;
  let body = '';
  if (md.type === 'share') {
    const tab = md.tab;
    const tabs = `<div class="cab-tabs">${[['email', 'По почте'], ['qr', 'QR-код'], ['file', 'Файлом']].map(([t, l]) =>
      `<button type="button" class="${tab === t ? 'on' : ''}" data-act="tab" data-name="${t}"${md.result ? ' disabled' : ''}>${l}</button>`).join('')}</div>`;
    let inner = '';
    if (md.result && md.result.qr) {
      const code = md.result.qr;
      inner = (tab === 'qr' ? `<div class="cab-qr">${qrSvg(code)}</div><p class="cab-note">Друг сканирует код в приложении vampn: «Ключи» → «ключ друга».</p>`
        : `<p class="cab-note">Файл <b>${esc(md.result.filename)}</b> скачан. Отправьте его другу любым способом: кто откроет файл в vampn или на этом сайте, тот и получит ключ (один раз, 7 дней). Пока ключ у друга, у вас он не работает.</p>`)
        + '<div class="cab-timer" data-timer></div>'
        + `<div class="cab-acts">${tab === 'file' ? btn('dlfile', 'Скачать ещё раз', {}) : ''}${btn('copy', 'Ссылка для браузера', {name: webLink(code)})}${btn('copy', 'Код', {name: code})}</div>`;
    } else if (tab === 'email') {
      inner = `<form data-form="share-email"><label class="cab-field" for="cab-to">Почта друга</label>
        <input id="cab-to" class="cab-input" name="email" type="email" required data-autofocus placeholder="у друга должен быть вход в vampn">
        <div style="margin-top:14px"><button class="cab-btn main wide" type="submit"${st.busy ? ' disabled' : ''}>${st.busy ? '…' : 'Предложить ключ'}</button></div></form>`;
    } else if (tab === 'qr') {
      inner = '<p class="cab-note">QR-код живёт 10 минут и срабатывает один раз.</p><div class="cab-acts">' + btn('mkshare', 'Показать QR-код', {kind: 'main', name: 'qr'}) + '</div>';
    } else {
      inner = '<p class="cab-note">Файл .vampn - как QR-код, только его можно переслать: в мессенджере, по почте, на флешке. Живёт 7 дней и срабатывает один раз.</p>'
        + '<div class="cab-acts">' + btn('mkshare', 'Скачать файл', {kind: 'main', name: 'file'}) + '</div>';
    }
    body = `<h3>Передать ключ</h3><p class="cab-mono">${esc(md.title)}</p>${tabs}${inner}`;
  } else if (md.type === 'conf') {
    const d = md.data;
    body = `<h3>Для AmneziaVPN</h3><p class="cab-mono">${esc(md.title)}</p>
      ${d.link ? `<div class="cab-qr">${qrSvg(d.link)}</div>` : ''}
      <p class="cab-note">Отсканируйте QR в AmneziaVPN или загрузите файл .conf. Это сам ключ: кто его получит, тот подключится им. Друзьям ключ лучше «Передать».</p>
      <div class="cab-acts">${d.conf ? btn('dlconf', 'Скачать .conf', {kind: 'main'}) : ''}${d.link ? btn('copy', 'Скопировать vpn://', {name: d.link}) : ''}</div>`;
  } else if (md.type === 'label') {
    body = `<h3>Подпись ключа</h3><p class="cab-note">Своими словами, до 40 знаков: «телефон», «ноутбук мамы». Видна только вам.</p>
      <form data-form="label"><input class="cab-input" name="label" maxlength="40" value="${attr(md.value)}" data-autofocus>
      <div class="cab-acts"><button class="cab-btn main" type="submit"${st.busy ? ' disabled' : ''}>Сохранить</button>${md.value ? btn('unlabel', 'Убрать подпись', {}) : ''}</div></form>`;
  } else if (md.type === 'confirm') {
    body = `<h3>${esc(md.title)}</h3><p class="cab-note">${esc(md.text)}</p><div class="cab-acts">${btn('yes', md.yes, {kind: md.danger ? 'main' : 'gold'})}${btn('close', 'Отмена', {})}</div>`;
  } else if (md.type === 'replace') {
    body = '<h3>Какой ключ заменить?</h3><p class="cab-note">Новый ключ встанет под тем же именем, старый уйдёт в историю и перестанет работать.</p>'
      + '<div class="cab-acts" style="flex-direction:column">' + md.keys.map(k => btn('doreplace', keyTitle(k), {name: k.name})).join('') + '</div>';
  }
  return `<div class="cab-modal${fresh ? ' fresh' : ''}" data-act="backdrop"><div class="cab-card" role="dialog" aria-modal="true">
    <button type="button" class="cab-close" data-act="close" aria-label="Закрыть">×</button>${body}${message()}</div></div>`;
}

function tick() {
  clearTimeout(tick.t);
  const el = root.querySelector('[data-timer]');
  const md = st.modal;
  if (!el || !md || md.type !== 'share' || !md.result) {
    return;
  }
  const left = Math.round((new Date(md.result.expires_at).getTime() - Date.now()) / 1000);
  if (left <= 0) {
    el.textContent = 'код устарел: закройте окно и передайте ещё раз';
    return;
  }
  const d = Math.floor(left / 86400);
  const h = Math.floor((left % 86400) / 3600);
  const mi = Math.floor((left % 3600) / 60);
  const s = left % 60;
  el.textContent = 'осталось ' + (d ? `${d} д ${h} ч` : h ? `${h} ч ${mi} мин` : `${mi}:${String(s).padStart(2, '0')}`);
  tick.t = setTimeout(tick, 1000);
}

// ---------- файлы ----------
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], {type}));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const safeName = s => String(s || 'vampn').replace(/[^\p{L}\p{N}._-]+/gu, '-');
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    st.msg = {kind: 'ok', text: 'Скопировано.'};
  } catch {
    window.prompt('Скопируйте:', text);
  }
  render();
}
async function redeem(text) {
  await run('redeem', async () => {
    const r = await api('POST', '/v1/shares/redeem', {code: text.trim()});
    st.pendingCode = '';
    if (location.hash.startsWith('#share/') || location.pathname.includes('/share/')) {
      history.replaceState(null, '', BASE.replace(location.origin, '') + '/');
    }
    await refresh();
    st.msg = {kind: 'ok', text: `Ключ «${r.profile || r.name || ''}» теперь у вас: включайте его в приложении vampn.`};
  });
}
async function readFile(file) {
  if (!file) {
    return;
  }
  if (file.size > 64 * 1024) {
    st.msg = {kind: 'error', text: 'Это не файл ключа vampn.'};
    render();
    return;
  }
  await redeem(await file.text());
}

// ---------- события ----------
const findKey = name => (st.mine?.keys || []).find(k => k.name === name) || (st.mine?.incoming || []).find(s => s.name === name);
const enc = encodeURIComponent;

root?.addEventListener('submit', e => {
  const form = e.target.closest('form[data-form]');
  if (!form) {
    return;
  }
  e.preventDefault();
  const v = Object.fromEntries(new FormData(form));
  switch (form.dataset.form) {
    case 'request':
      st.email = String(v.email || '').trim();
      run('auth', async () => {
        await api('POST', '/v1/auth/request', {email: st.email});
        st.step = 'code';
      });
      break;
    case 'verify':
      run('auth', async () => {
        const r = await api('POST', '/v1/auth/verify', {email: st.email, code: String(v.code || '').trim()});
        st.token = r.token;
        save(TOKEN_KEY, r.token);
        st.step = 'email';
        await refresh();
        if (st.pendingCode) {
          setTimeout(() => redeem(st.pendingCode), 0);
        }
      });
      break;
    case 'redeem':
      if (String(v.code || '').trim()) {
        redeem(String(v.code));
      }
      break;
    case 'share-email':
      run('share', async () => {
        await api('POST', `/v1/keys/${enc(st.modal.name)}/share`, {email: String(v.email || '').trim()});
        st.modal = null;
        await refresh();
      }, 'Ключ предложен: как только друг его примет, ключ будет у него.');
      break;
    case 'label':
      run('label', async () => {
        await api('POST', '/v1/keys/prefs', {name: st.modal.name, label: String(v.label || '')});
        st.modal = null;
        await refresh();
      });
      break;
  }
});

root?.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || (el.dataset.act === 'backdrop' && e.target !== el)) {
    return;
  }
  const {act, name, id} = el.dataset;
  const md = st.modal;
  switch (act) {
    case 'backdrop':
    case 'close':
      st.modal = null;
      st.msg = null;
      render();
      break;
    case 'back':
      st.step = 'email';
      st.msg = null;
      render();
      break;
    case 'logout':
      api('POST', '/v1/auth/logout').catch(() => {}).finally(() => signedOut());
      break;
    case 'newkey':
      run('newkey', async () => {
        const r = await api('POST', '/v1/keys/new', {});
        await refresh();
        st.msg = {kind: 'ok', text: `Готов новый ключ «${r.name || ''}».`};
      });
      break;
    case 'replace':
      st.modal = {type: 'replace', keys: (st.mine?.keys || []).filter(k => k.in_pool)};
      render();
      break;
    case 'doreplace':
      run('newkey', async () => {
        await api('POST', '/v1/keys/new', {replace: name});
        st.modal = null;
        await refresh();
      }, 'Ключ заменён новым.');
      break;
    case 'pin': {
      const k = findKey(name);
      run('pin-' + name, async () => {
        await api('POST', '/v1/keys/prefs', {name, pinned: !(k && k.pinned)});
        await refresh();
      });
      break;
    }
    case 'label': {
      const k = findKey(name);
      st.modal = {type: 'label', name, value: (k && k.label) || ''};
      st.msg = null;
      render();
      break;
    }
    case 'unlabel':
      run('label', async () => {
        await api('POST', '/v1/keys/prefs', {name: md.name, label: ''});
        st.modal = null;
        await refresh();
      });
      break;
    case 'share': {
      const k = findKey(name);
      st.modal = {type: 'share', name, title: keyTitle(k || {name}), tab: 'qr', result: null};
      st.msg = null;
      render();
      break;
    }
    case 'tab':
      md.tab = name;
      st.msg = null;
      render();
      break;
    case 'mkshare':
      run('share', async () => {
        const r = await api('POST', `/v1/keys/${enc(md.name)}/share`, name === 'file' ? {file: true} : {qr: true});
        md.result = r;
        if (name === 'file' && r.file) {
          download(r.filename || 'ключ.vampn', JSON.stringify(r.file, null, 2), 'application/json');
        }
        await refresh();
      });
      break;
    case 'dlfile':
      if (md.result?.file) {
        download(md.result.filename || 'ключ.vampn', JSON.stringify(md.result.file, null, 2), 'application/json');
      }
      break;
    case 'copy':
      copy(name);
      break;
    case 'recall': {
      const k = findKey(name);
      const accepted = k?.share?.status === 'accepted';
      st.modal = {type: 'confirm', title: accepted ? 'Отозвать ключ у друга?' : 'Отменить передачу?', yes: accepted ? 'Отозвать' : 'Отменить передачу',
        text: accepted ? 'Ключ перевыпустится: копия у друга перестанет работать, а у вас ключ снова заработает.' : 'Код и файл передачи перестанут действовать.',
        go: () => api('POST', `/v1/keys/${enc(name)}/recall`)};
      render();
      break;
    }
    case 'reissue':
      st.modal = {type: 'confirm', title: 'Перевыпустить ключ?', yes: 'Перевыпустить',
        text: 'У ключа будут новые ключи шифрования. Приложения vampn подхватят его сами, а настройки в AmneziaVPN нужно будет загрузить заново.',
        go: () => api('POST', `/v1/keys/${enc(name)}/reissue`), ok: 'Ключ перевыпущен.'};
      render();
      break;
    case 'revoke':
      st.modal = {type: 'confirm', danger: true, title: 'Отозвать ключ?', yes: 'Отозвать',
        text: `«${keyTitle(findKey(name) || {name})}» сразу перестанет работать везде, в том числе в AmneziaVPN. Он останется в ваших ключах: вернуть его можно в любой момент, с новыми ключами шифрования.`,
        go: () => api('POST', `/v1/keys/${enc(name)}/revoke`), ok: 'Ключ отозван.'};
      render();
      break;
    case 'restore':
      run('restore-' + name, async () => {
        await api('POST', `/v1/keys/${enc(name)}/restore`);
        await refresh();
      }, 'Ключ снова работает: новые настройки придут на почту, приложения vampn подхватят их сами.');
      break;
    case 'delete': {
      const k = findKey(name);
      const lent = k?.share?.status === 'accepted';
      st.modal = {type: 'confirm', danger: true, title: 'Удалить ключ?', yes: 'Удалить навсегда',
        text: `«${keyTitle(k || {name})}» перестанет работать везде${lent ? ', в том числе у друга' : ''}, место освободится для нового. Вернуть его нельзя.`,
        go: () => api('POST', `/v1/keys/${enc(name)}/delete`), ok: 'Ключ удалён.'};
      render();
      break;
    }
    case 'yes':
      run('yes', async () => {
        await md.go();
        st.modal = null;
        await refresh();
        if (md.ok) {
          st.msg = {kind: 'ok', text: md.ok};
        }
      });
      break;
    case 'resend':
      run('resend-' + name, () => api('POST', `/v1/keys/${enc(name)}/resend`), 'Ключ отправлен вам на почту.');
      break;
    case 'conf': {
      const k = findKey(name);
      run('conf-' + name, async () => {
        st.modal = {type: 'conf', title: keyTitle(k || {name}), file: k?.profile || name, data: await api('POST', `/v1/keys/${enc(name)}/link`)};
      });
      break;
    }
    case 'iconf': {
      const s = (st.mine?.incoming || []).find(x => String(x.id) === id);
      run('iconf-' + id, async () => {
        st.modal = {type: 'conf', title: keyTitle(s || {name: ''}), file: s?.profile || s?.name, data: await api('POST', `/v1/shares/${enc(id)}/conf`)};
      });
      break;
    }
    case 'dlconf':
      download(safeName(md.file) + '.conf', md.data.conf + '\n', 'text/plain');
      break;
    case 'accept':
      run('accept-' + id, async () => {
        await api('POST', `/v1/shares/${enc(id)}/accept`);
        await refresh();
      }, 'Ключ теперь у вас.');
      break;
    case 'decline':
      run('decline-' + id, async () => {
        await api('POST', `/v1/shares/${enc(id)}/decline`);
        await refresh();
      });
      break;
    case 'giveback':
      st.modal = {type: 'confirm', title: 'Вернуть ключ владельцу?', yes: 'Вернуть', text: 'Ключ перестанет работать у вас и снова заработает у владельца.',
        go: () => api('POST', `/v1/shares/${enc(id)}/return`), ok: 'Ключ возвращён владельцу.'};
      render();
      break;
  }
});

root?.addEventListener('change', e => {
  if (e.target.matches('[data-file]')) {
    readFile(e.target.files && e.target.files[0]);
    e.target.value = '';
  }
});
// файл .vampn можно бросить в любое место страницы
['dragover', 'dragenter'].forEach(t => document.addEventListener(t, e => {
  if (st.user && e.dataTransfer && [...e.dataTransfer.types].includes('Files')) {
    e.preventDefault();
    root.querySelector('[data-drop]')?.classList.add('over');
  }
}));
document.addEventListener('dragleave', e => {
  if (!e.relatedTarget) {
    root.querySelector('[data-drop]')?.classList.remove('over');
  }
});
document.addEventListener('drop', e => {
  if (st.user && e.dataTransfer && e.dataTransfer.files.length) {
    e.preventDefault();
    root.querySelector('[data-drop]')?.classList.remove('over');
    readFile(e.dataTransfer.files[0]);
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && st.modal) {
    st.modal = null;
    render();
  }
});
window.addEventListener('hashchange', () => {
  const c = shareFromHash();
  if (c) {
    st.pendingCode = c;
    if (st.user) {
      redeem(c);
    } else {
      render();
    }
  }
});

// ---------- старт ----------
render();
if (st.token) {
  refresh().then(() => {
    render();
    if (st.pendingCode) {
      redeem(st.pendingCode);
    }
  }).catch(e => {
    if (st.token) {
      st.msg = {kind: 'error', text: errorText(e)};
      render();
    }
  });
}
