import {
  FIRST_HANDSHAKE_MS,
  RETRY_ALL_MS,
  STALE_HANDSHAKE_MS,
  advance,
  confList,
  failoverStep,
  newPlan,
  serverLabel,
  settle,
} from '../src/failover';
import {TUNNEL_DOWN, type TunnelStatus} from '../src/tunnel';

const A = {cell: 4, ip: '192.0.2.4', primary: true, conf: '[Interface]\nPrivateKey = A'};
const B = {cell: 2, ip: '192.0.2.2', primary: false, conf: '[Interface]\nPrivateKey = B'};
const C = {cell: 5, ip: null, primary: false, conf: '[Interface]\nPrivateKey = C'};
const T0 = 1_000_000;

function up(handshakeAt: number | null): TunnelStatus {
  return {...TUNNEL_DOWN, state: 'up', handshakeAt, name: 'anna'};
}

test('список серверов: confs с сервера (без пустых и повторов), иначе один conf; ничего - пусто', () => {
  expect(confList({name: 'anna', link: null, conf: A.conf, confs: [A, {...B, conf: ' '}, A, B]})).toEqual([A, B]);
  expect(confList({name: 'anna', link: null, conf: A.conf})).toEqual([{cell: 0, ip: null, primary: true, conf: A.conf}]);
  expect(confList({name: 'anna', link: null, conf: A.conf, confs: []})).toHaveLength(1);
  expect(confList({name: 'anna', link: null, conf: null})).toEqual([]);
});

test('один сервер - переключаться некуда', () => {
  expect(failoverStep(newPlan('anna', [A], T0), up(null), T0 + 10 * FIRST_HANDSHAKE_MS)).toBe('stay');
  expect(failoverStep(null, up(null), T0)).toBe('stay');
});

test('нет первого рукопожатия 20 с - следующий сервер; раньше - ждём', () => {
  const plan = newPlan('anna', [A, B], T0);
  expect(failoverStep(plan, up(null), T0 + FIRST_HANDSHAKE_MS - 1)).toBe('stay');
  expect(failoverStep(plan, up(null), T0 + FIRST_HANDSHAKE_MS)).toBe('next');
  expect(failoverStep(plan, up(T0 - 60000), T0 + FIRST_HANDSHAKE_MS)).toBe('next');   // рукопожатие прежнего сервера не в счёт
});

test('рукопожатие было, но застыло на 3,5 минуты - сервер пропал; свежее - всё в порядке', () => {
  const plan = newPlan('anna', [A, B], T0);
  expect(failoverStep(plan, up(T0 + 1000), T0 + 1000 + STALE_HANDSHAKE_MS - 1)).toBe('stay');
  expect(failoverStep(plan, up(T0 + 1000), T0 + 1000 + STALE_HANDSHAKE_MS)).toBe('next');
});

test('ошибка туннеля - следующий; выключен или выключается - ничего не делаем', () => {
  const plan = newPlan('anna', [A, B], T0);
  expect(failoverStep(plan, {...up(null), state: 'error'}, T0)).toBe('next');
  expect(failoverStep(plan, {...up(null), state: 'down'}, T0 + 10 * FIRST_HANDSHAKE_MS)).toBe('stay');
  expect(failoverStep(plan, {...up(null), state: 'disconnecting'}, T0 + 10 * FIRST_HANDSHAKE_MS)).toBe('stay');
});

test('круг: все молчат - сообщение и новый круг через 2 минуты; ответил - счёт заново', () => {
  let plan = newPlan('anna', [A, B, C], T0);
  plan = advance(plan, T0 + 20000);
  expect([plan.index, plan.failed]).toEqual([1, 1]);
  plan = advance(plan, T0 + 40000);
  expect([plan.index, plan.failed]).toEqual([2, 2]);
  expect(failoverStep(plan, up(null), T0 + 60000)).toBe('giveup');
  expect(failoverStep(plan, up(null), T0 + 40000 + RETRY_ALL_MS)).toBe('next');
  const again = advance(plan, T0 + 40000 + RETRY_ALL_MS);
  expect([again.index, again.failed]).toEqual([0, 0]);
  const ok = settle(plan, up(T0 + 41000));
  expect(ok.failed).toBe(0);
  expect(settle(plan, up(null))).toBe(plan);
});

test('подпись сервера: основной / запасной с адресом; один сервер - без подписи', () => {
  const plan = newPlan('anna', [A, B, C], T0);
  expect(serverLabel(plan)).toBe('основной сервер');
  expect(serverLabel(advance(plan, T0))).toBe('запасной сервер 192.0.2.2');
  expect(serverLabel(advance(advance(plan, T0), T0))).toBe('запасной сервер');
  expect(serverLabel(newPlan('anna', [A], T0))).toBe('');
});
