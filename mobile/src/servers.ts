import type {Cell, CellUser, SpawnState, SpawnStatus} from './api';

export const TIMEWEB_TOKENS_URL = 'https://timeweb.cloud/my/api-keys';
export const SPAWN_POLL_MS = 5000;
/** Сколько пользователей показывать в списке переноса за раз (остальных находят поиском). */
export const MOVE_LIST_MAX = 40;
/** Порог «отвалившегося» в часах: как у vampn (по умолчанию 1, больше 30 суток не бывает). */
export const HOURS_DEFAULT = 1;
export const HOURS_MAX = 720;

/** Имя кабинета: как проверяет сервер (латиница в нижнем регистре, цифры, _ и -, до 24 знаков, с буквы или цифры). */
export function validAccountName(name: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,23}$/.test(name) && name !== 'main' && name !== 'spare';
}

/** Подпись ячейки (vampn cellname): латиница, цифры, _ . -, до 32 знаков, не с дефиса. */
export function validCellName(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,32}$/.test(name) && !name.startsWith('-');
}

/** Любую ячейку, и первую тоже, можно переименовать и убрать насовсем: первая - обычная ячейка. */
export function cellCanRename(cell: Pick<Cell, 'cell'>): boolean {
  return cell.cell >= 1;
}

/** Что будет, если убрать ячейку: для окна подтверждения. */
export function removeWarning(cell: Pick<Cell, 'ip' | 'users'>): string {
  const people =
    cell.users > 0
      ? `Её люди (${cell.users}) сами переедут в самую свободную живую ячейку: ключ этой ячейки у них уже есть, он станет основным и уйдёт на почту, приложение получит новый список само.`
      : 'Людей в ней нет.';
  const server = cell.ip
    ? `Сервер ${cell.ip} у хостинга удалится, архив данных останется на homeserv.`
    : 'Сервера у хостинга у неё уже нет, архив данных останется на homeserv.';
  return `${people} ${server} Если переехать некуда, ячейка не уберётся.`;
}

/** Токен API Timeweb - длинная строка из букв, цифр и . _ -; пробелы по краям (при вставке) не считаются. */
export function validTimewebToken(token: string): boolean {
  return /^[A-Za-z0-9._-]{20,4096}$/.test(token.trim());
}

/** Ключ API OneDash: строка без пробелов (буквы, цифры и . _ - : = + /). */
export function validOneDashToken(token: string): boolean {
  return /^[A-Za-z0-9._:=+/-]{16,4096}$/.test(token.trim());
}

/** Хостинг, у которого можно завести кабинет; какой это хостинг, vampn понимает по самому ключу. */
export type Provider = {
  id: string;
  title: string;
  /** Где человек создаёт токен API. */
  tokensUrl: string;
  /** Что сказать человеку про токен этого хостинга. */
  tokenHelp: string;
  validToken: (token: string) => boolean;
};

export const PROVIDERS: Provider[] = [
  {
    id: 'timeweb',
    title: 'Timeweb',
    tokensUrl: TIMEWEB_TOKENS_URL,
    tokenHelp:
      'В Timeweb откройте «API и Terraform», создайте токен (права на серверы и ключи ssh; чтобы приложение могло и удалять серверы, отметьте право на удаление), скопируйте его и вставьте ниже. Логин и пароль Timeweb приложению не нужны: их оно не спрашивает и нигде не хранит.',
    validToken: validTimewebToken,
  },
  {
    id: 'onedash',
    title: 'OneDash',
    tokensUrl: 'https://rdp-onedash.ru/account#api',
    tokenHelp:
      'В кабинете OneDash откройте «API ключи», создайте ключ и впишите в его белый список IP homeserv 195.170.195.92: без этого аренда, продление и удаление серверов не работают. Скопируйте ключ и вставьте ниже. С этим кабинетом vampn сам продлевает свои серверы за 2 дня до конца, перезагружает и удаляет мёртвые, а когда живых серверов меньше двух - арендует новый (деньги - только с баланса OneDash).',
    validToken: validOneDashToken,
  },
];

/** Хостинг кабинета (сервер присылает его название); старый сервер не присылает - тогда это Timeweb. */
export function providerName(account: {provider?: string}): string {
  return account.provider || PROVIDERS[0].title;
}

export function spawnBusy(state: SpawnState | undefined): boolean {
  return state === 'queued' || state === 'running';
}

export function cellTone(state: string): 'ok' | 'signal' | 'muted' {
  if (state === 'активна') {
    return 'ok';
  }
  if (state === 'ошибка') {
    return 'signal';
  }
  return 'muted';
}

/** Сколько ещё влезет в ячейку (клиентов). */
export function cellFree(cell: Pick<Cell, 'users' | 'limit'>): number {
  return Math.max(0, cell.limit - cell.users);
}

/** Можно ли перевести ботов на эту ячейку: она готова и боты там ещё не ходят. */
export function botsCanMove(cell: Pick<Cell, 'state' | 'bots'>): boolean {
  return cell.state === 'активна' && !cell.bots;
}

