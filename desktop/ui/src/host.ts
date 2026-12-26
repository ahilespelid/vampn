// Разговор с программой vampn: страница просит (op, data), программа отвечает через window.vampnHost.
// @ts-nocheck
const waiting = new Map();
let count = 0;

const bridge = () =>
  new Promise(resolve => {
    const look = () => (typeof window.invokeCSharpAction === 'function' ? resolve(window.invokeCSharpAction) : setTimeout(look, 15));
    look();
  });

export const nextId = () => ++count;

export async function call(op, data = {}, id = nextId()) {
  const send = await bridge();
  return new Promise((resolve, reject) => {
    waiting.set(id, {resolve, reject});
    send(JSON.stringify({id, op, data}));
  });
}

/** Сказать и не ждать ответа. */
export const tell = (op, data) => void call(op, data).catch(() => undefined);

let shown = true;
Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => (shown ? 'visible' : 'hidden')});
Object.defineProperty(document, 'hidden', {configurable: true, get: () => !shown});

window.vampnHost = {
  reply(id, ok, value) {
    const w = waiting.get(id);
    waiting.delete(id);
    if (ok) w?.resolve(value);
    else w?.reject(new Error(String(value)));
  },
  /** Окно спрятали в трей или показали снова: спрятанное не рисует. */
  visible(on) {
    if (on !== shown) {
      shown = on;
      document.dispatchEvent(new Event('visibilitychange'));
    }
  },
};
