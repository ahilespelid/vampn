import {
  FIRST_HANDSHAKE_MS,
  RETRY_ALL_MS,
  SILENT_MS,
  STALE_HANDSHAKE_MS,
  advance,
  confList,
  failoverStep,
  newPlan,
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

test('один сервер молчит - переключаться некуда: интернет напрямую (giveup), потом проба', () => {
  expect(failoverStep(newPlan('anna', [A], T0), up(null), T0 + FIRST_HANDSHAKE_MS - 1)).toBe('stay');
  expect(failoverStep(newPlan('anna', [A], T0), up(null), T0 + FIRST_HANDSHAKE_MS)).toBe('giveup');
  expect(failoverStep(null, up(null), T0)).toBe('stay');
});

test('нет первого рукопожатия 10 с - следующий сервер; раньше - ждём', () => {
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

test('круг: все молчат - сообщение и новый круг через полминуты; ответил - счёт заново', () => {
  let plan = newPlan('anna', [A, B, C], T0);
  plan = advance(plan, T0 + 10000);
  expect([plan.index, plan.failed]).toEqual([1, 1]);
  plan = advance(plan, T0 + 20000);
  expect([plan.index, plan.failed]).toEqual([2, 2]);
  expect(failoverStep(plan, up(null), T0 + 35000)).toBe('giveup');
  expect(failoverStep(plan, up(null), T0 + 20000 + RETRY_ALL_MS)).toBe('next');
  const again = advance(plan, T0 + 20000 + RETRY_ALL_MS);
  expect([again.index, again.failed]).toEqual([0, 0]);
  const ok = settle(plan, up(T0 + 21000), T0 + 22000);
  expect(ok.failed).toBe(0);
  expect(settle(plan, up(null), T0 + 22000).failed).toBe(2);
});

test('отправляем, а ответа нет 14 с - сервер замолчал; «я здесь» раз в 25 с молчанием не считается', () => {
  const at = (rx: number, tx: number) => ({...up(T0 + 1000), rx, tx});
  let plan = settle(newPlan('anna', [A, B], T0), at(5000, 2000), T0 + 2000);
  let now = T0 + 2000;
  const step = (rx: number, tx: number) => {
    now += 2000;
    plan = settle(plan, at(rx, tx), now);
    return failoverStep(plan, at(rx, tx), now);
  };
  for (let i = 0; i < 20; i += 1) {
    expect(step(5000, 2000 + Math.floor(i / 12) * 32)).toBe('stay');   // никто не пользуется
  }
  expect(step(5000, 2600)).toBe('stay');
  const since = now;
  while (now + 2000 - since < SILENT_MS) {
    expect(step(5000, 2700)).toBe('stay');
  }
  expect(step(5000, 2800)).toBe('next');
  expect(step(5032, 2900)).toBe('stay');   // ответил - всё в порядке
});

test('приложение было свёрнуто: пауза - не молчание сервера', () => {
  const quiet = {...up(T0 + 1000), rx: 100, tx: 100};
  let plan = settle(newPlan('anna', [A, B], T0), quiet, T0 + 2000);
  plan = settle(plan, {...quiet, tx: 900}, T0 + 4000);
  const back = T0 + 4000 + STALE_HANDSHAKE_MS;
  plan = settle(plan, {...quiet, tx: 900}, back);   // на экране ещё прежние данные
  expect(failoverStep(plan, {...quiet, tx: 900}, back)).toBe('stay');
  const live = {...quiet, handshakeAt: back - 1000, rx: 9000, tx: 9000};
  plan = settle(plan, live, back + 2000);
  expect(failoverStep(plan, live, back + 6000)).toBe('stay');
});