export function botsWarning(cell: Pick<Cell, 'name' | 'ip'>): string {
  return `Боты (Telegram) на homeserv начнут выходить в Telegram через сервер ячейки «${cell.name}»${cell.ip ? ` (${cell.ip})` : ''}. Если Telegram через неё не ответит, всё вернётся как было.`;
}

export function swapWarning(cell: Pick<Cell, 'name' | 'ip' | 'users'>): string {
  return (
    `У хостинга (кабинет по умолчанию) будет арендован новый сервер (платно), ячейка «${cell.name}» переедет на него с тем же номером и сетью. ` +
    `Её пользователям (сейчас ${cell.users}) на почту уйдут новые ключи. Старый сервер${cell.ip ? ` ${cell.ip}` : ''} удалится после того, как новый заработает. ` +
    'Если новый не заработает, останется старый, ничего не потеряется. Займёт несколько минут.'
  );
}

export function spawnTitle(status: SpawnStatus | null): string {
  switch (status?.state) {
    case 'queued':
      return 'Аренда поставлена в очередь';
    case 'running':
      return `Идёт развёртывание: ${status.detail || 'подготовка'}`;
    case 'done':
      return `Готово: ${status.detail}`;
    case 'failed':
      return `Не удалось: ${status.detail}`;
    default:
      return '';
  }
}

/** Ячейка принимает людей и новые ключи: она готова к работе. */
export function cellActive(cell: Pick<Cell, 'state'>): boolean {
  return cell.state === 'активна';
}

/** Можно ли положить в ячейку нового пользователя или перенести туда людей; если нельзя - короткая причина для списка. */
export function cellChoice(cell: Pick<Cell, 'state' | 'users' | 'limit'>): {ok: boolean; reason: string} {
  if (!cellActive(cell)) {
    return {ok: false, reason: cell.state || 'не готова'};
  }
  if (cellFree(cell) <= 0) {
    return {ok: false, reason: 'нет места'};
  }
  return {ok: true, reason: ''};
}

/** Номер первой ячейки, которую можно выбрать (строкой, как в списке выбора), или пустая строка. */
export function firstChoosable(cells: Pick<Cell, 'cell' | 'state' | 'users' | 'limit'>[]): string {
  const c = cells.find(x => cellChoice(x).ok);
  return c ? String(c.cell) : '';
}

/** Продолжить развёртывание можно у ячейки 2 и выше, пока она не стала рабочей. */
export function cellCanResume(cell: Pick<Cell, 'cell' | 'state'>): boolean {
  return cell.cell >= 2 && !cellActive(cell);
}

/** Ключ почты нужен ячейкам 2 и выше (у первой письма уходят прямо с homeserv). */
export function cellCanMailKey(cell: Pick<Cell, 'cell'>): boolean {
  return cell.cell >= 2;
}

/** IPv4 для усыновления: четыре числа 0-255 без лишних нулей, адрес из интернета (не частный, не петля, не служебный). */
export function validPublicIp(text: string): boolean {
  const ip = text.trim();
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) {
    return false;
  }
  const p = m.slice(1).map(Number);
  if (p.some((n, i) => n > 255 || String(n) !== m[i + 1])) {
    return false;
  }
  const [a, b] = p;
  if (a === 0 || a === 10 || a === 127 || a >= 224) {
    return false;
  }
  if ((a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127)) {
    return false;
  }
  return true;
}

/** Порог в часах из поля ввода: пусто - по умолчанию у vampn (undefined), число 1-720 - оно, иначе ошибка. */
export function parseHours(text: string): {ok: true; hours?: number} | {ok: false} {
  const t = text.trim();
  if (!t) {
    return {ok: true};
  }
  if (!/^[0-9]{1,3}$/.test(t) || Number(t) < 1 || Number(t) > HOURS_MAX) {
    return {ok: false};
  }
  return {ok: true, hours: Number(t)};
}

/** Кого показывать в списке переноса: по имени или почте, не больше MOVE_LIST_MAX; «из» - ячейка, куда переносят (там людей не показываем). */
export function moveCandidates(users: CellUser[], query: string, target: number | null): {shown: CellUser[]; total: number} {
  const q = query.trim().toLowerCase();
  const all = users.filter(u => u.cell !== target && (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)));
  return {shown: all.slice(0, MOVE_LIST_MAX), total: all.length};
}

export function moveWarning(names: string[], cell: Pick<Cell, 'name' | 'cell'>): string {
  const who = names.length === 1 ? `Пользователь ${names[0]}` : `Пользователи (${names.length}): ${names.slice(0, 5).join(', ')}${names.length > 5 ? ' и другие' : ''}`;
  return `${who} переедет в ячейку «${cell.name}». Новый ключ уйдёт на почту, старый перестанет работать.`;
}

export function adoptWarning(ip: string, rescue: boolean, hours?: number): string {
  return (
    `Сервер ${ip} станет ячейкой. ` +
    (rescue
      ? `Пользователи, которые не подключались больше ${hours ?? HOURS_DEFAULT} ч, переедут в неё и получат новые ключи на почту. `
      : 'Людей в неё никто не переносит. ') +
    'Сервер должен быть уже подготовлен командой vampn init, а у homeserv должен быть к нему доступ.'
  );
}
