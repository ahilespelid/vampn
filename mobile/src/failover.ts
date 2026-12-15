import type {KeyConf, KeyToken} from './api';
import type {TunnelStatus} from './tunnel';

/**
 * Переключение встроенного туннеля между серверами. У каждого человека ключ есть в каждой ячейке (сервере) vampn:
 * сервер отдаёт их списком, основной первым. Если сервер не отвечает, туннель сам переходит на следующий.
 */

/** Нет первого рукопожатия с сервером столько времени после подключения - берём следующий. */
export const FIRST_HANDSHAKE_MS = 20000;
/** Рукопожатие обновляется примерно раз в 2 минуты; старше 3,5 минуты - сервер пропал. */
export const STALE_HANDSHAKE_MS = 210000;
/** Не ответил ни один сервер: следующий круг через 2 минуты (пока приложение открыто, оно пробует дальше само). */
export const RETRY_ALL_MS = 120000;

export type FailoverPlan = {
  name: string;
  confs: KeyConf[];
  /** Какой из confs сейчас поднят. */
  index: number;
  /** Сколько серверов подряд не ответило (сбрасывается, как только какой-то ответил). */
  failed: number;
  /** Когда поднят текущий conf (мс). */
  startedAt: number;
};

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
  return {name, confs, index: 0, failed: 0, startedAt: now};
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
  if (!plan || plan.confs.length < 2 || status.name === '' || status.state === 'disconnecting' || status.state === 'down') {
    return 'stay';
  }
  let dead = false;
  if (status.state === 'error') {
    dead = true;
  } else if (status.state === 'up') {
    if (!handshakeOnCurrent(plan, status)) {
      dead = now - plan.startedAt >= FIRST_HANDSHAKE_MS;
    } else {
      dead = now - (status.handshakeAt ?? 0) >= STALE_HANDSHAKE_MS;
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
  return {...plan, index: (plan.index + 1) % plan.confs.length, failed, startedAt: now};
}

/** Сервер ответил: счётчик неудач сбрасывается (следующий сбой снова переберёт все серверы). */
export function settle(plan: FailoverPlan, status: TunnelStatus): FailoverPlan {
  return plan.failed > 0 && status.state === 'up' && handshakeOnCurrent(plan, status) ? {...plan, failed: 0} : plan;
}

/** Подпись сервера для человека: «основной» / «запасной (IP)». */
export function serverLabel(plan: FailoverPlan | null): string {
  if (!plan || plan.confs.length < 2) {
    return '';
  }
  const c = plan.confs[plan.index];
  return c.primary ? 'основной сервер' : `запасной сервер${c.ip ? ` ${c.ip}` : ''}`;
}
