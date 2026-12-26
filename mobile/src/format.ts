import {ApiError, type AppNotification} from './api';

export function validEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(value.trim());
}

export function validName(value: string): boolean {
  return /^[A-Za-z0-9._-]{1,32}$/.test(value);
}

export function cleanCode(value: string): string {
  return value.replace(/\D/g, '').slice(0, 4);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatDate(iso?: string | null): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

/** Срок, за который скопированный ключ надо вставить. Это не срок работы ключа, поэтому сразу говорим и про «потом». */
export function pasteUntil(iso: string, now: number = Date.now()): string {
  const date = new Date(iso);
  const today = localDayKey(date) === localDayKey(new Date(now));
  const day = today ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : `${date.getDate()} ${MONTHS_GENITIVE[date.getMonth()]}`;
  return `Вставьте до ${day}, потом работает без срока`;
}

/** Только время: «14:05». */
export function formatTime(iso?: string | null): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) {
    return '—';
  }
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const MONTHS_GENITIVE = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Подпись дня над группой, как в мессенджерах: «сегодня», «вчера», «8 декабря», «8 декабря 2025». */
export function dayLabel(iso: string, now: number = Date.now()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'без даты';
  }
  const today = new Date(now);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const key = localDayKey(date);
  if (key === localDayKey(today)) {
    return 'сегодня';
  }
  if (key === localDayKey(yesterday)) {
    return 'вчера';
  }
  const base = `${date.getDate()} ${MONTHS_GENITIVE[date.getMonth()]}`;
  return date.getFullYear() === today.getFullYear() ? base : `${base} ${date.getFullYear()}`;
}

/** Делит список (уже по порядку) на дни: подряд идущие записи одного дня попадают в одну группу. */
export function groupByDay<T>(items: T[], at: (item: T) => string | null | undefined, now: number = Date.now()): {key: string; label: string; items: T[]}[] {
  const groups: {key: string; label: string; items: T[]}[] = [];
  for (const item of items) {
    const iso = at(item);
    const date = iso ? new Date(iso) : null;
    const valid = !!date && !Number.isNaN(date.getTime());
    const key = valid ? localDayKey(date as Date) : 'none';
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.items.push(item);
    } else {
      groups.push({key, label: valid ? dayLabel(iso as string, now) : 'без даты', items: [item]});
    }
  }
  return groups;
}

const EASY_ROWS = ['01234567890123456789', 'qwertyuiop', 'asdfghjkl', 'йцукенгшщзхъ', 'abcdefghijklmnopqrstuvwxyz'];

/** Почему новый пароль не годится, или пустая строка. Те же правила, что на сервере (Security::weakPassword): он проверяет ещё раз. */
export function passwordProblem(password: string, email: string): string {
  if ([...password].length < 8) {
    return 'Пароль короче 8 знаков';
  }
  const p = password.toLowerCase();
  const mail = email.trim().toLowerCase();
  const back = [...p].reverse().join('');
  const easy =
    new Set(p).size < 3 ||
    p === mail ||
    p === mail.split('@')[0] ||
    /^(password|passw0rd|qwerty|qwe123|пароль|vampn|admin)[\d!.]*$/.test(p) ||
    EASY_ROWS.some(row => row.includes(p) || row.includes(back));
  return easy ? 'Такой пароль легко угадать' : '';
}

export function lockMessage(seconds?: number): string {
  if (!seconds || seconds <= 0) {
    return 'Слишком много попыток. Повторите позже.';
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes >= 60
    ? 'Слишком много попыток. Повторите примерно через час.'
    : `Слишком много попыток. Повторите через ${minutes} мин.`;
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'locked') {
      return lockMessage(error.retryAfter);
    }
    if (error.code === 'invalid_code') {
      const left = error.attemptsLeft;
      return left && left > 0 ? `Неверный код. Осталось попыток: ${left}.` : 'Неверный или просроченный код. Запросите новый.';
    }
    if (error.code === 'invalid_password') {
      return 'Почта или пароль не подошли. Если пароля ещё не было, нажмите «Забыли пароль?»';
    }
    if (error.code === 'unauthorized') {
      return 'Сессия закончилась. Войдите заново.';
    }
    if (error.code === 'forbidden') {
      return 'Недостаточно прав.';
    }
    if (error.code === 'command_failed') {
      return 'Команда на сервере не выполнилась.';
    }
    if (error.code === 'subscription_required') {
      return 'Для этого ключа нужна подписка: откройте оплату.';
    }
    return error.message;
  }
  return error instanceof Error ? error.message : 'Что-то пошло не так';
}

