// Запросы идут через программу: у страницы с диска своего выхода в сеть нет.
// @ts-nocheck
import {call, nextId, tell} from './host';

const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

window.fetch = (input, init = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId();
    const signal = init.signal;
    const stop = () => {
      tell('fetch.cancel', {id});
      reject(new DOMException('Отменено', 'AbortError'));
    };
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop, {once: true});
    const headers = Object.fromEntries(new Headers(init.headers ?? {}).entries());
    call('fetch', {url: String(input?.url ?? input), method: init.method ?? 'GET', headers, body: init.body ?? null}, id)
      .then(r => resolve(new Response([204, 205, 304].includes(r.status) ? null : r.b64 ? bytes(r.b64) : r.text, {status: r.status, headers: r.headers})))
      .catch(e => reject(new TypeError(e.message)))
      .finally(() => signal?.removeEventListener('abort', stop));
  });

// живого потока уведомлений здесь нет: приложение само спрашивает раз в 15 секунд
window.XMLHttpRequest = class {
  constructor() {
    throw new Error('Поток недоступен');
  }
};
