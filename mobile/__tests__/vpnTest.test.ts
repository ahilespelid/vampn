import {appsFromSnapshot, appTestInput, formatKbps, measureApp, parseSnapshot, probeService, stats, verdict} from '../src/vpnTest';

jest.mock('../specs/NativeVampnTunnel', () => ({getNativeVampnTunnel: () => null}));

const flow = (o: Record<string, unknown>) => ({
  proto: 'tcp', local: '10.77.4.9:40000', remote: '149.154.167.51:443', bytes_out: 0, bytes_in: 0, pkts_out: 0, pkts_in: 0,
  first_ms: 1000, last_ms: 1000, syn_rtt_ms: 0, syn_waiting: false, syn_retries: 0, rtt_ms: [], data_segs: 0, retrans: 0,
  fin: false, rst: false, uid: 10123, package: 'org.telegram.messenger', label: 'Telegram', ...o,
});

describe('vpnTest', () => {
  it('разбирает снимок учёта и не падает на мусоре', () => {
    expect(parseSnapshot('мусор').flows).toEqual([]);
    const s = parseSnapshot(JSON.stringify({supported: true, on: true, now_ms: 5, flows: [{proto: 'udp', uid: 7, rtt_ms: [1, 'x', 2]}]}));
    expect(s.supported).toBe(true);
    expect(s.flows[0].proto).toBe('udp');
    expect(s.flows[0].rtt_ms).toEqual([1, 2]);
  });

  it('список приложений: свежие сверху, неопознанные одной строкой', () => {
    const snap = parseSnapshot(JSON.stringify({now_ms: 100000, flows: [
      flow({bytes_in: 500, last_ms: 99000}),
      flow({remote: '1.1.1.1:443', bytes_in: 100, last_ms: 99500}),
      flow({uid: 10200, package: 'com.google.android.youtube', label: 'YouTube', bytes_in: 9e6, last_ms: 20000}),
      flow({uid: -1, package: '', label: '', bytes_in: 10, last_ms: 99999}),
    ]}));
    const apps = appsFromSnapshot(snap);
    expect(apps.map(a => a.label)).toEqual(['Telegram', 'Неопознанные соединения', 'YouTube']);
    expect(apps[0].flows).toBe(2);
    expect(apps[0].bytes).toBe(600);
  });

  it('замер приложения: скорость, рукопожатие, задержка, повторы и итог', () => {
    const before = parseSnapshot(JSON.stringify({now_ms: 0, flows: [flow({bytes_in: 1000, rtt_ms: [50], data_segs: 10})]}));
    const after = parseSnapshot(JSON.stringify({now_ms: 10000, flows: [
      flow({bytes_in: 1000 + 1250000, bytes_out: 125000, rtt_ms: [50, 60, 70], data_segs: 30, retrans: 2}),
      flow({remote: '149.154.167.99:443', syn_rtt_ms: 90, bytes_in: 200}),
      flow({remote: '149.154.167.100:443', syn_waiting: true, first_ms: 1000}),
      flow({uid: 10200, package: 'com.google.android.youtube', label: 'YouTube', bytes_in: 5e6}),
    ]}));
    const key = appsFromSnapshot(after).find(a => a.label === 'Telegram')!.key;
    const m = measureApp(before, after, key);
    expect(m.downKbps).toBe(1000);
    expect(m.upKbps).toBe(100);
    expect(m.handshake).toMatchObject({count: 1, avg: 90});
    expect(m.rtt).toMatchObject({count: 2, min: 60, max: 70});
    expect(m.lossPct).toBe(10);
    expect(m.stuckSyn).toBe(1);
    expect(m.flows[0].remote).toBe('149.154.167.51:443');
    const input = appTestInput({platform: 'android', key: 'amber-fox'}, appsFromSnapshot(after).find(a => a.key === key)!, m, '2026-12-12T10:00:00Z');
    expect(input).toMatchObject({target_kind: 'app', target: 'org.telegram.messenger', target_label: 'Telegram', loss_pct: 10, verdict: 'unstable'});
  });

  it('итог', () => {
    expect(verdict({ping: stats([40, 50, 45]), lossPct: 0, downKbps: 5000})).toBe('ok');
    expect(verdict({ping: stats([400, 420]), lossPct: 0, downKbps: 100})).toBe('slow');
    expect(verdict({ping: stats([40, 400, 40, 400]), lossPct: 0, downKbps: 100})).toBe('unstable');
    expect(verdict({ping: stats([]), lossPct: 0, downKbps: 0, stuckSyn: 2})).toBe('down');
    expect(verdict({ping: stats([]), lossPct: 100, downKbps: 0, failed: 15, total: 15})).toBe('down');
    expect(formatKbps(5400)).toBe('5,4 Мбит/с');
    expect(formatKbps(900)).toBe('900 кбит/с');
  });

  it('iPhone: замер сервиса HEAD-запросами и загрузкой', async () => {
    let t = 0;
    const fetcher = jest.fn(async (url: string, init?: {method?: string}) => {
      t += url.includes('bad') ? 0 : 100;
      if (url.includes('bad')) {
        throw new Error('timeout');
      }
      return {ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(init?.method === 'HEAD' ? 0 : 125000)};
    });
    const m = await probeService({id: 'x', title: 'X', hosts: ['a.example', 'bad.example'], url: 'https://a.example/f'},
      {fetcher, clock: () => t, rounds: 2, timeoutMs: 50});
    expect(m.total).toBe(4);
    expect(m.failed).toBe(2);
    expect(m.lossPct).toBe(50);
    expect(m.ping).toMatchObject({count: 2, avg: 100});
    expect(m.downKbps).toBe(10000);
  });
});
