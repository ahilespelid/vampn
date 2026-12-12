import {getNativeVampnTunnel} from '../specs/NativeVampnTunnel';
import type {TestService, TestVerdict, VpnTestInput} from './api';

/**
 * «Тестировать VPN».
 * Android: туннель считает соединения внутри себя (заголовки пакетов: байты, рукопожатие TCP, задержка по подтверждениям,
 * повторы) и говорит, какому приложению принадлежит соединение. Человек выбирает из приложений, у которых сейчас есть
 * трафик в туннеле, то, где плохо, и 20 секунд пользуется им; приложение показывает скорость, задержку, потери.
 * iPhone: расширение не знает, чьё соединение, поэтому человек выбирает сервис из списка (Telegram, YouTube…),
 * и приложение само меряет задержку до его адресов и скорость загрузки (запросы iPhone идут через туннель).
 */

export type Flow = {
  proto: 'tcp' | 'udp';
  local: string;
  remote: string;
  bytes_out: number;
  bytes_in: number;
  pkts_out: number;
  pkts_in: number;
  first_ms: number;
  last_ms: number;
  syn_rtt_ms: number;
  syn_waiting: boolean;
  syn_retries: number;
  rtt_ms: number[];
  data_segs: number;
  retrans: number;
  fin: boolean;
  rst: boolean;
  uid: number;
  package: string;
  label: string;
};

export type TrackSnapshot = {supported: boolean; on: boolean; startedMs: number; nowMs: number; flows: Flow[]};

const EMPTY: TrackSnapshot = {supported: false, on: false, startedMs: 0, nowMs: 0, flows: []};

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function parseSnapshot(raw: string): TrackSnapshot {
  try {
    const d = JSON.parse(raw) as Record<string, unknown>;
    const flows = Array.isArray(d.flows) ? d.flows : [];
    return {
      supported: d.supported === true,
      on: d.on === true,
      startedMs: num(d.started_ms),
      nowMs: num(d.now_ms),
      flows: flows.map(f => {
        const x = (f ?? {}) as Record<string, unknown>;
        return {
          proto: x.proto === 'udp' ? 'udp' : 'tcp',
          local: str(x.local),
          remote: str(x.remote),
          bytes_out: num(x.bytes_out),
          bytes_in: num(x.bytes_in),
          pkts_out: num(x.pkts_out),
          pkts_in: num(x.pkts_in),
          first_ms: num(x.first_ms),
          last_ms: num(x.last_ms),
          syn_rtt_ms: num(x.syn_rtt_ms),
          syn_waiting: x.syn_waiting === true,
          syn_retries: num(x.syn_retries),
          rtt_ms: Array.isArray(x.rtt_ms) ? x.rtt_ms.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : [],
          data_segs: num(x.data_segs),
          retrans: num(x.retrans),
          fin: x.fin === true,
          rst: x.rst === true,
          uid: typeof x.uid === 'number' ? x.uid : -1,
          package: str(x.package),
          label: str(x.label),
        } as Flow;
      }),
    };
  } catch {
    return EMPTY;
  }
}

// ---------- нативный учёт (Android) ----------
export function trackingAvailable(): boolean {
  return getNativeVampnTunnel() !== null;
}

export async function trackStart(): Promise<boolean> {
  const mod = getNativeVampnTunnel();
  return mod ? mod.trackStart() : false;
}

export async function trackStop(): Promise<void> {
  const mod = getNativeVampnTunnel();
  if (mod) {
    await mod.trackStop();
  }
}

export async function trackSnapshot(): Promise<TrackSnapshot> {
  const mod = getNativeVampnTunnel();
  return mod ? parseSnapshot(await mod.trackSnapshot()) : EMPTY;
}

// ---------- приложения с трафиком в туннеле ----------
export type AppTraffic = {key: string; uid: number; package: string; label: string; bytes: number; flows: number; lastMs: number};

const appKey = (f: Flow) => (f.uid >= 0 ? `uid:${f.uid}` : 'unknown');
/** Весь трафик туннеля (если система не говорит, чьё соединение: Android ниже 10). */
export const ALL_APPS = 'all';

