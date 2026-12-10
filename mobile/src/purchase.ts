import type {Account, OrderStatus, Plan, SessionUser, Subscription} from './api';
import {isGuest} from './keysModel';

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

/** «2200 7000 1234 5678» */
export function formatCard(card: string | null): string {
  return card ? card.replace(/(\d{4})(?=\d)/g, '$1 ') : '';
}

/** «+7 912 345-67-89» */
export function formatPhone(phone: string | null): string {
  const m = phone ? /^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(phone) : null;
  return m ? `+7 ${m[1]} ${m[2]}-${m[3]}-${m[4]}` : phone ?? '';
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
    case 'active':
      return `оплачено до ${day(sub.paid_until)}`;
    case 'pending':
      return 'ждёт оплаты: ключ придёт после загрузки чека';
    case 'suspended':
      return 'ключ отключён: оплатите подписку, и он заработает снова';
    default:
      return sub.paid_until ? `срок закончился ${day(sub.paid_until)}` : 'подписка не оплачена';
  }
}

/** Нужна ли кнопка «оплатить / продлить» для этого ключа. */
export function canPay(account: Account): boolean {
  const state = account.subscription?.state;
  return !!state && state !== 'admin' && state !== 'exempt';
}

/**
 * Новый покупатель (все ключи ждут оплаты): вместо приложения сразу экран оплаты, до загрузки чека.
 * Кто пользуется ключом друга, попадает в приложение и без оплаты (только кнопка VPN и статистика).
 */
export function mustPayFirst(user: SessionUser | null): boolean {
  return !!user && user.accounts.length > 0 && user.accounts.every(a => a.subscription?.state === 'pending') && !isGuest(user);
}

export const ORDER_STATUS: Record<OrderStatus, string> = {
  created: 'ждёт оплаты',
  receipt_uploaded: 'чек загружен, ждёт проверки',
  verified: 'проверен',
  rejected: 'отклонён, ключ отозван',
  cancelled: 'заменён новым',
};

export {day as formatDay};

// Выбранный до входа тариф: после подтверждения почты экран оплаты продолжает с ним.
let draftMonths: number | null = null;

export function setDraftMonths(months: number | null) {
  draftMonths = months;
}

export function takeDraftMonths(): number | null {
  const value = draftMonths;
  draftMonths = null;
  return value;
}
