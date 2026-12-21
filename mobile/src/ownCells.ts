import type {OwnCell, OwnCellRequest} from './api';
import {validPublicIp} from './servers';

/** Своя ячейка: правила без экрана (для проверок). */

function when(unix: number): string {
  const d = new Date(unix * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Состояние ячейки для владельца: пул, связь, срок дисквалификации. */
export function ownCellState(c: OwnCell): {text: string; warning: boolean} {
  const parts: string[] = [];
  if (c.pool) {
    parts.push('в общем пуле: через неё ходят и другие люди vampn');
  } else if (c.nopool) {
    parts.push(`только для вас: ${c.nopool}`);
  } else if (c.pool_at) {
    parts.push(`пока только для вас; в общий пул - ${when(c.pool_at)}, если до этого не будет обрывов`);
  } else {
    parts.push('только для вас');
  }
  if (c.fails_min > 0) {
    parts.push(`нет связи ${c.fails_min} мин`);
  }
  if (c.disqualify_at) {
    parts.push(`если связь не вернётся, ${when(c.disqualify_at)} ячейка будет убрана из системы, её ключи перестанут работать`);
  }
  return {text: parts.join(' · '), warning: c.fails_min > 0 || !!c.disqualify_at};
}

export function ownRequestText(r: OwnCellRequest): {text: string; failed: boolean} {
  switch (r.state) {
    case 'running':
      return {text: r.text || 'разбирается', failed: false};
    case 'ok':
      return {text: `готово: ${r.text}`, failed: false};
    case 'refused':
      return {text: `не взят: ${r.text}`, failed: true};
    case 'failed':
      return {text: `не вышло: ${r.text}`, failed: true};
    default:
      return {text: 'ждёт разбора', failed: false};
  }
}

export type OwnCellForm = {ip: string; port: string; login: string; auth: 'password' | 'key'; password: string; key: string; accept: boolean};

/** Ошибка заполнения или null: адрес из интернета, порт, пароль или ключ, принятое условие. */
export function ownCellProblem(f: OwnCellForm): string | null {
  if (!validPublicIp(f.ip)) {
    return 'Нужен IPv4 сервера из интернета, например 203.0.113.9.';
  }
  const port = Number(f.port.trim() || '22');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return 'Порт ssh: число от 1 до 65535.';
  }
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(f.login.trim() || 'root')) {
    return 'Логин ssh: латиница, цифры, _ и -.';
  }
  if (f.auth === 'password' && !f.password) {
    return 'Впишите пароль или выберите вход по ключу.';
  }
  if (f.auth === 'key' && !/PRIVATE KEY/.test(f.key)) {
    return 'Нужен приватный ключ ssh целиком (текст от -----BEGIN … PRIVATE KEY-----), не .pub.';
  }
  if (!f.accept) {
    return 'Без согласия с условием сервер не подключить.';
  }
  return null;
}
