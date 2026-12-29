import type {Account, OrderStatus, Plan, SessionUser, Subscription} from './api';
import {hasOwnKey, isGuest} from './keysModel';

/** Тарифы на случай, если сервер их не отдал (те же цены, что в API). */
export const DEFAULT_PLANS: Plan[] = [
  {months: 1, per_month: 250, total: 250},
  {months: 3, per_month: 200, total: 600},
  {months: 12, per_month: 180, total: 2160},
];

/** 2160 -> «2 160 ₽». */
export function rub(value: number): string {
  return `${String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₽`;
}

export function monthsLabel(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  const word = mod10 === 1 && mod100 !== 11 ? 'месяц' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'месяца' : 'месяцев';
  return `${n} ${word}`;
}

function day(iso: string | null): string {
  if (!iso) {
    return '';
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** Строка о подписке ключа для личного кабинета. */
export function subscriptionLabel(sub: Subscription | undefined): string {
  if (!sub) {
    return '';
  }
  switch (sub.state) {
    case 'admin':
      return 'суперадмин: подписка не нужна';
    case 'exempt':
      return 'без подписки';
    case 'free':
      return sub.trial_until ? `бесплатно до ${day(sub.trial_until)}` : 'бесплатный ключ';
    case 'active':
      return `оплачено до ${day(sub.paid_until)}`;
    case 'pending':
      return 'ждёт оплаты';
    case 'suspended':
      return 'ключ отключён: оплатите подписку, и он заработает снова';
    default:
      return sub.paid_until ? `срок закончился ${day(sub.paid_until)}` : 'подписка не оплачена';
  }
}

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** «14 марта 2027» */
function longDay(d: Date): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function daysLabel(n: number): string {
  const word = n % 10 === 1 && n % 100 !== 11 ? 'день' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'дня' : 'дней';
  return `${n} ${word}`;
}

/** Сколько осталось пробной версии; бесплатных дней у ключа нет или они кончились - пусто. */
export function trialLeft(sub: Subscription | undefined, now: number = Date.now()): string {
  if (sub?.state !== 'free' || !sub.trial_until) {
    return '';
  }
  const left = Math.ceil((new Date(sub.trial_until).getTime() - now) / 86400000);
  return left > 1 ? `осталось ${daysLabel(left)}` : left === 1 ? 'последний день' : '';
}

export type SubscriptionInfo = {
  state: Subscription['state'];
  title: string;
  note: string;
  /** Ключ, на который выставить счёт; нет - платить не нужно. */
  pay?: string;
  /** Пора платить: кнопка главная. */
  due: boolean;
};

/** Сначала то, что требует внимания: подписка одна на человека, но новый ключ может ещё ждать оплаты. */
const URGENCY: Subscription['state'][] = ['suspended', 'unpaid', 'pending', 'active', 'free', 'exempt', 'admin'];

/** Подписка человека словами: одна на все его ключи. */
export function subscriptionInfo(user: SessionUser | null, now: number = Date.now()): SubscriptionInfo | null {
  const account = (user?.accounts ?? []).filter(a => a.subscription).sort((a, b) => URGENCY.indexOf(a.subscription!.state) - URGENCY.indexOf(b.subscription!.state))[0];
  const sub = account?.subscription;
  if (!user || !sub) {
    return null;
  }
  const many = user.accounts.length > 1;
  const until = sub.paid_until ? new Date(sub.paid_until) : null;
  const trial = sub.trial_until ? new Date(sub.trial_until) : null;
  const pay = canPay(account) ? account.name : undefined;
  switch (sub.state) {
    case 'admin':
      return {state: 'admin', title: 'Доступ без оплаты', note: 'Вы суперадмин, подписка не нужна', due: false};
    case 'exempt':
      return {state: 'exempt', title: 'Бесплатный доступ', note: 'Без срока, платить ничего не нужно', due: false};
    case 'free': {
      if (trial) {
        const left = Math.max(0, Math.ceil((trial.getTime() - now) / 86400000));
        return {state: 'free', title: `Бесплатно до ${longDay(trial)}`, note: left > 1 ? `Осталось ${daysLabel(left)}, один ключ` : 'Заканчивается сегодня', pay, due: left <= 3};
      }
      return {state: 'free', title: 'Бесплатный доступ', note: 'Один ключ для одного устройства', pay, due: false};
    }
    case 'active': {
      const left = until ? Math.max(0, Math.ceil((until.getTime() - now) / 86400000)) : 0;
      return {state: 'active', title: until ? `Оплачена до ${longDay(until)}` : 'Оплачена', note: until ? (left > 1 ? `Осталось ${daysLabel(left)}` : 'Заканчивается сегодня') : '', pay, due: left <= 14};
    }
    case 'pending':
      if (user.trial_days) {
        return {state: 'pending', title: `${daysLabel(user.trial_days)} бесплатно`, note: 'Включите их на главном экране', pay, due: false};
      }
      return {state: 'pending', title: 'Осталось оплатить', note: 'Ключ появится сразу после оплаты', pay, due: true};
    case 'suspended':
      if (sub.on_pause) {
        return {state: 'suspended', title: 'Доступ на паузе', note: 'Срок не идёт, оставшиеся дни сохранятся', due: false};
      }
      if (trial && !until) {
        return {state: 'suspended', title: 'Бесплатные дни закончились', note: 'Оплатите подписку, и ключ снова заработает', pay, due: true};
      }
      return {state: 'suspended', title: many ? 'Ключи отключены' : 'Ключ отключён', note: many ? 'Оплатите подписку, и они снова заработают' : 'Оплатите подписку, и он снова заработает', pay, due: true};
    default:
      return {state: 'unpaid', title: until ? 'Срок закончился' : 'Подписка не оплачена', note: until ? `Была оплачена до ${longDay(until)}` : many ? 'Ключи пока работают' : 'Ключ пока работает', pay, due: true};
  }
}

/** Под сроком: сколько выходит в месяц и насколько это дешевле помесячной оплаты. */
export function planNote(plan: Plan, plans: Plan[]): string | undefined {
  const single = plans.find(p => p.months === 1);
  if (plan.months === 1) {
    return undefined;
  }
  const saved = single ? single.total * plan.months - plan.total : 0;
  return `${rub(plan.per_month)} в месяц${saved > 0 ? `, дешевле на ${rub(saved)}` : ''}`;
}

/** Нужна ли кнопка «оплатить / продлить» для этого ключа. */
export function canPay(account: Account): boolean {
  const state = account.subscription?.state;
  return !!state && !account.subscription?.on_pause && state !== 'admin' && state !== 'exempt';
}

export type WithoutKey = {title: string; /** Сколько бесплатных дней можно включить. */ trial?: number; /** Ключ, на который выставить счёт. */ pay?: string; /** Поддержка поставила доступ на паузу: платить не нужно. */ paused?: boolean};

/**
 * Включать VPN нечем: человек только зарегистрировался или его срок закончился, и чужого ключа тоже нет.
 * null - ключ есть (или это суперадмин).
 */
export function withoutKey(user: SessionUser | null): WithoutKey | null {
  if (!user || !user.accounts.length || hasOwnKey(user) || isGuest(user)) {
    return null;
  }
  const pay = user.accounts.find(canPay)?.name;
  if (user.trial_days) {
    return {title: 'Ключа пока нет', trial: user.trial_days, pay};
  }
  if (user.accounts.some(a => a.subscription?.on_pause)) {
    return {title: 'Доступ на паузе', paused: true};
  }
  const ended = user.accounts.filter(a => a.subscription?.state === 'suspended');
  const paid = ended.some(a => a.subscription?.paid_until);
  return {title: !ended.length ? 'Ключа пока нет' : paid ? 'Подписка закончилась' : ended.some(a => a.subscription?.trial_until) ? 'Бесплатные дни закончились' : 'Ключ отключён', pay};
}

export const ORDER_STATUS: Record<OrderStatus, string> = {
  created: 'ждёт оплаты',
  receipt_uploaded: 'проверяем оплату',
  verified: 'оплачен',
  rejected: 'не подтверждён или возвращён',
  cancelled: 'заменён новым',
};

export {day as formatDay};
