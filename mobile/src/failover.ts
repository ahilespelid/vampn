import type {KeyConf, KeyToken} from './api';
import type {TunnelStatus} from './tunnel';

/**
 * iPhone: переключение встроенного туннеля между серверами. У каждого человека ключ есть в каждой ячейке (сервере) vampn:
 * сервер отдаёт их списком, основной первым. Если сервер не отвечает, туннель сам переходит на следующий.
 * Android и компьютер делают то же без экрана (Failover.kt, CoreRunner.cs), там это не работает (status.auto).
 */

/** Нет первого рукопожатия с сервером столько времени после подключения - берём следующий. */
export const FIRST_HANDSHAKE_MS = 10000;
/**
 * Отправляем, а в ответ ни байта: живой сервер отвечает на любые данные не позже чем через 10 с (так устроен WireGuard, даже если
 * сказать нечего). Меньше SILENT_BYTES - это только «я здесь» раз в 25 с, на него ответа не бывает.
 */
export const SILENT_MS = 14000;
export const SILENT_BYTES = 300;
/** Экран просыпается после паузы: сначала свежие данные туннеля, потом выводы. */
export const WAKE_MS = 5000;
/** Рукопожатие обновляется примерно раз в 2 минуты; старше 3,5 минуты - сервер пропал. */
export const STALE_HANDSHAKE_MS = 210000;
/** Не ответил ни один сервер: следующий круг через полминуты (пока приложение открыто, оно пробует дальше само). */
export const RETRY_ALL_MS = 30000;

export type FailoverPlan = {
  name: string;
  confs: KeyConf[];
  /** Какой из confs сейчас поднят. */
  index: number;
  /** Сколько серверов подряд не ответило (сбрасывается, как только какой-то ответил). */
  failed: number;
  /** Когда поднят текущий conf (мс). */
  startedAt: number;
  /** Счётчики туннеля, когда от сервера в последний раз что-то пришло. */
  rx: number;
  tx: number;
  /** С какого момента отправляем без ответа (мс); null - ответ был или отправлять было нечего. */
  silentSince: number | null;
  /** Когда смотрели на туннель в прошлый раз и когда экран последний раз проснулся (мс). */
  seenAt: number;
  wokeAt: number;
};

const fresh = (now: number) => ({startedAt: now, rx: 0, tx: 0, silentSince: null, seenAt: now, wokeAt: 0});

/** Туннель поднят на текущем сервере только что: ожидание ответа считается отсюда. */
export const restarted = (plan: FailoverPlan, now: number): FailoverPlan => ({...plan, ...fresh(now)});

/** Настройки ключа списком: все серверы (основной первым) или один conf, если сервер списка не прислал. */
export function confList(token: KeyToken): KeyConf[] {
  const seen = new Set<string>();
  const list: KeyConf[] = [];
  for (const item of token.confs ?? []) {
    const conf = (item?.conf ?? '').trim();
    if (conf && conf.includes('[Interface]') && !seen.has(conf)) {
      seen.add(conf);
      list.push({...item, conf});
    }
  }
  const single = (token.conf ?? '').trim();
  if (list.length === 0 && single) {
    list.push({cell: 0, ip: null, primary: true, conf: single});
  }
  return list;
}

export function newPlan(name: string, confs: KeyConf[], now: number): FailoverPlan {
  return {name, confs, index: 0, failed: 0, ...fresh(now)};
}

/** Рукопожатие было уже на текущем conf (старое, от прежнего сервера, не считается). */
function handshakeOnCurrent(plan: FailoverPlan, status: TunnelStatus): boolean {
  return !!status.handshakeAt && status.handshakeAt >= plan.startedAt - 1000;
}

/**
 * Что делать сейчас: stay - всё в порядке или ещё ждём; next - перейти на следующий сервер;
 * giveup - подряд не ответил ни один сервер: человеку показывается ошибка, новый круг - через RETRY_ALL_MS.
 */
export function failoverStep(plan: FailoverPlan | null, status: TunnelStatus, now: number): 'stay' | 'next' | 'giveup' {
  if (!plan || plan.confs.length < 1 || status.name === '' || status.state === 'disconnecting' || status.state === 'down') {
    return 'stay';
  }
  if (now - plan.wokeAt < WAKE_MS) {
    return 'stay';
  }
  let dead = false;
  if (status.state === 'error') {
    dead = true;
  } else if (status.state === 'up') {
    if (!handshakeOnCurrent(plan, status)) {
      dead = now - plan.startedAt >= FIRST_HANDSHAKE_MS;
    } else {
      dead = now - (status.handshakeAt ?? 0) >= STALE_HANDSHAKE_MS || (plan.silentSince !== null && now - plan.silentSince >= SILENT_MS);
    }
  }
  if (!dead) {
    return 'stay';
  }
  if (plan.failed + 1 < plan.confs.length) {
    return 'next';
  }
  return now - plan.startedAt >= RETRY_ALL_MS ? 'next' : 'giveup';
}

/** План после перехода на следующий сервер; после полного круга неудач счёт начинается заново. */
export function advance(plan: FailoverPlan, now: number): FailoverPlan {
  const failed = plan.failed + 1 < plan.confs.length ? plan.failed + 1 : 0;
  return {...plan, index: (plan.index + 1) % plan.confs.length, failed, ...fresh(now)};
}

/** Что видно по туннелю сейчас: ответил ли сервер (тогда счётчик неудач сбрасывается) и давно ли молчит. */
export function settle(plan: FailoverPlan, status: TunnelStatus, now: number): FailoverPlan {
  const next = {...plan, seenAt: now};
  if (now - plan.seenAt > WAKE_MS) {
    next.wokeAt = now;   // приложение было свёрнуто: пауза - не молчание сервера
    next.silentSince = null;
  }
  if (status.state !== 'up') {
    return next;
  }
  if (plan.failed > 0 && handshakeOnCurrent(plan, status)) {
    next.failed = 0;
  }
  if (status.rx !== plan.rx) {
    return {...next, rx: status.rx, tx: status.tx, silentSince: null};
  }
  if (next.silentSince === null && status.tx - plan.tx >= SILENT_BYTES) {
    next.silentSince = now;
  }
  return next;
}
