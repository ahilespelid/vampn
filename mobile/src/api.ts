import {openEventStream} from './sse';
import type {StreamEnd, StreamHandle} from './sse';

export const DEFAULT_API_URL = 'https://vamp.new.litewms.ru';

/** Состояние связи с сервером по итогам последнего запроса. */
export type LinkState = 'ok' | 'network' | 'timeout';
export const NETWORK_MESSAGE = 'Нет связи с сервером';
export const TIMEOUT_MESSAGE = 'Сервер не отвечает';

export type Role = 'admin' | 'user';
/** Подписка ключа: admin и exempt не платят никогда, active - оплачено, unpaid - ключ работает, но не оплачен,
 * pending - почта подтверждена, ждём чек, suspended - ключ отключён (чек не подтвердился или срок прошёл). */
/** free - один бесплатный ключ, который человек получил при регистрации; ещё ключи - с подпиской. */
export type SubscriptionState = 'admin' | 'exempt' | 'active' | 'free' | 'unpaid' | 'pending' | 'suspended' | 'paused';
export type Subscription = {state: SubscriptionState; paid_until: string | null; exempt: boolean};
/** profile - имя ключа, как его видит человек: «ячейка-пользователь» (vampn1-anna), так же называется профиль в AmneziaVPN;
 * пока ячейка неизвестна (ключ только что выпущен) - нет, показывается name. */
export type Account = {name: string; profile?: string | null; /** Имя, которое ключу дал человек. */ label?: string | null; role: Role; subscription?: Subscription};
export type Plan = {months: number; per_month: number; total: number};
export type OrderStatus = 'created' | 'receipt_uploaded' | 'verified' | 'rejected' | 'cancelled';
/** Как платить: transfer - перевод по карте или СБП, alipay - перевод на Alipay из Т-Банка или Сбера. */
export type PayKind = 'transfer' | 'alipay';
export type Requisites = {
  kind?: PayKind;
  bank: string | null;
  holder: string | null;
  card: string | null;
  phone: string | null;
  /** Alipay: телефон с кодом страны, почта или ID получателя. */
  alipay?: string | null;
};
export type Order = {
  id: number;
  account: string | null;
  months: number;
  amount: number;
  status: OrderStatus;
  requisites: Requisites;
  receipt: boolean;
  created_at: string | null;
  receipt_at: string | null;
  period_from: string | null;
  period_until: string | null;
  checked_at: string | null;
  reject_reason: string | null;
  /** только у админа */
  email?: string;
  checked_by?: string | null;
  account_state?: SubscriptionState | null;
};
export type PaymentMethod = {
  id: number;
  kind?: PayKind;
  alipay_account?: string | null;
  bank: string;
  holder_name: string;
  card_number: string | null;
  sbp_phone: string | null;
  active: boolean;
  last_used_at: string | null;
};
export type PaymentMethodInput = {
  kind?: PayKind;
  bank?: string;
  holder_name?: string;
  card_number?: string | null;
  sbp_phone?: string | null;
  alipay_account?: string | null;
  active?: boolean;
};
export type ReceiptResult = {order: Order; note: string; user: SessionUser};

/** Ключ, который мне передал друг: им можно только пользоваться (туннель и статистика). */
export type IncomingKey = {
  id: number;
  status: 'offered' | 'accepted';
  name: string | null;
  profile?: string | null;
  owner_email: string;
  /** Ключ работает у владельца (не отключён за неоплату). */
  active: boolean;
  created_at: string | null;
  accepted_at: string | null;
  /** Как передан: по почте, QR-кодом или файлом .vampn (старый сервер не присылает). */
  via?: 'email' | 'qr' | 'file';
  /** Закреплён у меня (наверху списка) и моя подпись к нему - видны только мне. */
  pinned?: boolean;
  label?: string | null;
  /** Вид устройства, который выбрал я, и модель, на которой vampn включал этот ключ. */
  kind?: string | null;
  device?: string | null;
};
export type SessionUser = {
  email: string;
  role: Role;
  accounts: Account[];
  /** Чужой ключ, которым человек пользуется сейчас (переданный другом); первый из shared_keys - для старых версий. */
  shared_key?: IncomingKey | null;
  /** Все принятые от других ключи: их сколько угодно (старый сервер не присылает - тогда только shared_key). */
  shared_keys?: IncomingKey[];
  /** Сколько ключей предложили и ещё не приняты. */
  offers?: number;
  /** Мои ключи, которые сейчас у друзей: их не включаю сам. */
  lent?: string[];
};

/**
 * Передача моего ключа другу. via: email - по почте, qr - QR-кодом (10 минут), file - файлом .vampn (7 дней);
 * expires_at - до какого момента действует код QR или файла.
 */
export type KeyShare = {
  id: number;
  status: 'offered' | 'accepted';
  via: 'email' | 'qr' | 'file';
  to_email: string | null;
  created_at: string | null;
  accepted_at: string | null;
  expires_at: string | null;
};
/** Мой ключ: действующий (in_pool) или в истории (заменён, отозван). */
export type MyKey = {
  name: string;
  profile?: string | null;
  active: boolean;
  in_pool: boolean;
  state: SubscriptionState;
  created_at: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  share: KeyShare | null;
  /** Закреплён наверху списка и моя подпись (старый сервер не присылает). */
  pinned?: boolean;
  label?: string | null;
  /** Вид устройства, который выбрал человек, и модель, на которой vampn включал этот ключ (старый сервер не присылает). */
  kind?: string | null;
  device?: string | null;
  device_at?: string | null;
  /** Ключ своей ячейки человека (её номер): в счёт трёх не идёт. Старый сервер не присылает. */
  own_cell?: number | null;
};
/** Своя ячейка человека: его сервер в системе vampn (до 30 своих ключей, в общий пул - после суток без обрывов). */
export type OwnCell = {
  cell: number;
  name: string | null;
  ip: string | null;
  owner: string | null;
  pool: boolean;
  /** почему ячейка не пойдёт в общий пул (например, выход в России); пусто - может пойти */
  nopool: string | null;
  state: string | null;
  fails_min: number;
  /** когда ячейка пойдёт в пул, если не будет обрывов (unix, с) */
  pool_at: number | null;
  /** когда ячейку уберут из системы, если связь не вернётся (unix, с) */
  disqualify_at: number | null;
  keys: number;
  keys_max: number;
  key_names?: string[];
  hoster?: string | null;
};
/** Заявка на свою ячейку и ход разбора: queued (ждёт), running, ok, refused (не взят), failed. */
export type OwnCellRequest = {ip: string; state: string; text: string; at: string | null; created_at: string | null};
export type OwnCells = {cells: OwnCell[]; requests: OwnCellRequest[]; keys_max: number; terms: {version: string; text: string}};
/** Ключ закреплён за ячейкой: ходит только через неё (лежит - временно через живую, ожила - обратно). */
export type KeyPin = {name: string; pinned: number; current: number | null};
/**
 * Файл ключа .vampn: кто откроет его в vampn (или на сайте), тот получит ключ - один раз, пока не истёк срок.
 * Внутри нет настроек туннеля: только одноразовый код передачи и адрес сервера.
 */