/** Приложения, у которых есть трафик в туннеле; сверху - самые свежие и объёмные. Неопознанные соединения - одной строкой. */
export function appsFromSnapshot(snap: TrackSnapshot): AppTraffic[] {
  const by = new Map<string, AppTraffic>();
  for (const f of snap.flows) {
    const key = appKey(f);
    const cur = by.get(key) ?? {
      key,
      uid: f.uid,
      package: f.package,
      label: f.uid < 0 ? 'Неопознанные соединения' : f.label || f.package || `приложение ${f.uid}`,
      bytes: 0,
      flows: 0,
      lastMs: 0,
    };
    cur.bytes += f.bytes_in + f.bytes_out;
    cur.flows += 1;
    cur.lastMs = Math.max(cur.lastMs, f.last_ms);
    by.set(key, cur);
  }
  const now = snap.nowMs || Date.now();
  return [...by.values()].sort((a, b) => {
    const fresh = (x: AppTraffic) => (now - x.lastMs < 15000 ? 1 : 0);
    return fresh(b) - fresh(a) || b.bytes - a.bytes;
  });
}

// ---------- замер выбранного приложения ----------
export type Stats = {min: number | null; avg: number | null; max: number | null; jitter: number | null; count: number};

export function stats(values: number[]): Stats {
  const v = values.filter(n => Number.isFinite(n) && n >= 0);
  if (!v.length) {
    return {min: null, avg: null, max: null, jitter: null, count: 0};
  }
  const avg = v.reduce((a, b) => a + b, 0) / v.length;
  let jitter = 0;
  for (let i = 1; i < v.length; i++) {
    jitter += Math.abs(v[i] - v[i - 1]);
  }
  const round = (n: number) => Math.round(n * 10) / 10;
  return {min: round(Math.min(...v)), avg: round(avg), max: round(Math.max(...v)), jitter: v.length > 1 ? round(jitter / (v.length - 1)) : 0, count: v.length};
}

export type AppMeasure = {
  seconds: number;
  downKbps: number;
  upKbps: number;
  handshake: Stats;
  rtt: Stats;
  ping: Stats;
  dataSegs: number;
  retrans: number;
  lossPct: number;
  stuckSyn: number;
  resets: number;
  flows: {remote: string; proto: string; bytes_in: number; bytes_out: number; syn_rtt_ms: number; rtt_ms: number[]; retrans: number; stuck: boolean}[];
};

/** Что делало приложение за время теста: разница двух снимков учёта по его соединениям. */
export function measureApp(before: TrackSnapshot, after: TrackSnapshot, key: string): AppMeasure {
  const prev = new Map(before.flows.map(f => [`${f.proto}|${f.local}|${f.remote}`, f]));
  const mine = after.flows.filter(f => key === ALL_APPS || appKey(f) === key);
  const seconds = Math.max(1, (after.nowMs - before.nowMs) / 1000);
  let inB = 0;
  let outB = 0;
  let segs = 0;
  let retrans = 0;
  let stuck = 0;
  let resets = 0;
  const hs: number[] = [];
  const rtt: number[] = [];
  const flows: AppMeasure['flows'] = [];
  for (const f of mine) {
    const p = prev.get(`${f.proto}|${f.local}|${f.remote}`);
    const dIn = f.bytes_in - (p?.bytes_in ?? 0);
    const dOut = f.bytes_out - (p?.bytes_out ?? 0);
    // новые замеры задержки за время теста: дописанные в конец (в учёте хранятся последние 64)
    const grown = p ? f.rtt_ms.length - p.rtt_ms.length : f.rtt_ms.length;
    const full = p && f.rtt_ms.length === p.rtt_ms.length && f.rtt_ms.join() !== p.rtt_ms.join();
    const newRtt = full ? f.rtt_ms : grown > 0 ? f.rtt_ms.slice(-grown) : [];
    inB += dIn;
    outB += dOut;
    segs += f.data_segs - (p?.data_segs ?? 0);
    retrans += f.retrans - (p?.retrans ?? 0);
    if (f.syn_rtt_ms > 0 && !(p && p.syn_rtt_ms > 0)) {
      hs.push(f.syn_rtt_ms);
    }
    if (f.syn_waiting && after.nowMs - f.first_ms > 3000) {
      stuck += 1;
    }
    if (f.rst && !p?.rst) {
      resets += 1;
    }
    rtt.push(...newRtt);
    if (dIn + dOut > 0 || f.syn_waiting) {
      flows.push({remote: f.remote, proto: f.proto, bytes_in: dIn, bytes_out: dOut, syn_rtt_ms: f.syn_rtt_ms, rtt_ms: f.rtt_ms.slice(-10),
        retrans: f.retrans - (p?.retrans ?? 0), stuck: f.syn_waiting});
    }
  }
  flows.sort((a, b) => b.bytes_in + b.bytes_out - (a.bytes_in + a.bytes_out));
  const kbps = (bytes: number) => Math.round((bytes * 8) / 1000 / seconds);
  return {
    seconds: Math.round(seconds),
    downKbps: kbps(inB),
    upKbps: kbps(outB),
    handshake: stats(hs),
    rtt: stats(rtt),
    ping: stats([...hs, ...rtt]),
    dataSegs: segs,
    retrans,
    lossPct: segs > 0 ? Math.round((retrans / segs) * 1000) / 10 : 0,
    stuckSyn: stuck,
    resets,
    flows: flows.slice(0, 40),
  };
}