export function keyReasonLabel(reason: string): string {
  switch (reason) {
    case 'created':
      return 'выдан';
    case 'reissued':
      return 'перевыпущен';
    case 'resent':
      return 'отправлен повторно';
    default:
      return reason;
  }
}

export function eventLabel(event: string): string {
  switch (event) {
    case 'created':
      return 'добавлен';
    case 'email_changed':
      return 'почта изменена';
    case 'revoked':
      return 'отозван';
    case 'restored':
      return 'восстановлен';
    case 'role_changed':
      return 'роль изменена';
    case 'conflict':
      return 'конфликт';
    case 'paid':
      return 'оплачено';
    case 'exempt_changed':
      return 'отметка «без подписки»';
    case 'replaced':
      return 'заменён новым ключом';
    case 'subscription_changed':
      return 'срок подписки';
    default:
      return event;
  }
}

export function sourceLabel(source: string): string {
  switch (source) {
    case 'file':
      return 'файл';
    case 'db':
      return 'база';
    case 'app':
      return 'приложение';
    case 'system':
      return 'система';
    default:
      return source;
  }
}

export function roleLabel(role: string): string {
  return role === 'admin' ? 'суперадмин' : 'пользователь';
}

export type Tone = 'ok' | 'signal' | 'muted';

export function notificationStatus(n: AppNotification): {label: string; tone: Tone} {
  if (n.read_at) {
    return {label: 'прочитано', tone: 'ok'};
  }
  if (n.delivered_at) {
    return {label: 'доставлено', tone: 'muted'};
  }
  if (n.push_sent_at) {
    return {label: 'push отправлен', tone: 'muted'};
  }
  if (n.email_sent_at) {
    return {label: 'на почте', tone: 'muted'};
  }
  return {label: 'создано', tone: 'muted'};
}

/** Размер: «512 Б», «12,3 КБ», «5,43 МБ», «1,25 ГБ». Ноль и мусор - «0 МБ». */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 МБ';
  }
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let value = bytes;
  let index = 0;
  while (value >= 1023.5 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  if (index === 0) {
    return `${Math.round(value)} Б`;
  }
  const digits = value < 10 ? 2 : value < 100 ? 1 : 0;
  return `${value.toFixed(digits).replace('.', ',')} ${units[index]}`;
}

/** Давность: «только что», «5 мин назад», «3 ч назад»; старше суток - дата; нет времени - «никогда». */
export function formatAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) {
    return 'никогда';
  }
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) {
    return '—';
  }
  const seconds = Math.max(0, Math.round((now - ms) / 1000));
  if (seconds < 60) {
    return 'только что';
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} мин назад`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} ч назад` : formatDate(iso);
}

/** День из «2026-11-24» в «24.11». */
export function formatDay(day: string): string {
  const match = /^\d{4}-(\d\d)-(\d\d)$/.exec(day);
  return match ? `${match[2]}.${match[1]}` : day;
}

/** Почему ключа больше нет: коды из базы людям не показываем. */
export function removedReasonLabel(reason: string | null | undefined): string {
  switch (reason) {
    case 'revoked_in_app':
      return 'отозван в приложении';
    case 'removed_from_file':
      return 'убран из файла пользователей';
    case 'revoked_in_db':
      return 'отозван в базе';
    case 'replaced':
      return 'заменён новым ключом';
    case 'subscription_changed':
      return 'срок подписки';
    default:
      return reason ?? '';
  }
}

/** Время суток с секундами: 14:05:09. */
export function formatClock(ms: number): string {
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Длительность: «3,4 с», «45 с», «2 мин 5 с». */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 10) {
    return `${(Math.round(seconds * 10) / 10).toString().replace('.', ',')} с`;
  }
  const whole = Math.round(seconds);
  if (whole < 60) {
    return `${whole} с`;
  }
  return `${Math.floor(whole / 60)} мин ${whole % 60} с`;
}

/** «31.01.2027» -> «2027-01-31»; не дата, такого дня нет или он уже прошёл - null. */
export function parseDay(text: string, now: Date = new Date()): string | null {
  const m = /^\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*$/.exec(text);
  if (!m) {
    return null;
  }
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d, 23, 59, 59);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d || date.getTime() <= now.getTime()) {
    return null;
  }
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
