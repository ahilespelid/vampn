import {useCallback, useEffect, useRef, useState} from 'react';
import {Platform, Pressable, Text, View} from 'react-native';

import type {TestService, TestVerdict, VpnTestInput} from './api';
import {useAuth} from './auth';
import {describeError} from './format';
import {deviceName} from './keys/model';
import {formatBytes} from './tunnel';
import {Body, Btn, Label, Notice, Pill, Sheet} from './ui';
import {fontStyle, useTheme} from './theme';
import {
  ALL_APPS,
  type AppMeasure,
  type AppTraffic,
  appTestInput,
  appsFromSnapshot,
  formatKbps,
  measureApp,
  probeService,
  serviceTestInput,
  type ServiceMeasure,
  trackSnapshot,
  trackStart,
  trackStop,
  type TrackSnapshot,
  VERDICT_TEXT,
  verdict,
} from './vpnTest';

const TEST_SECONDS = 20;

type Phase = 'pick' | 'running' | 'done';
type Result = {verdict: TestVerdict; title: string; lines: [string, string][]; sent: boolean; error: string};

function device(): string {
  const c = (Platform as unknown as {constants?: Record<string, unknown>}).constants ?? {};
  if (Platform.OS === 'android') {
    return [c.Brand, c.Model, c.Release ? `Android ${c.Release}` : ''].filter(Boolean).join(' ').slice(0, 128);
  }
  return Platform.OS === 'ios' ? `iOS ${Platform.Version}` : deviceName();
}

const ms = (v: number | null) => (v === null ? '—' : `${Math.round(v)} мс`);

/**
 * «Тестировать VPN»: туннель должен быть включён. Android - выбрать приложение, у которого сейчас есть трафик в туннеле,
 * и 20 секунд пользоваться им; iPhone - выбрать сервис из списка. Итог показывается человеку и уходит суперадмину.
 */