export type VampnFile = {
  format: 'vampn-key';
  version: number;
  name: string;
  profile: string | null;
  from: string;
  server: string;
  code: string;
  expires_at: string | null;
};
/** Последний выпуск приложения (автообновление); version null - выпусков ещё нет. */
export type AppRelease = {
  platform: string;
  version: string | null;
  tag?: string;
  file?: string;
  size?: number;
  sha256?: string;
  url?: string;
  notes?: string;
  published_at?: string | null;
};
/** limit: сколько ключей можно держать (null - без ограничения, у суперадмина). */
export type MyKeys = {limit: number | null; count: number; keys: MyKey[]; incoming: IncomingKey[]};
export type LoginResult = {token: string; expires_at: string; user: SessionUser};

/** Письмо с кодом ушло; resend_in - через сколько секунд можно попросить ещё раз (старый сервер не присылает). */
export type CodeSent = {ok: boolean; resend_in?: number};

/** Пароль верный, но это суперадмин: код ушёл на почту, вход нужно повторить с ним. */
export type CodeRequired = {code_required: true; resend_in: number};

type Device = {platform: 'android' | 'ios'; name?: string; push_token?: string};

export type KeyRecord = {
  id: number;
  user_name: string;
  key_name: string;
  reason: 'created' | 'reissued' | 'resent' | string;
  issued_by: string | null;
  issued_at: string;
};

export type AppNotification = {
  id: number;
  user_name: string;
  key_id: number | null;
  kind: 'key' | 'alert' | 'info' | string;
  title: string;
  email_sent_at: string | null;
  push_sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  created_at: string;
};

/** Тот же ключ на одном сервере (ячейке): у каждого человека ключ есть в каждой ячейке, основная - его. */
/** name - подпись ячейки (vampn cellname), country - страна сервера (NL); у старого сервера их нет. */
export type KeyConf = {cell: number; ip: string | null; primary: boolean; name?: string | null; country?: string | null; conf: string};

/**
 * Ключ пользователя: link - строка vpn:// (в приложении называется «ключ (токен)»), conf - для QR,
 * confs - тот же ключ во всех живых ячейках (основная первой): по ним встроенный туннель переключается сам.
 */
export type KeyToken = {name: string; link: string | null; conf?: string | null; confs?: KeyConf[]};

export type ManagedUser = {
  id: number;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  revoked_at: string | null;
  revoked_reason: string | null;
  created_at: string;
  subscription_exempt?: boolean;
  paid_until?: string | null;
  subscription?: Subscription;
};

export type UserPatch = {
  email?: string;
  role?: Role;
  active?: boolean;
  subscription_exempt?: boolean;
  extend_months?: number;
  paid_until?: string | null;
  cancel_subscription?: boolean;
};

export type UserEvent = {
  id: number;
  name: string;
  event: string;
  old_value: string | null;
  new_value: string | null;
  source: string;
  created_at: string;
};

/** Ячейка = отдельный VPN-сервер (до ~1000 клиентов). state - слово от vampn: «активна», «создаётся», «ошибка». */
export type Cell = {
  cell: number;
  name: string;
  ip: string | null;
  users: number;
  limit: number;
  handshake: string | null;
  state: string;
  /** Через эту ячейку боты (Telegram) homeserv выходят в Telegram. */
  bots: boolean;
};

/** Одна проверка ячейки: ok - да/нет, null - для сведения (на итог не влияет). */
export type CellCheck = {id: 'cell' | 'address' | 'tunnel' | 'vpn' | 'users' | 'script'; label: string; ok: boolean | null; text: string};

/** Итог vampn celltest: адрес сервера, туннель homeserv, сам VPN через временный ключ, люди на связи, скрипт. */
export type CellTest = {
  cell: number;
  name: string | null;
  ip: string | null;
  ok: boolean;
  ts: number | null;
  checks: CellCheck[];
  exit_ip: string | null;
  handshake_s: number | null;
  page_ms: number | null;
  users: {total: number; online: number; day: number};
};

/** Кабинет хостинга (Timeweb или OneDash). Ключ в приложение не возвращается никогда. */
export type HostingAccount = {
  name: string;
  /** Хостинг кабинета («Timeweb», «OneDash»); старый сервер его не присылает - тогда Timeweb. */
  provider?: string;
  status: 'ok' | 'denied' | 'none' | string;
  balance: number | null;
  currency: string | null;
  default: boolean;
  message: string | null;
};

/** Пользователь и ячейка, в которой он живёт (vampn list на homeserv). */
export type CellUser = {
  name: string;
  cell: number;
  ip: string | null;
  email: string;
  /** Последнее подключение как его написал vampn или причина, почему его нет. */
  last: string | null;
};

export type SpawnState = 'queued' | 'running' | 'done' | 'failed' | 'none';
export type SpawnStatus = {state: SpawnState; detail: string; log: string[]};

export type StatPoint = {ts: string; value: number};

/**
 * Статистика одного ключа. «down» - скачано (отправлено клиенту), «up» - отдано (принято от клиента), байты.
 * Учёт идёт с первого запуска сборщика на сервере: что было раньше, неизвестно.
 */
export type KeyStats = {
  name: string;
  profile?: string | null;
  role: Role | null;
  /** null: такого пользователя в базе нет, ключ известен только по статистике. */
  active: boolean | null;
  added_at: string | null;
  removed_at: string | null;
  removed_reason: string | null;
  tracked_since: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
  online: boolean;
  connections: number;
  up_total: number;
  down_total: number;
  up_24h: number;
  down_24h: number;
  up_7d: number;
  down_7d: number;
  up_30d: number;
  down_30d: number;
  last_client_ip: string | null;
  last_server: string | null;
  last_server_ip: string | null;
};

export type KeyStatsTotals = Pick<
  KeyStats,
  'connections' | 'up_total' | 'down_total' | 'up_24h' | 'down_24h' | 'up_7d' | 'down_7d' | 'up_30d' | 'down_30d'
> & {keys: number; online: number};

export type KeyStatsList = {generated_at: string; keys: KeyStats[]; totals: KeyStatsTotals};

/** connect - подключение, client_ip - сменился IP клиента, server_ip - сменился IP сервера, server_switch - переключили сервер. */
export type KeyEvent = {
  at: string;
  kind: 'connect' | 'client_ip' | 'server_ip' | 'server_switch' | string;
  /** null: событие всего сервера, касается всех ключей. */
  key: string | null;
  old: string | null;
  new: string | null;
  server: string | null;
  server_ip: string | null;
};