/** Итог для человека: работает, медленно, нестабильно, не работает. */
export function verdict(m: {ping: Stats; lossPct: number; downKbps: number; stuckSyn?: number; failed?: number; total?: number; active?: boolean}): TestVerdict {
  const total = m.total ?? 0;
  const failed = m.failed ?? 0;
  if ((total > 0 && failed >= total) || (m.ping.count === 0 && (m.stuckSyn ?? 0) > 0) || (m.active === false && m.ping.count === 0)) {
    return 'down';
  }
  if (m.lossPct >= 5 || (m.ping.jitter ?? 0) > 150 || (total > 0 && failed / total >= 0.2) || (m.stuckSyn ?? 0) >= 3) {
    return 'unstable';
  }
  if ((m.ping.avg ?? 0) > 300) {
    return 'slow';
  }
  return 'ok';
}

export const VERDICT_TEXT: Record<TestVerdict, string> = {
  ok: 'Всё хорошо',
  slow: 'Медленно',
  unstable: 'Нестабильно',
  down: 'Не работает',
};

// ---------- iPhone: сервис из списка ----------
export type ProbeResult = {host: string; ok: number; failed: number; ms: number[]};
export type ServiceMeasure = {probes: ProbeResult[]; ping: Stats; failed: number; total: number; lossPct: number; downKbps: number; downBytes: number};

type Fetcher = (url: string, init?: {method?: string; signal?: AbortSignal; headers?: Record<string, string>}) => Promise<{ok: boolean; status: number; arrayBuffer?: () => Promise<ArrayBuffer>}>;

