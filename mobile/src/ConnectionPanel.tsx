import {useEffect, useState} from 'react';
import {AppState, Platform, Pressable, Text, View} from 'react-native';
import {STALE_HANDSHAKE_MS} from './failover';
import {Icon} from './icons';
import {fontStyle, useTheme} from './theme';
import {PowerPill} from './TunnelPower';
import type {TunnelStatus} from './tunnel';
import type {PowerPhase} from './tunnelSession';
import {Body, Card} from './ui';
import {formatBytes} from './tunnel';

type Props = {
  status: TunnelStatus;
  phase: PowerPhase;
  label: string;
  now: number;
  upSince: number | null;
  refresh: number;
  controls?: React.ReactNode;
};

function publicAddress(value: string) {
  const ip = value.trim();
  if (/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(ip)) {
    const bytes = ip.split('.').map(Number);
    const [a, b] = bytes;
    if (
      bytes.some(n => n > 255) ||
      !a ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return null;
    }
    return ip;
  }
  // Глобальные IPv6 (2000::/3), в том числе с одним сокращением нулей.
  if (ip.length > 39 || !/^[23][\da-f]{3}:/i.test(ip)) {
    return null;
  }
  const parts = ip.split('::');
  const groups = parts.flatMap(part => (part ? part.split(':') : []));
  const valid = parts.length === 1 ? groups.length === 8 : parts.length === 2 && groups.length < 8;
  return valid && groups.every(group => /^[\da-f]{1,4}$/i.test(group)) ? ip : null;
}

function PhoneIp({refresh}: {refresh: number}) {
  const t = useTheme();
  const [attempt, setAttempt] = useState(0);
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        setAttempt(0);
        setAddress(null);
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!attempt) {
      return;
    }
    setAddress(null);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      setAddress('');
    }, 3500);
    // Запрос вне API и журнала команд. Не передаём ключ, токен или cookies.
    async function check() {
      let result = '';
      try {
        const response = await fetch('https://api64.ipify.org', {
          signal: controller.signal,
          credentials: 'omit',
          headers: {'Cache-Control': 'no-store'},
        });
        if (response.ok) {
          result = publicAddress(await response.text()) ?? '';
        }
      } catch {
        // Недоступность проверки ничего не говорит о состоянии туннеля.
      } finally {
        clearTimeout(timer);
        if (!controller.signal.aborted) {
          setAddress(result);
        }
      }
    }
    check();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt, refresh]);

  return (
    <View>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
        <View style={{flex: 1}}>
          <Body muted>Внешний IP телефона</Body>
        </View>
        {attempt ? (
          <Pressable
            testID="phone-ip-hide"
            accessibilityRole="button"
            style={{minHeight: 48, justifyContent: 'center'}}
            onPress={() => {
              setAttempt(0);
              setAddress(null);
            }}
          >
            <Body muted>Скрыть</Body>
          </Pressable>
        ) : null}
        <Pressable
          testID="phone-ip-check"
          accessibilityRole="button"
          accessibilityLabel={attempt ? 'Обновить IP' : 'Проверить IP через ipify'}
          onPress={() => setAttempt(n => n + 1)}
          style={{
            minHeight: 48,
            minWidth: 48,
            paddingHorizontal: 10,
            borderRadius: 12,
            backgroundColor: t.surfaceAlt,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {attempt ? <Icon name="refresh" color={t.text} /> : <Body weight="600">Проверить</Body>}
        </Pressable>
      </View>
      {attempt ? (
        <Body mono style={{fontSize: 16, lineHeight: 21}}>
          {address === null ? 'Проверяем…' : address || 'IP недоступен'}
        </Body>
      ) : null}
      <Body muted style={{fontSize: 12, lineHeight: 17, marginTop: 4}}>
        {Platform.OS === 'android'
          ? 'Запрос к ipify из vampn обычно вне VPN.'
          : 'IP запроса к ipify зависит от маршрута приложения и может быть адресом выхода VPN.'}
      </Body>
    </View>
  );
}

function duration(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function decimal(n: number) {
  return n > 0 && n < 0.01 ? '<0,01' : n.toFixed(2).replace('.', ',');
}

function Metric({title, value}: {title: string; value: string}) {
  const t = useTheme();
  return (
    <View style={{flexGrow: 1, flexBasis: 80, gap: 4}}>
      <Body muted style={{fontSize: 12, lineHeight: 17}}>
        {title}
      </Body>
      <Text style={{color: t.text, ...fontStyle(t, 'mono', '600'), fontSize: 15}}>{value}</Text>
    </View>
  );
}

function Observation({status, phase, label, now, refresh, controls}: Props) {
  const t = useTheme();
  const {rx, tx, handshakeAt} = status;
  // На уже работающем туннеле накопленные до открытия экрана байты не входят в среднюю.
  const [sample, setSample] = useState({start: now, base: rx + tx, rx, tx, generation: 0});
  if (rx < sample.rx || tx < sample.tx || now < sample.start) {
    setSample({start: now, base: rx + tx, rx, tx, generation: sample.generation + 1});
  } else if (rx !== sample.rx || tx !== sample.tx) {
    setSample({...sample, rx, tx});
  }
  const elapsed = (status.elapsedMs ?? now - sample.start) / 1000;
  const sessionBytes = rx + tx - (status.elapsedMs ? 0 : sample.base);
  const active = phase === 'on';
  const stale = active && handshakeAt !== null && now - handshakeAt >= STALE_HANDSHAKE_MS;
  return (
    <View style={{gap: 8}}>
      <View style={{alignItems: 'center', gap: 5}}>
        <PowerPill phase={stale ? 'starting' : phase} label={stale ? 'Нет свежего рукопожатия' : label} />
        {active ? <Body muted>{status.elapsedMs ? 'Время подключения' : 'Время наблюдения'} · {duration(Math.floor(elapsed))}</Body> : null}
      </View>
      {controls}
      <Card style={{gap: 9, paddingVertical: 10}}>
      {active && status.extraNames?.length ? <Body mono>В работе: {[status.name, ...status.extraNames].join(' · ')}</Body> : null}
      {active || phase === 'off' ? <PhoneIp key={sample.generation} refresh={refresh} /> : <Body muted>Маршрут меняется…</Body>}
      <View
        style={{flexDirection: 'row', flexWrap: 'wrap', gap: 12, borderTopColor: t.border, borderTopWidth: 1, paddingTop: 12}}
      >
        <Metric title="Трафик VPN" value={active ? `${decimal((rx + tx) / 1e6)} МБ` : '—'} />
        <Metric title="Получено" value={active ? formatBytes(rx) : '—'} />
        <Metric title="Отправлено" value={active ? formatBytes(tx) : '—'} />
      </View>
      <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4}}>
        <Body muted style={{fontSize: 12}}>
          Средняя скорость
        </Body>
        <Body mono>{active && elapsed >= 1 ? `${decimal((sessionBytes * 8) / elapsed / 1e6)} Мбит/с` : '—'}</Body>
      </View>
      </Card>
    </View>
  );
}

export function ConnectionPanel(props: Props) {
  const {phase, status, upSince} = props;
  return <Observation key={`${phase}:${upSince}:${status.name}`} {...props} />;
}