export function VpnTestSheet({visible, onClose, keyName, tunnelUp}: {visible: boolean; onClose: () => void; keyName: string | null; tunnelUp: boolean}) {
  const t = useTheme();
  const {api} = useAuth();
  const android = Platform.OS === 'android';
  const [phase, setPhase] = useState<Phase>('pick');
  const [apps, setApps] = useState<AppTraffic[]>([]);
  const [supported, setSupported] = useState(true);
  const [tracking, setTracking] = useState(false);
  const [services, setServices] = useState<TestService[]>([]);
  const [target, setTarget] = useState('');
  const [live, setLive] = useState<AppMeasure | null>(null);
  const [left, setLeft] = useState(TEST_SECONDS);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const stopRef = useRef(false);

  const base = useCallback(
    (): Pick<VpnTestInput, 'key' | 'platform' | 'app_version' | 'device'> => ({key: keyName, platform: android ? 'android' : 'ios', app_version: null, device: device()}),
    [android, keyName],
  );

  const send = useCallback(
    async (input: VpnTestInput) => {
      try {
        await api.submitTest(input);
        return '';
      } catch (e) {
        return describeError(e);
      }
    },
    [api],
  );

  // Android: учёт соединений в туннеле, пока открыт выбор приложения
  useEffect(() => {
    if (!visible || !tunnelUp || !android || phase !== 'pick') {
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    (async () => {
      const ok = await trackStart().catch(() => false);
      if (!alive) {
        return;
      }
      setTracking(ok);
      const tick = async () => {
        const snap = await trackSnapshot().catch(() => null);
        if (alive && snap) {
          setSupported(snap.supported);
          setApps(appsFromSnapshot(snap).slice(0, 14));
        }
      };
      await tick();
      timer = setInterval(tick, 1500);
    })();
    return () => {
      alive = false;
      if (timer) {
        clearInterval(timer);
      }
    };
  }, [visible, tunnelUp, android, phase]);

  // iPhone: список сервисов с сервера
  useEffect(() => {
    if (!visible || android) {
      return;
    }
    api
      .testServices()
      .then(r => setServices(r.services))
      .catch(e => setError(describeError(e)));
  }, [visible, android, api]);

  const close = () => {
    stopRef.current = true;
    trackStop().catch(() => undefined);
    setPhase('pick');
    setResult(null);
    setLive(null);
    setError('');
    onClose();
  };

  const runApp = async (app: AppTraffic) => {
    stopRef.current = false;
    setTarget(app.label);
    setPhase('running');
    setLeft(TEST_SECONDS);
    setLive(null);
    const startedAt = new Date().toISOString();
    const before: TrackSnapshot = await trackSnapshot();
    let last = before;
    for (let i = 1; i <= TEST_SECONDS && !stopRef.current; i++) {
      await new Promise<void>(r => setTimeout(r, 1000));
      last = await trackSnapshot().catch(() => last);
      setLive(measureApp(before, last, app.key));
      setLeft(TEST_SECONDS - i);
    }
    const m = measureApp(before, last, app.key);
    const input = appTestInput(base(), app, m, startedAt);
    const sentError = await send(input);
    setResult({
      verdict: input.verdict ?? 'ok',
      title: app.label,
      lines: [
        ['загрузка', formatKbps(m.downKbps)],
        ['отдача', formatKbps(m.upKbps)],
        ['задержка', `${ms(m.ping.avg)}${m.ping.min !== null ? ` (${Math.round(m.ping.min)}–${Math.round(m.ping.max ?? 0)})` : ''}`],
        ['разброс', ms(m.ping.jitter)],
        ['повторы пакетов', `${m.lossPct}%`],
        ['не ответило соединений', String(m.stuckSyn)],
        ['соединений', String(m.flows.length)],
      ],
      sent: !sentError,
      error: sentError,
    });
    setPhase('done');
  };

  const runService = async (svc: TestService) => {
    stopRef.current = false;
    setTarget(svc.title);
    setPhase('running');
    setProgress(0);
    const t0 = Date.now();
    const startedAt = new Date().toISOString();
    let m: ServiceMeasure;
    try {
      m = await probeService(svc, {onStep: (done, total) => setProgress(Math.round((done / total) * 100))});
    } catch (e) {
      setError(describeError(e));
      setPhase('pick');
      return;
    }
    const input = serviceTestInput(base(), svc, m, startedAt, Date.now() - t0);
    const sentError = await send(input);
    setResult({
      verdict: input.verdict ?? verdict({ping: m.ping, lossPct: m.lossPct, downKbps: m.downKbps, failed: m.failed, total: m.total}),
      title: svc.title,
      lines: [
        ['ответ', `${ms(m.ping.avg)}${m.ping.min !== null ? ` (${Math.round(m.ping.min)}–${Math.round(m.ping.max ?? 0)})` : ''}`],
        ['разброс', ms(m.ping.jitter)],
        ['не ответило', `${m.failed} из ${m.total}`],
        ...(svc.url ? ([['загрузка', formatKbps(m.downKbps)]] as [string, string][]) : []),
        ...m.probes.map(p => [p.host, p.ms.length ? `${Math.round(p.ms.reduce((a, b) => a + b, 0) / p.ms.length)} мс` : 'нет ответа'] as [string, string]),
      ],
      sent: !sentError,
      error: sentError,
    });
    setPhase('done');
  };

  const tone = (v: TestVerdict) => (v === 'ok' ? t.ok : v === 'slow' ? t.muted : t.signal);

  return (
    <Sheet visible={visible} onClose={close} title="Тест VPN">
      {!tunnelUp ? (
        <Notice kind="error" text="Сначала включите VPN большой кнопкой на главной: тест смотрит трафик, который идёт через туннель." />
      ) : null}
      {error ? <Notice kind="error" text={error} /> : null}

      {tunnelUp && phase === 'pick' && android ? (
        <View style={{gap: 12}}>
          <Body muted>
            Откройте приложение, где плохо работает, сделайте там что-нибудь (видео, сообщения), вернитесь и выберите его здесь. Затем
            {` ${TEST_SECONDS}`} секунд пользуйтесь им: vampn посчитает его трафик в туннеле - скорость, задержку и повторы.
          </Body>
          {!tracking ? <Body muted>Подключаюсь к туннелю…</Body> : null}
          {tracking && !supported ? (
            <Notice kind="info" text="На Android ниже 10 система не говорит, чьё соединение: можно проверить только весь трафик туннеля." />
          ) : null}
          <AppRow
            title="Весь трафик туннеля"
            sub="все приложения вместе"
            onPress={() => runApp({key: ALL_APPS, uid: -1, package: 'all', label: 'весь трафик', bytes: 0, flows: 0, lastMs: 0})}
          />
          {apps.map(a => (
            <AppRow key={a.key} title={a.label} sub={`${formatBytes(a.bytes)} · соединений ${a.flows}`} onPress={() => runApp(a)} testID={`test-app-${a.key}`} />
          ))}
          {tracking && supported && apps.length === 0 ? <Body muted>Пока ни одно приложение ничего не передавало через туннель.</Body> : null}
        </View>
      ) : null}

      {tunnelUp && phase === 'pick' && !android ? (
        <View style={{gap: 12}}>
          <Body muted>Выберите, что плохо работает. vampn проверит задержку до адресов сервиса через туннель и скорость загрузки.</Body>
          {services.map(s => (
            <AppRow key={s.id} title={s.title} sub={s.hosts.join(' · ')} onPress={() => runService(s)} testID={`test-service-${s.id}`} />
          ))}
        </View>
      ) : null}

      {phase === 'running' ? (
        <View style={{gap: 12}}>
          <Label>проверяю: {target}</Label>
          {android ? (
            <>
              <Text style={{color: t.text, ...fontStyle(t, 'mono'), fontSize: 40}}>{left} с</Text>
              <Body muted>Пользуйтесь приложением прямо сейчас: листайте, смотрите видео, отправляйте сообщения.</Body>
              {live ? (
                <View style={{gap: 6}}>
                  <KVLine k="загрузка" v={formatKbps(live.downKbps)} />
                  <KVLine k="отдача" v={formatKbps(live.upKbps)} />
                  <KVLine k="задержка" v={ms(live.ping.avg)} />
                  <KVLine k="повторы" v={`${live.lossPct}%`} />
                  <KVLine k="соединений" v={String(live.flows.length)} />
                </View>
              ) : null}
              <Btn kind="ghost" title="закончить раньше" onPress={() => (stopRef.current = true)} />
            </>
          ) : (
            <Text style={{color: t.text, ...fontStyle(t, 'mono'), fontSize: 40}}>{progress}%</Text>
          )}
        </View>
      ) : null}

      {phase === 'done' && result ? (
        <View style={{gap: 12}}>
          <Label>{result.title}</Label>
          <Text style={{color: tone(result.verdict), ...fontStyle(t, 'sans', '700'), fontSize: 28}}>{VERDICT_TEXT[result.verdict]}</Text>
          <View style={{gap: 6}}>
            {result.lines.map(([k, v]) => (
              <KVLine key={k} k={k} v={v} />
            ))}
          </View>
          {result.sent ? <Pill text="результат отправлен администратору" tone="ok" /> : <Notice kind="error" text={`Не отправлено: ${result.error}`} />}
          <Btn
            kind="ghost"
            title="проверить ещё"
            onPress={() => {
              setResult(null);
              setPhase('pick');
            }}
          />
        </View>
      ) : null}
    </Sheet>
  );
}

function KVLine({k, v}: {k: string; v: string}) {
  const t = useTheme();
  return (
    <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12}}>
      <Body muted>{k}</Body>
      <Text style={{color: t.text, ...fontStyle(t, 'mono'), fontSize: 14, flexShrink: 1, textAlign: 'right'}}>{v}</Text>
    </View>
  );
}

function AppRow({title, sub, onPress, testID}: {title: string; sub: string; onPress: () => void; testID?: string}) {
  const t = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({pressed}) => ({borderBottomColor: t.border, borderBottomWidth: 1, paddingVertical: 14, opacity: pressed ? 0.7 : 1, gap: 2})}>
      <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 16}}>{title}</Text>
      <Body muted style={{fontSize: 12, lineHeight: 18}}>
        {sub}
      </Body>
    </Pressable>
  );
}