export type KeyDay = {day: string; up: number; down: number};
export type KeyClientIp = {ip: string; connects: number; last_at: string | null};
export type KeyIssue = {at: string; reason: 'created' | 'reissued' | 'resent' | string};

export type KeyStatsDetail = KeyStats & {days: KeyDay[]; client_ips: KeyClientIp[]; events: KeyEvent[]; issued: KeyIssue[]};

/** Просьба пользователей по ячейке: сменить IP, аварийный сервер, перезагрузка (обычные пользователи сервер не трогают). */
/** Эпиграф для экрана «Сервис» (пишет суперадмин в веб-админке). lines: '' - разрыв строфы. */
export type Epigraph = {title: string; author: string; lines: string[]; updated_at: string | null};

export type VoteAction = 'rotate' | 'emergency' | 'reboot';
export type VoteStatus = 'open' | 'alerted' | 'approved' | 'rejected' | 'expired';
export type Vote = {
  id: number;
  action: VoteAction;
  title: string;
  cell: number;
  status: VoteStatus;
  presses: number;
  voters: number;
  /** Активных на ячейке за сутки (база процента). */
  active: number;
  percent: number;
  alert_percent: number;
  window_minutes: number;
  my_presses: number;
  opened_at: string | null;
  last_press_at: string | null;
  alerted_at: string | null;
  decided_at: string | null;
  decision_note: string | null;
  job_id: number | null;
  voters_list?: {email: string; key: string | null; presses: number; first_at: string | null; last_at: string | null}[];
};
/** Ответ на нажатие «сменить IP / перезагрузить / аварийный»: у суперадмина - вывод команды, у остальных ещё и голос. */
export type ControlResult = {text: string; vote?: Vote};

export type TestService = {id: string; title: string; hosts: string[]; url: string | null};
export type TestVerdict = 'ok' | 'slow' | 'unstable' | 'down';
export type VpnTestInput = {
  key?: string | null;
  platform: 'android' | 'ios';
  app_version?: string | null;
  device?: string | null;
  tunnel_on: boolean;
  target_kind: 'app' | 'service';
  target: string;
  target_label?: string | null;
  started_at?: string | null;
  duration_ms?: number | null;
  ping_avg_ms?: number | null;
  ping_min_ms?: number | null;
  ping_max_ms?: number | null;
  jitter_ms?: number | null;
  loss_pct?: number | null;
  down_kbps?: number | null;
  up_kbps?: number | null;
  verdict?: TestVerdict | null;
  details?: Record<string, unknown> | null;
  note?: string | null;
};
export type VpnTestResult = VpnTestInput & {id: number; cell: number | null; created_at: string; email?: string};

export type JobStatus = 'preparing' | 'queued' | 'running' | 'done' | 'failed' | 'expired';
export type Job = {
  id: number;
  sub: string;
  arg: string;
  cell: number | null;
  status: JobStatus;
  exit_code: number | null;
  source: 'app' | 'admin' | 'vote' | 'system';
  requested_by: string | null;
  vote_id: number | null;
  created_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  output?: string | null;
  error?: string | null;
};

export class ApiError extends Error {
  status: number;
  code: string;
  extra: Record<string, unknown>;

  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }

  get retryAfter(): number | undefined {
    const value = this.extra.retry_after;
    return typeof value === 'number' ? value : undefined;
  }

  get attemptsLeft(): number | undefined {
    const value = this.extra.attempts_left;
    return typeof value === 'number' ? value : undefined;
  }
}

/** Приводит введённый адрес к виду https://host[:port][/path] или возвращает null. */
export function normalizeBaseUrl(raw: string): string | null {
  let value = raw.trim();
  if (!value) {
    return null;
  }
  if (!/^https?:\/\//i.test(value)) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
      return null; // другая схема (ftp:// и т. п.)
    }
    value = `https://${value}`;
  }
  value = value.replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/i.test(value)) {
    return null;
  }
  return value;
}

type Options = {
  baseUrl: string;
  getToken: () => string | null;
  onUnauthorized?: () => void;
  /** Сервер ответил 402: для ключа нужна подписка - приложение открывает окно оплаты. */
  onPaymentRequired?: (account: string) => void;
  /** Вызывается после каждого запроса: ответ получен (даже с ошибкой) или связи нет. */
  onLink?: (state: LinkState) => void;
  /** Журнал обмена: вызывается в начале и в конце запросов, помеченных командой. */
  onTrace?: (event: TraceEvent) => void;
  fetchImpl?: typeof fetch;
  xhrFactory?: () => XMLHttpRequest;
};

export type NotificationStreamHandlers = {
  onOpen?: () => void;
  onEvent: (event: string) => void;
  onEnd: (end: StreamEnd) => void;
};

/** Запись об обмене с сервером для журнала на экране: что ушло и что сервер ответил. */
export type TraceEvent =
  | {phase: 'start'; id: number; at: number; method: string; path: string; body?: string; command: string}
  | {phase: 'end'; id: number; ms: number; ok: boolean; status: number; response: string};

type RequestOptions = {
  body?: unknown;
  auth?: boolean;
  timeoutMs?: number;
  /** Команда vampn, которую сервер запустит по этому запросу. Только такие запросы попадают в журнал на экране. */
  command?: string;
  /** Токен для этого запроса вместо текущего (выход: сессия в телефоне уже закрыта, сервер узнаёт о ней в фоне). */
  bearer?: string;
};

let traceCounter = 0;
const TRACE_MAX_RESPONSE = 4000;

const DEFAULT_TIMEOUT_MS = 20000;
/** Первый вход: сервер сразу заводит бесплатный ключ, обычно это секунд десять. */
const FIRST_KEY_TIMEOUT_MS = 90000;
const CONTROL_TIMEOUT_MS = 440000; // сервер ждёт команду до 420 с
const CELL_TIMEOUT_MS = 330000; // действия над ячейками: сервер ждёт их до 300 с
const CELL_DELETE_TIMEOUT_MS = 630000; // убрать ячейку: сервер ждёт до 600 с (люди переезжают, ключи уходят на почту)
const CELL_TEST_TIMEOUT_MS = 180000; // проверка ячейки: сервер ждёт до 150 с

export class ApiClient {
  private baseUrl: string;
  private getToken: () => string | null;
  private onUnauthorized?: () => void;
  private onPaymentRequired?: (account: string) => void;
  private onLink?: (state: LinkState) => void;
  private onTrace?: (event: TraceEvent) => void;
  private fetchImpl?: typeof fetch;
  private xhrFactory?: () => XMLHttpRequest;