/** Один замер: время ответа на HEAD-запрос (соединение, TLS и первый ответ - через туннель). */
async function timed(fetcher: Fetcher, url: string, clock: () => number, timeoutMs: number): Promise<number | null> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
  const t0 = clock();
  try {
    const r = await fetcher(url, {method: 'HEAD', signal: ctrl?.signal, headers: {'Cache-Control': 'no-cache'}});
    return r.status > 0 ? clock() - t0 : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Проверить сервис: rounds раз к каждому адресу, плюс загрузка файла сервиса (если задан) для скорости. */
export async function probeService(
  service: TestService,
  opts: {fetcher?: Fetcher; clock?: () => number; rounds?: number; timeoutMs?: number; onStep?: (done: number, total: number) => void} = {},
): Promise<ServiceMeasure> {
  const fetcher = opts.fetcher ?? (fetch as unknown as Fetcher);
  const clock = opts.clock ?? (() => Date.now());
  const rounds = opts.rounds ?? 5;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const probes: ProbeResult[] = service.hosts.map(host => ({host, ok: 0, failed: 0, ms: []}));
  const total = rounds * probes.length + (service.url ? 1 : 0);
  let done = 0;
  for (let r = 0; r < rounds; r++) {
    for (const p of probes) {
      const ms = await timed(fetcher, `https://${p.host}/?vampn-test=${clock()}`, clock, timeoutMs);
      if (ms === null) {
        p.failed += 1;
      } else {
        p.ok += 1;
        p.ms.push(Math.round(ms));
      }
      done += 1;
      opts.onStep?.(done, total);
    }
  }
  let downKbps = 0;
  let downBytes = 0;
  if (service.url) {
    const t0 = clock();
    try {
      const res = await fetcher(service.url, {headers: {'Cache-Control': 'no-cache'}});
      const buf = res.arrayBuffer ? await res.arrayBuffer() : new ArrayBuffer(0);
      downBytes = buf.byteLength;
      const sec = Math.max(0.05, (clock() - t0) / 1000);
      downKbps = Math.round((downBytes * 8) / 1000 / sec);
    } catch {
      downKbps = 0;
    }
    done += 1;
    opts.onStep?.(done, total);
  }
  const all = probes.flatMap(p => p.ms);
  const failed = probes.reduce((a, p) => a + p.failed, 0);
  const n = rounds * probes.length;
  return {probes, ping: stats(all), failed, total: n, lossPct: n ? Math.round((failed / n) * 1000) / 10 : 0, downKbps, downBytes};
}

/** Что уходит на сервер: замеры и подробности для суперадмина. */
export function appTestInput(base: Pick<VpnTestInput, 'key' | 'platform' | 'app_version' | 'device'>, app: AppTraffic, m: AppMeasure, startedAt: string): VpnTestInput {
  return {
    ...base,
    tunnel_on: true,
    target_kind: 'app',
    target: app.package || app.key,
    target_label: app.label,
    started_at: startedAt,
    duration_ms: m.seconds * 1000,
    ping_avg_ms: m.ping.avg,
    ping_min_ms: m.ping.min,
    ping_max_ms: m.ping.max,
    jitter_ms: m.ping.jitter,
    loss_pct: m.lossPct,
    down_kbps: m.downKbps,
    up_kbps: m.upKbps,
    verdict: verdict({ping: m.ping, lossPct: m.lossPct, downKbps: m.downKbps, stuckSyn: m.stuckSyn, active: m.downKbps + m.upKbps > 0}),
    details: {handshake: m.handshake, rtt: m.rtt, retrans: m.retrans, data_segs: m.dataSegs, stuck_syn: m.stuckSyn, resets: m.resets, flows: m.flows},
  };
}

export function serviceTestInput(base: Pick<VpnTestInput, 'key' | 'platform' | 'app_version' | 'device'>, service: TestService, m: ServiceMeasure, startedAt: string, ms: number): VpnTestInput {
  return {
    ...base,
    tunnel_on: true,
    target_kind: 'service',
    target: service.id,
    target_label: service.title,
    started_at: startedAt,
    duration_ms: ms,
    ping_avg_ms: m.ping.avg,
    ping_min_ms: m.ping.min,
    ping_max_ms: m.ping.max,
    jitter_ms: m.ping.jitter,
    loss_pct: m.lossPct,
    down_kbps: service.url ? m.downKbps : null,
    up_kbps: null,
    verdict: verdict({ping: m.ping, lossPct: m.lossPct, downKbps: m.downKbps, failed: m.failed, total: m.total}),
    details: {probes: m.probes, download_bytes: m.downBytes},
  };
}

/** «5,4 Мбит/с» / «900 кбит/с». */
export function formatKbps(kbps: number | null | undefined): string {
  if (kbps === null || kbps === undefined || !Number.isFinite(kbps)) {
    return '—';
  }
  return kbps >= 1000 ? `${(kbps / 1000).toFixed(1).replace('.', ',')} Мбит/с` : `${Math.round(kbps)} кбит/с`;
}