  constructor(options: Options) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.getToken = options.getToken;
    this.onUnauthorized = options.onUnauthorized;
    this.onPaymentRequired = options.onPaymentRequired;
    this.onLink = options.onLink;
    this.onTrace = options.onTrace;
    this.fetchImpl = options.fetchImpl;
    this.xhrFactory = options.xhrFactory;
  }

  private async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const auth = options.auth !== false;
    const headers: Record<string, string> = {Accept: 'application/json'};
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (options.bearer) {
      headers.Authorization = `Bearer ${options.bearer}`;
    } else if (auth) {
      const token = this.getToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }

    const started = Date.now();
    const traceId = options.command ? ++traceCounter : 0;
    if (traceId) {
      this.onTrace?.({
        phase: 'start',
        id: traceId,
        at: started,
        method,
        path,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        command: options.command ?? '',
      });
    }
    const finish = (ok: boolean, status: number, shown: string) => {
      if (traceId) {
        this.onTrace?.({phase: 'end', id: traceId, ms: Date.now() - started, ok, status, response: shown.slice(0, TRACE_MAX_RESPONSE)});
      }
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    let response: Response;
    try {
      const doFetch = this.fetchImpl ?? ((input, init) => fetch(input, init));
      response = await doFetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      });
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      finish(false, 0, aborted ? 'Нет ответа: время ожидания вышло.' : 'Нет ответа: связь оборвалась.');
      this.onLink?.(aborted ? 'timeout' : 'network');
      throw new ApiError(
        0,
        aborted ? 'timeout' : 'network',
        aborted ? TIMEOUT_MESSAGE : NETWORK_MESSAGE,
      );
    } finally {
      clearTimeout(timer);
    }

    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      finish(false, response.status, 'Нет ответа: связь оборвалась на середине ответа.');
      throw error;
    }
    let data: Record<string, unknown> | null = null;
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      data = null;
    }
    // Шлюз (Caddy) отвечает 502–504, когда сам API не работает: для человека это «сервер не отвечает».
    // Тот же код с нашей ошибкой внутри - API на связи, не вышла одна команда: плашку не показываем.
    const gateway = response.status >= 502 && response.status <= 504 && typeof data?.error !== 'string';
    this.onLink?.(gateway ? 'timeout' : 'ok');
    // В журнал идёт то, что вывела команда на сервере (поле text), а при ошибке тело ответа как есть.
    finish(response.ok, response.status, data && typeof data.text === 'string' ? data.text : text);

    if (!response.ok) {
      const extra = {...(data ?? {})};
      const header = response.headers?.get?.('Retry-After');
      if (header && extra.retry_after === undefined && Number.isFinite(Number(header))) {
        extra.retry_after = Number(header);
      }
      const validation = Array.isArray(extra.detail);
      const code = typeof extra.error === 'string' ? extra.error : validation ? 'validation' : `http_${response.status}`;
      const message =
        typeof extra.message === 'string'
          ? extra.message
          : validation
          ? 'Неверные данные'
          : gateway
          ? TIMEOUT_MESSAGE
          : `Ошибка ${response.status}`;
      if (response.status === 402 && code === 'subscription_required') {
        this.onPaymentRequired?.(typeof extra.name === 'string' ? extra.name : '');
      }
      if (response.status === 401 && auth && !options.bearer && code === 'unauthorized') {
        this.onUnauthorized?.();
      }
      throw new ApiError(response.status, code, message, extra);
    }

    if (data === null && text) {
      throw new ApiError(response.status, 'bad_response', 'Сервер вернул непонятный ответ');
    }
    return (data ?? {}) as T;
  }

  health() {
    return this.request<{ok: boolean}>('GET', '/health', {auth: false, timeoutMs: 8000});
  }

  requestCode(email: string) {
    return this.request<CodeSent>('POST', '/v1/auth/request', {auth: false, body: {email}});
  }

  /** Вход по коду. password - новый пароль этой почты («Забыли пароль?»). */
  verify(email: string, code: string, device?: Device, password?: string) {
    return this.request<LoginResult>('POST', '/v1/auth/verify', {auth: false, body: {email, code, device, password}, timeoutMs: FIRST_KEY_TIMEOUT_MS});
  }

  /** Вход по паролю; code - второй шаг суперадмина. */
  login(email: string, password: string, device?: Device, code?: string) {
    return this.request<LoginResult | CodeRequired>('POST', '/v1/auth/login', {auth: false, body: {email, password, device, code}, timeoutMs: FIRST_KEY_TIMEOUT_MS});
  }

  // ---------- подписка ----------
  plans() {
    return this.request<{plans: Plan[]; currency: string; methods?: PayKind[]}>('GET', '/v1/plans', {auth: false});
  }

  /** Код на почту для покупки: приходит и на почту, которой ещё нет в списке. */
  buyRequest(email: string) {
    return this.request<CodeSent>('POST', '/v1/buy/request', {auth: false, body: {email}});
  }

  /** Подтверждение почты при покупке: вход, а для новой почты - учётка с красивым именем, ждущая оплаты. */
  buyVerify(email: string, code: string, device?: Device, password?: string) {
    return this.request<LoginResult>('POST', '/v1/buy/verify', {auth: false, body: {email, code, device, password}, timeoutMs: FIRST_KEY_TIMEOUT_MS});
  }

  createOrder(months: number, account?: string, kind: PayKind = 'transfer') {
    return this.request<Order>('POST', '/v1/orders', {body: account ? {months, account, kind} : {months, kind}});
  }

  /** Код доступа вместо оплаты. Сервер сразу включает ключ - это может занять до трёх минут. months null - бесплатно, без срока. */
  redeemCode(code: string) {
    return this.request<{months: number | null; note: string; user: SessionUser}>('POST', '/v1/codes/redeem', {body: {code}, timeoutMs: 240000});
  }

  myOrders() {
    return this.request<{orders: Order[]}>('GET', '/v1/orders');
  }

  /** Скриншот чека (base64). Сервер сразу выдаёт ключ (vampn add) - это может занять до трёх минут. */
  uploadReceipt(orderId: number, image: string, mime: string) {
    return this.request<ReceiptResult>('POST', `/v1/orders/${orderId}/receipt`, {body: {image, mime}, timeoutMs: 240000});
  }

  adminOrders(status?: OrderStatus) {
    return this.request<{orders: Order[]}>('GET', `/v1/admin/orders${status ? `?status=${status}` : ''}`);
  }

  adminVerifyOrder(id: number) {
    return this.request<Order>('POST', `/v1/admin/orders/${id}/verify`);
  }

  adminRejectOrder(id: number, reason: string) {
    return this.request<Order>('POST', `/v1/admin/orders/${id}/reject`, {body: {reason}, timeoutMs: 240000});
  }

  /** Источник картинки чека для <Image>: адрес и заголовок с токеном (чек виден только суперадмину). */
  receiptSource(id: number): {uri: string; headers: Record<string, string>} {
    const token = this.getToken();
    const headers: Record<string, string> = token ? {Authorization: `Bearer ${token}`} : {};
    return {uri: `${this.baseUrl}/v1/admin/orders/${id}/receipt`, headers};
  }

  paymentMethods() {
    return this.request<{methods: PaymentMethod[]}>('GET', '/v1/admin/payment-methods');
  }

  createPaymentMethod(body: PaymentMethodInput) {
    return this.request<PaymentMethod>('POST', '/v1/admin/payment-methods', {body});
  }

  patchPaymentMethod(id: number, body: PaymentMethodInput) {
    return this.request<PaymentMethod>('PATCH', `/v1/admin/payment-methods/${id}`, {body});
  }

  /** Закрыть сессию на сервере. token - если сессия в телефоне уже закрыта (выход не ждёт сервер). */
  logout(token?: string) {
    return this.request<{ok: boolean}>('POST', '/v1/auth/logout', token ? {bearer: token, timeoutMs: 10000} : {});
  }

  me() {
    // expires_at - срок входа: сервер продлевает его, пока приложением пользуются (старый сервер не присылает)
    return this.request<SessionUser & {expires_at?: string}>('GET', '/v1/me');
  }

  registerDevice(device: {platform: 'android' | 'ios'; name?: string; push_token: string}) {
    return this.request<{id: number}>('POST', '/v1/devices', {body: device});
  }

  status() {
    return this.request<{text: string}>('GET', '/v1/status');
  }

  server() {
    return this.request<{text: string}>('GET', '/v1/server', {command: 'vampn server'});
  }

  /** server: кабинет хостинга (1 основной, 2 запасной), только суперадмин; без него меняется IP на активном. */
  rotate(force: boolean, server?: 1 | 2) {
    return this.request<ControlResult>('POST', '/v1/control/rotate', {
      body: server ? {force, server} : {force},
      timeoutMs: CONTROL_TIMEOUT_MS,
      command: `vampn rotate${force ? ' --force' : ''}${server ? ` ${server}` : ''}`,
    });
  }

  /** Перевести туннель на кабинет хостинга (1 основной, 2 запасной), IP не меняется, ключи не рассылаются. Только суперадмин. */
  useServer(server: 1 | 2) {
    return this.request<{text: string}>('POST', '/v1/control/use', {
      body: {server},
      timeoutMs: CONTROL_TIMEOUT_MS,
      command: `vampn use ${server}`,
    });
  }

  reboot(hard: boolean) {
    return this.request<ControlResult>('POST', '/v1/control/reboot', {
      body: {hard},
      timeoutMs: CONTROL_TIMEOUT_MS,
      command: `vampn reboot${hard ? ' hard' : ''}`,
    });
  }

  /** Состояние аварийного канала приложение запрашивает само при каждой загрузке экрана, поэтому в журнал идут только включение и выключение. */
  emergency(mode: 'on' | 'off' | 'status') {
    return this.request<ControlResult>('POST', '/v1/control/emergency', {
      body: {mode},
      command: mode === 'status' ? undefined : `vampn emergency ${mode}`,
    });
  }

  // ---------- просьбы пользователей (голоса): обычный пользователь просит, суперадмин решает ----------
  /** Живые просьбы на ячейках моих ключей. Старый сервер (без голосов) отвечает 404 - тогда список пуст. */
  /** Эпиграф: null - выключен или пуст; на старом сервере без него - тоже null. */
  async epigraph(): Promise<Epigraph | null> {
    try {
      return (await this.request<{epigraph: Epigraph | null}>('GET', '/v1/epigraph')).epigraph ?? null;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        return null;
      }
      throw e;
    }
  }

  async votes() {
    try {
      return (await this.request<{votes: Vote[]}>('GET', '/v1/votes')).votes;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        return [];
      }
      throw e;
    }
  }

  vote(action: VoteAction, key?: string) {
    return this.request<Vote>('POST', '/v1/votes', {body: key ? {action, key} : {action}});
  }

  adminVotes(status: 'live' | VoteStatus | '' = 'live') {
    return this.request<{votes: Vote[]}>('GET', `/v1/admin/votes${status ? `?status=${status}` : ''}`);
  }

  /** Решение суперадмина: выполнить (задание в журнал vampn jobs) или отклонить. */
  decideVote(id: number, approve: boolean, opts: {force?: boolean; hard?: boolean; note?: string} = {}) {
    return this.request<Vote>('POST', `/v1/admin/votes/${id}/${approve ? 'approve' : 'reject'}`, {body: opts});
  }

  adminJobs(limit = 50) {
    return this.request<{jobs: Job[]}>('GET', `/v1/admin/jobs?limit=${limit}`);
  }

  adminJob(id: number) {
    return this.request<Job>('GET', `/v1/admin/jobs/${id}`);
  }

  // ---------- «тестировать VPN» ----------
  testServices() {
    return this.request<{services: TestService[]}>('GET', '/v1/tests/services');
  }

  submitTest(input: VpnTestInput) {
    return this.request<VpnTestResult>('POST', '/v1/tests', {body: input});
  }

  myTests() {
    return this.request<{tests: VpnTestResult[]}>('GET', '/v1/tests');
  }

  adminTests(limit = 100) {
    return this.request<{tests: VpnTestResult[]}>('GET', `/v1/admin/tests?limit=${limit}`);
  }

  stats(metric = 'users_online', hours = 24) {
    return this.request<{metric: string; points: StatPoint[]}>(
      'GET',
      `/v1/stats?metric=${encodeURIComponent(metric)}&hours=${hours}`,
    );
  }

  /** Статистика по ключам: свои, у суперадмина все (и удалённые). */
  keyStats() {
    return this.request<KeyStatsList>('GET', '/v1/stats/keys');
  }

  keyStatsDetail(name: string) {
    return this.request<KeyStatsDetail>('GET', `/v1/stats/keys/${encodeURIComponent(name)}`);
  }

  keys(all = false) {
    return this.request<{keys: KeyRecord[]}>('GET', `/v1/keys${all ? '?all=true' : ''}`);
  }

  keyLink(name: string, notificationId?: number) {
    const query = notificationId ? `?notification_id=${notificationId}` : '';
    return this.request<KeyToken>('POST', `/v1/keys/${encodeURIComponent(name)}/link${query}`);
  }

  /** Разослать ключ всем заново (суперадмин). Сервер повторяет неушедшие письма сам, поэтому ждём долго. */
  adminResendAll() {
    return this.request<{ok: boolean; summary: string}>('POST', '/v1/admin/keys/resendall', {timeoutMs: 300000});
  }

  /** Кому и когда ушёл ключ, у кого отправка не удалась (суперадмин). */
  adminMailStatus() {
    return this.request<{ok: boolean; text: string}>('GET', '/v1/admin/mail-status', {timeoutMs: 30000});
  }

  keyResend(name: string) {
    return this.request<{ok: boolean}>('POST', `/v1/keys/${encodeURIComponent(name)}/resend`, {timeoutMs: 60000});
  }

  // ---------- мои ключи (до трёх) и передача ключа другу ----------
  myKeys() {
    return this.request<MyKeys>('GET', '/v1/keys/mine');
  }

  /** Новый ключ (пока их меньше трёх) или перевыпуск: replace - какой ключ заменить новым. vampn add идёт до трёх минут. */
  newKey(replace?: string) {
    return this.request<{name: string; note: string; replaced: string | null; user: SessionUser}>('POST', '/v1/keys/new', {
      body: replace ? {replace} : {},
      timeoutMs: 240000,
      command: replace ? `vampn add + vampn del ${replace}` : 'vampn add',
    });
  }

  // ---------- своя ячейка: свой сервер в системе vampn, до 30 своих ключей ----------
  /** Свои ячейки, заявки с ходом разбора и текст условия. Старый сервер - 404. */
  ownCells() {
    return this.request<OwnCells>('GET', '/v1/owncells', {timeoutMs: 120000});
  }

  /**
   * Отдать свой сервер: адрес, порт и логин ssh, пароль или приватный ключ (уходит один раз, сервер его не хранит), принятое условие.
   * Без command: тело с паролем не попадает в журнал запросов приложения.
   */
  ownCellRequest(server: {ip: string; port: number; login: string; password?: string; key?: string}, termsVersion: string) {
    const secret = server.key ? {key: server.key} : {password: server.password ?? ''};
    return this.request<{ok: boolean; ip: string; job: number; text: string}>('POST', '/v1/owncells', {
      body: {ip: server.ip, port: server.port, login: server.login, ...secret, terms: true, terms_version: termsVersion},
      timeoutMs: 60000,
    });
  }

  /** Свой ключ ячейки n (до 30, в счёт трёх не идёт); суперадмин - в любую ячейку человека. */
  ownCellKey(n: number) {
    return this.request<{ok: boolean; name: string; cell: number; note: string}>('POST', `/v1/owncells/${n}/keys`, {
      timeoutMs: 240000,
      command: `vampn owncell key ${n}`,
    });
  }

  /** Убрать свою ячейку: её ключи перестают работать, сам сервер не трогается. */
  ownCellDelete(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/owncells/${n}/delete`, {
      body: {confirm: true},
      timeoutMs: 660000,
      command: `vampn owncell del ${n}`,
    });
  }

  /** Суперадмин: все ячейки людей и закрепления ключей. */
  adminOwnCells() {
    return this.request<{cells: OwnCell[]; pins: KeyPin[]; keys_max: number}>('GET', '/v1/admin/owncells', {timeoutMs: 120000});
  }

  /** Суперадмин: ключ name ходит только через ячейку cell; null - снять закрепление. */
  adminPinKey(name: string, cell: number | null) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/keys/${encodeURIComponent(name)}/pin`, {
      body: cell === null ? {} : {cell},
      timeoutMs: 360000,
      command: cell === null ? `vampn unpin ${name}` : `vampn pin ${name} ${cell}`,
    });
  }

  /**
   * Передать ключ: по почте (друг уже есть в приложении), QR-кодом (в ответе qr - строка для QR) или файлом .vampn
   * (в ответе file - содержимое файла, filename - имя, qr - тот же код строкой).
   */
  shareKey(name: string, to: {email: string} | {qr: true} | {file: true}) {
    return this.request<KeyShare & {qr?: string; file?: VampnFile; filename?: string}>(
      'POST',
      `/v1/keys/${encodeURIComponent(name)}/share`,
      {body: to},
    );
  }

  /**
   * Удалить свой ключ насовсем (и отданный другу - у него тоже перестанет работать): место освобождается, ключ остаётся
   * в истории. Последний свой работающий ключ сервер не удалит.
   */
  deleteKey(name: string) {
    return this.request<{ok: boolean; name: string; user: SessionUser}>('POST', `/v1/keys/${encodeURIComponent(name)}/delete`, {
      timeoutMs: 90000,
      command: `vampn del ${name}`,
    });
  }

  /** Отозвать свой ключ: сразу перестаёт работать везде, остаётся моим (место занято), вернуть могу сам. Отданный другу - recallKey. */
  revokeKey(name: string) {
    return this.request<{ok: boolean; name: string; user: SessionUser}>('POST', `/v1/keys/${encodeURIComponent(name)}/revoke`, {
      timeoutMs: 90000,
      command: `vampn del ${name}`,
    });
  }

  /** Вернуть свой отозванный ключ: снова работает с новыми ключами шифрования (придут на почту). Кончилась подписка - 402. */
  restoreKey(name: string) {
    return this.request<{ok: boolean; name: string; note?: string; user: SessionUser}>('POST', `/v1/keys/${encodeURIComponent(name)}/restore`, {
      timeoutMs: 200000,
      command: `vampn add ${name}`,
    });
  }

  /** Закрепить ключ, подписать, выбрать вид устройства, сообщить модель (свой или принятый); не переданное поле не меняется. */
  keyPrefs(name: string, prefs: {pinned?: boolean; label?: string; kind?: string; device?: string}) {
    return this.request<{name: string; pinned: boolean; label: string | null}>('POST', '/v1/keys/prefs', {body: {name, ...prefs}});
  }

  /** Последний выпуск приложения для платформы (без входа). */
  appLatest(platform: 'android' | 'windows' | 'macos-arm64' | 'macos-x64') {
    return this.request<AppRelease>('GET', `/v1/app/latest?platform=${platform}`, {timeoutMs: 30000});
  }

  /** Отозвать ключ у друга (забрать): ключ перевыпускается, копия у друга перестаёт работать, у меня снова работает. */
  recallKey(name: string) {
    return this.request<{ok: boolean; reissued: boolean}>('POST', `/v1/keys/${encodeURIComponent(name)}/recall`, {
      timeoutMs: 90000,
      command: `vampn reissue ${name}`,
    });
  }

  /** Что прочитал сканер QR, вставленный код или текст файла .vampn: ключ друга сразу у меня. */
  redeemShare(code: string) {
    return this.request<IncomingKey>('POST', '/v1/shares/redeem', {body: {code}, timeoutMs: 90000});
  }

  acceptShare(id: number) {
    return this.request<IncomingKey>('POST', `/v1/shares/${id}/accept`, {timeoutMs: 90000});
  }

  declineShare(id: number) {
    return this.request<{ok: boolean}>('POST', `/v1/shares/${id}/decline`);
  }

  /** Вернуть чужой ключ владельцу (он перевыпускается у владельца). */
  returnShare(id: number) {
    return this.request<{ok: boolean}>('POST', `/v1/shares/${id}/return`, {timeoutMs: 90000});
  }

  /** Настройки принятого ключа: для встроенного туннеля (conf, confs) и для AmneziaVPN (link). */
  shareConf(id: number) {
    return this.request<KeyToken>('POST', `/v1/shares/${id}/conf`, {timeoutMs: 60000});
  }

  keyReissue(name: string) {
    return this.request<{key_id: number; notification_id: number}>(
      'POST',
      `/v1/keys/${encodeURIComponent(name)}/reissue`,
      {timeoutMs: 90000},
    );
  }

  notifications() {
    return this.request<{notifications: AppNotification[]}>('GET', '/v1/notifications');
  }

  /** Живой поток уведомлений (SSE): сервер шлёт `changed`, когда список изменился. Закрывается через close(). */
  notificationStream(handlers: NotificationStreamHandlers): StreamHandle {
    const token = this.getToken();
    return openEventStream({
      url: `${this.baseUrl}/v1/notifications/stream`,
      headers: token ? {Authorization: `Bearer ${token}`} : {},
      onOpen: handlers.onOpen,
      onEvent: event => handlers.onEvent(event),
      onEnd: handlers.onEnd,
      xhrFactory: this.xhrFactory,
    });
  }

  markDelivered(id: number) {
    return this.request<{ok: boolean}>('POST', `/v1/notifications/${id}/delivered`);
  }

  markRead(id: number) {
    return this.request<{ok: boolean}>('POST', `/v1/notifications/${id}/read`);
  }

  adminUsers() {
    return this.request<{users: ManagedUser[]}>('GET', '/v1/admin/users');
  }

  adminEvents(name?: string) {
    const query = name ? `?name=${encodeURIComponent(name)}` : '';
    return this.request<{events: UserEvent[]}>('GET', `/v1/admin/events${query}`);
  }

  /**
   * `cell`: номер ячейки, куда положить пользователя (1..30), 0 - в самую свободную готовую, без поля - только запись в базе
   * (ячейку по умолчанию даст синхронизация). С номером vampn сразу заводит человека в ячейке, поэтому ждём дольше.
   */
  createUser(user: {name: string; email: string; role: Role; cell?: number}) {
    return this.request<{id: number; note: string; placed?: boolean}>('POST', '/v1/admin/users', {
      body: user,
      timeoutMs: user.cell === undefined ? undefined : 200000,
      command: user.cell === undefined ? undefined : `vampn add ${user.name} ${user.email}${user.cell ? ` ${user.cell}` : ''}`,
    });
  }

  /** Проверка почты vampn: тестовое письмо уходит только на почту самого суперадмина (адрес берёт сервер). */
  adminMailTest() {
    return this.request<{ok: boolean; to: string; text: string}>('POST', '/v1/admin/mail/test', {timeoutMs: 100000, command: 'vampn mailtest ВАША_ПОЧТА'});
  }

  /** Проверка тревоги: письмо-тревога с фиксированным текстом на адрес тревог vampn. */
  adminMailAlert() {
    return this.request<{ok: boolean; text: string}>('POST', '/v1/admin/mail/alert', {timeoutMs: 100000, command: 'vampn alert test'});
  }

  /**
   * Изменить человека: почта, роль, доступ, «без подписки» и срок подписки - что-то одно из extend_months (продлить),
   * paid_until (дата ГГГГ-ММ-ДД; null - снять срок, ключи работают), cancel_subscription (снять подписку: ключи отключатся, уйдёт письмо).
   */
  patchUser(name: string, patch: UserPatch) {
    return this.request<{ok: boolean; notes?: string[]; subscription?: Subscription}>('PATCH', `/v1/admin/users/${encodeURIComponent(name)}`, {
      body: patch,
      timeoutMs: 240000,
    });
  }

  /**
   * Суперадмин: удалить любой ключ насовсем (и отданный другу): перестаёт работать везде, уходит из ключей человека,
   * запись и история остаются. Последнего суперадмина сервер не удалит.
   */
  adminDeleteUser(name: string) {
    return this.request<{ok: boolean; notes?: string[]}>('POST', `/v1/admin/users/${encodeURIComponent(name)}/delete`, {
      body: {confirm: true},
      timeoutMs: 240000,
      command: `vampn del ${name}`,
    });
  }

  // ---- суперадмин: ячейки (серверы) и аренда новых серверов у хостинга ----

  adminCells() {
    return this.request<{cells: Cell[]}>('GET', '/v1/admin/cells', {timeoutMs: 30000});
  }

  adminAccounts() {
    return this.request<{accounts: HostingAccount[]}>('GET', '/v1/admin/hosting/accounts', {timeoutMs: 100000});
  }

  /** Токен уходит только в тело этого запроса: без `command`, поэтому в журнал на экране не попадает. */
  adminAddAccount(name: string, token: string) {
    return this.request<{ok: boolean; text: string}>('POST', '/v1/admin/hosting/accounts', {body: {name, token}, timeoutMs: 60000});
  }

  adminDefaultAccount(name: string) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/hosting/accounts/${encodeURIComponent(name)}/default`);
  }

  adminDeleteAccount(name: string) {
    return this.request<{ok: boolean; text: string}>('DELETE', `/v1/admin/hosting/accounts/${encodeURIComponent(name)}`);
  }

  /** Арендует платный сервер (Амстердам, самый дешёвый тариф, Debian) и разворачивает ячейку. Возвращается сразу: идёт в фоне. */
  adminSpawn(account?: string) {
    return this.request<{ok: boolean; text: string}>('POST', '/v1/admin/spawn', {
      body: account ? {account} : {},
      timeoutMs: 60000,
      command: 'vampn spawn',
    });
  }

  adminSpawnStatus() {
    return this.request<SpawnStatus>('GET', '/v1/admin/spawn', {timeoutMs: 30000});
  }

  /** Боты (Telegram) homeserv начинают ходить через сервер ячейки n; при сбое связи vampn возвращает прежний выход (ответ - ошибка). */
  adminSetBots(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', '/v1/admin/bots', {
      body: {cell: n},
      timeoutMs: 120000,
      command: `vampn bots ${n}`,
    });
  }

  /** Заменить сервер ячейки n на новый (платно; пользователям уйдут новые ключи; старый сервер удаляется после успеха). Идёт в фоне. */
  adminSwapCell(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/swap`, {
      body: {confirm: true},
      timeoutMs: 90000,
      command: `vampn cellswap ${n}`,
    });
  }

  /** Убрать ячейку насовсем: её люди сами переезжают в самую свободную живую (ключи на почту), сервер у хостинга удаляется. */
  adminDeleteCell(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/delete`, {
      body: {confirm: true},
      timeoutMs: CELL_DELETE_TIMEOUT_MS,
      command: `vampn celldel ${n}`,
    });
  }

  /** Новая подпись ячейки n (от 2): видна в списках и в выборе ячейки у ключа. */
  adminRenameCell(n: number, name: string) {
    return this.request<{ok: boolean; text: string; name: string}>('POST', `/v1/admin/cells/${n}/name`, {
      body: {name},
      timeoutMs: 90000,
      command: `vampn cellname ${n} ${name}`,
    });
  }

  /** Проверить ячейку целиком: адрес сервера, туннель homeserv, сам VPN (временный ключ), люди на связи. Обычно 10-30 с. */
  adminTestCell(n: number) {
    return this.request<CellTest>('POST', `/v1/admin/cells/${n}/test`, {
      timeoutMs: CELL_TEST_TIMEOUT_MS,
      command: `vampn celltest ${n}`,
    });
  }

  // ---- суперадмин: одна ячейка, перенос людей, спасение, усыновление ----

  /** Состояние сервера одной ячейки (vampn status для неё). */
  adminCellStatus(n: number) {
    return this.request<{text: string}>('GET', `/v1/admin/cells/${n}/status`, {
      timeoutMs: CELL_TIMEOUT_MS,
      command: `VAMPN_CELL=${n} vampn status`,
    });
  }

  /** Сменить IP сервера ячейки n (в ячейке 1 лучше кнопка на главном экране: там можно выбрать кабинет). */
  adminCellRotate(n: number, force: boolean) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/rotate`, {
      body: {force},
      timeoutMs: CONTROL_TIMEOUT_MS,
      command: `VAMPN_CELL=${n} vampn rotate${force ? ' --force' : ''}`,
    });
  }

  adminCellReboot(n: number, hard: boolean) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/reboot`, {
      body: {hard},
      timeoutMs: CONTROL_TIMEOUT_MS,
      command: `VAMPN_CELL=${n} vampn reboot${hard ? ' hard' : ''}`,
    });
  }

  /** Применить на сервере список пользователей из users.conf сейчас. n = 0 - во всех ячейках. */
  adminCellUsers(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/users`, {
      timeoutMs: CELL_TIMEOUT_MS,
      command: n ? `VAMPN_CELL=${n} vampn users` : 'vampn users',
    });
  }

  /** Обновить на homeserv копию ключей с сервера ячейки. n = 0 - всех ячеек. */
  adminCellMirror(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/mirror`, {
      timeoutMs: CELL_TIMEOUT_MS,
      command: n ? `VAMPN_CELL=${n} vampn mirror` : 'vampn mirror',
    });
  }

  /** Сверить адрес туннеля с адресом сервера ячейки. */
  adminCellSync(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/sync`, {
      timeoutMs: CELL_TIMEOUT_MS,
      command: `VAMPN_CELL=${n} vampn sync`,
    });
  }

  /** Повторно разослать ключи пользователям одной ячейки. */
  adminCellResendAll(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/resendall`, {
      timeoutMs: CONTROL_TIMEOUT_MS,
      command: `VAMPN_CELL=${n} vampn resendall`,
    });
  }

  /** Прописать на homeserv ключ почты сервера ячейки n (n от 2): лечит «relay failed ... Permission denied». */
  adminCellMailKey(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/mailkey`, {
      timeoutMs: CELL_TIMEOUT_MS,
      command: `vampn mailkey ${n}`,
    });
  }

  /** Остановить идущую замену сервера ячейки n и вернуть прежний сервер. */
  adminCellSwapAbort(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/swap/abort`, {
      timeoutMs: CELL_TIMEOUT_MS,
      command: `vampn cellswapabort ${n}`,
    });
  }

  /** Продолжить развёртывание ячейки n (от 2), если аренда упала, а сервер остался. Идёт в фоне, ход - adminSpawnStatus. */
  adminCellResume(n: number) {
    return this.request<{ok: boolean; text: string}>('POST', `/v1/admin/cells/${n}/resume`, {
      timeoutMs: 60000,
      command: `vampn spawnresume ${n}`,
    });
  }

  /** Кто в какой ячейке. */
  adminCellUsersList() {
    return this.request<{users: CellUser[]; text: string}>('GET', '/v1/admin/cells/users', {
      timeoutMs: CELL_TIMEOUT_MS,
      command: 'vampn list',
    });
  }

  /** Перенести людей в ячейку: им уйдут новые ключи, старые перестанут работать. */
  adminMoveUsers(names: string[], cell: number) {
    return this.request<{ok: boolean; text: string}>('POST', '/v1/admin/cells/move', {
      body: {names, cell, confirm: true},
      timeoutMs: CELL_TIMEOUT_MS,
      command: `vampn move ${names.join(' ')} ${cell}`,
    });
  }

  /** Спасение отвалившихся: dry - только показать, кого перенесли бы; без него перенос по-настоящему. */
  adminRescue(cell: number, options: {hours?: number; dry: boolean}) {
    return this.request<{ok: boolean; dry: boolean; text: string}>('POST', '/v1/admin/cells/rescue', {
      body: {cell, ...(options.hours ? {hours: options.hours} : {}), dry: options.dry, confirm: !options.dry},
      timeoutMs: CELL_TIMEOUT_MS,
      command: `vampn rescue ${cell}${options.hours ? ` --hours ${options.hours}` : ''}${options.dry ? ' --dry' : ''}`,
    });
  }

  /** Сервер, поднятый командой vampn init, становится ячейкой. Идёт в фоне, ход - adminSpawnStatus. */
  adminAdopt(ip: string, options: {rescue: boolean; hours?: number}) {
    return this.request<{ok: boolean; text: string}>('POST', '/v1/admin/cells/adopt', {
      body: {ip, rescue: options.rescue, ...(options.hours ? {hours: options.hours} : {}), confirm: true},
      timeoutMs: 150000,
      command: `vampn adopt ${ip}${!options.rescue ? ' --no-rescue' : options.hours ? ` --hours ${options.hours}` : ''}`,
    });
  }

  /** Свежий скрипт vampn уходит на аварийный и активный VPN-серверы. */
  adminDeploy() {
    return this.request<{ok: boolean; text: string}>('POST', '/v1/admin/deploy', {
      timeoutMs: CELL_TIMEOUT_MS,
      command: 'vampn deploy',
    });
  }

  /** Настройки VPN-сервера без ключей (только чтение). */
  adminSnapshot() {
    return this.request<{text: string}>('GET', '/v1/admin/snapshot', {
      timeoutMs: 90000,
      command: 'vampn snapshot',
    });
  }
}
