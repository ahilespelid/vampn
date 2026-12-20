import {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Pressable, Text, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';

import {useAuth} from './auth';
import {advance, confList, failoverStep, newPlan, serverLabel, settle, type FailoverPlan} from './failover';
import {describeError} from './format';
import {cellTitle, loadKeyCells, onKeyCellChange, pickConfs} from './keyCells';
import {tunnelWarning} from './tunnel';
import {lastTunnelKey, pickTunnelKey, powerLabel, powerPhase, type PowerPhase} from './tunnelSession';
import {useTheme} from './theme';
import {useTunnel} from './useTunnel';

/**
 * Большая кнопка VPN на главном экране: включает встроенный туннель ключом пользователя и выключает его.
 * names - ключи, которыми можно подключаться (свои, кроме отданных друзьям, и чужой, если он у меня);
 * без ключей кнопки нет, а поднятый туннель разрывается.
 * foreign - чужие ключи (переданные друзьями, их сколько угодно): их настройки берутся через передачу, а не как свой ключ.
 * lent - свои ключи, которые сейчас у друзей: если туннель поднят на таком ключе, он разрывается.
 */
export function useTunnelPower(
  names: string[],
  namesKnown: boolean,
  foreign: {id: number; name: string}[] = [],
  lent: string[] = [],
) {
  const {api} = useAuth();
  const tunnel = useTunnel();
  const {available, status, busy, error, setError, connect, disconnect, upSince} = tunnel;
  /** Предупреждение без ошибки: VPN включён, но не совсем так, как выбрано (выбранной ячейки у ключа сейчас нет). */
  const [notice, setNotice] = useState('');
  const [last, setLast] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [now, setNow] = useState(Date.now());
  const attempt = useRef(0);
  /** Список серверов ключа и какой из них сейчас поднят: туннель сам переходит на следующий, если сервер не отвечает. */
  const plan = useRef<FailoverPlan | null>(null);
  const switching = useRef(false);
  const gaveUp = useRef(false);
  const [server, setServer] = useState('');
  /** Каким ключом включали и какие ключи сейчас в туннеле: смена ячейки у такого ключа переподключает VPN. */
  const startedWith = useRef('');
  const liveKeys = useRef<string[]>([]);

  useEffect(() => {
    let active = true;
    lastTunnelKey().then(value => {
      if (active) {
        setLast(value);
      }
    });
    return () => {
      active = false;
    };
  }, [status.name]);

  const phase: PowerPhase = powerPhase(status, busy, fetching);

  useEffect(() => {
    if (phase !== 'starting' && phase !== 'on') {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  // Все ключи удалены: кнопка исчезает, и туннель на удалённом ключе не должен оставаться включённым.
  const noKeys = namesKnown && names.length === 0;
  const tunnelLive = status.state === 'up' || status.state === 'connecting';
  useEffect(() => {
    if (noKeys && tunnelLive && busy === '') {
      disconnect();
    }
  }, [noKeys, tunnelLive, busy, disconnect]);

  // Ключ ушёл к другу или чужой ключ забрали: туннель на нём не остаётся (одновременно ключ работает только у одного).
  const seenForeign = useRef<Set<string>>(new Set());
  const foreignKey = foreign.map(f => f.name).join(',');
  const lentKey = lent.join(',');
  useEffect(() => {
    for (const n of foreignKey.split(',')) {
      if (n) {
        seenForeign.current.add(n);
      }
    }
    const current = status.name;
    if (!namesKnown || !tunnelLive || busy !== '' || !current || names.includes(current)) {
      return;
    }
    if (lentKey.split(',').includes(current) || seenForeign.current.has(current)) {
      disconnect();
    }
  }, [foreignKey, lentKey, names, namesKnown, tunnelLive, busy, status.name, disconnect]);

  const keyName = pickTunnelKey(names, last);
  // VPN в системе включён, а рукопожатия с сервером так и нет
  const stalled = phase === 'starting' && !!tunnelWarning(status, upSince, now);

  // Подключиться ключом name: свой ключ - через «показать ключ», чужой (друга) - через передачу.
  // У ключа выбрана ячейка (на вкладке «ключи») - только она, без перехода на запасные.
  const start = useCallback(
    async (name: string) => {
      const mine = ++attempt.current;
      startedWith.current = name;
      setFetching(true);
      setError('');
      setNotice('');
      try {
        const cells = await loadKeyCells();
        const held = foreign.find(f => f.name === name);
        const token = held ? await api.shareConf(held.id) : await api.keyLink(name);
        if (mine !== attempt.current) {
          return;
        }
        const all = confList(token);
        if (all.length === 0) {
          setError(`Сервер не отдал файл настроек ключа «${name}». Откройте ключ на вкладке «ключи».`);
          return;
        }
        const picked = pickConfs(all, cells[name]);
        const confs = picked.confs;
        setFetching(false);
        plan.current = newPlan(name, confs, Date.now());
        gaveUp.current = false;
        liveKeys.current = [name];
        setServer(picked.pinned ? `ячейка ${cellTitle(picked.pinned)}` : serverLabel(plan.current));
        setNotice(picked.notice);
        await connect(name, confs[0].conf);
        if (mine === attempt.current && plan.current) {
          plan.current = {...plan.current, startedAt: Date.now()};   // ждать рукопожатия - с момента, когда туннель поднят
        }
      } catch (e) {
        if (mine === attempt.current) {
          setError(describeError(e));
        }
      } finally {
        if (mine === attempt.current) {
          setFetching(false);
        }
      }
    },
    [api, connect, foreign, setError],
  );

  // Сервер не отвечает (нет рукопожатия 20 с после подключения или оно застыло на 3,5 мин) - тот же ключ на следующем сервере.
  useEffect(() => {
    const current = plan.current;
    if (!current || switching.current || busy !== '' || fetching) {
      return;
    }
    if (status.name && status.name !== current.name) {
      plan.current = null;   // туннель поднят другим ключом (или чужим приложением) - это уже не наш план
      setServer('');
      return;
    }
    plan.current = settle(current, status);
    if (plan.current !== current) {
      gaveUp.current = false;
    }
    const step = failoverStep(plan.current, status, now);
    if (step === 'giveup') {
      if (!gaveUp.current) {
        gaveUp.current = true;
        setError('Ни один сервер vampn сейчас не отвечает. Приложение пробует снова каждые 2 минуты, пока открыто.');
      }
      return;
    }
    if (step !== 'next') {
      return;
    }
    const next = advance(plan.current, Date.now());
    plan.current = next;
    setServer(serverLabel(next));
    switching.current = true;
    connect(next.name, next.confs[next.index].conf).finally(() => {
      switching.current = false;
      if (plan.current === next) {
        plan.current = {...next, startedAt: Date.now()};
      }
    });
  }, [now, status, busy, fetching, connect, setError]);

  const press = useCallback(async () => {
    if (phase === 'stopping') {
      return;
    }
    if (phase === 'on' || phase === 'starting') {
      attempt.current += 1; // отменяет подключение, если ключ ещё загружается
      plan.current = null;
      setServer('');
      setFetching(false);
      await disconnect();
      return;
    }
    if (keyName) {
      await start(keyName);
    }
  }, [disconnect, keyName, phase, start]);

  /** Подключиться именно этим ключом (например, ключом друга, когда есть и свои): прежний туннель сначала закрывается. */
  const connectWith = useCallback(
    async (name: string) => {
      if (phase === 'on' || phase === 'starting') {
        attempt.current += 1;
        plan.current = null;
        setFetching(false);
        await disconnect();
      }
      await start(name);
    },
    [disconnect, phase, start],
  );

  // У ключа включённого VPN сменили ячейку (на вкладке «ключи»): переподключаемся по новому выбору.
  const restart = useRef<(name: string) => void>(() => undefined);
  restart.current = (name: string) => {
    if ((phase === 'on' || phase === 'starting') && liveKeys.current.includes(name) && startedWith.current) {
      connectWith(startedWith.current);
    }
  };
  useEffect(() => onKeyCellChange(name => restart.current(name)), []);

  const suffix = phase !== 'on' ? '' : server.startsWith('запасной') ? ' · запасной' : server.startsWith('ячейка ') ? ` · ${server}` : '';
  return {
    visible: available && !!keyName,
    phase,
    label: powerLabel(phase, stalled) + suffix,
    /** Через какой сервер идёт туннель: «основной сервер» / «запасной сервер IP» или выбранная у ключа «ячейка 3 · vampn_3». */
    server,
    keyName,
    stalled,
    error: error || (status.state === 'error' ? status.error : ''),
    notice,
    press,
    connectWith,
  };
}

/** Диаметр кнопки: два внутренних кольца мишени под ней, три внешних видны. */
export const POWER_SIZE = 96;

function PowerIcon({color}: {color: string}) {
  return (
    <Svg width={38} height={38} viewBox="0 0 24 24">
      <Path d="M12 3v9" stroke={color} strokeWidth={2.2} strokeLinecap="round" fill="none" />
      <Path d="M17.66 6.34a8 8 0 1 1-11.32 0" stroke={color} strokeWidth={2.2} strokeLinecap="round" fill="none" />
    </Svg>
  );
}

/** Круглая кнопка в центре мишени: красная - выключено, зелёная - туннель работает. */
export function PowerButton({phase, onPress, style}: {phase: PowerPhase; onPress: () => void; style?: object}) {
  const t = useTheme();
  // зелёная только при рабочем туннеле; после нажатия на зелёную сразу снова красная (с индикатором, пока туннель закрывается)
  const color = phase === 'on' ? t.ok : t.signal;
  const spinning = phase === 'starting' || phase === 'stopping';
  const halo = POWER_SIZE + 18;
  return (
    <View
      pointerEvents="box-none"
      style={[{position: 'absolute', width: halo, height: halo, alignItems: 'center', justifyContent: 'center'}, style]}>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          width: halo,
          height: halo,
          borderRadius: halo / 2,
          backgroundColor: `${color}22`,
          borderWidth: 1,
          borderColor: `${color}55`,
        }}
      />
      <Pressable
        onPress={onPress}
        disabled={phase === 'stopping'}
        accessibilityRole="button"
        accessibilityLabel={phase === 'off' ? 'Включить VPN' : 'Выключить VPN'}
        accessibilityState={{checked: phase === 'on', busy: spinning}}
        testID={`tunnel-power-${phase}`}
        style={({pressed}) => ({
          width: POWER_SIZE,
          height: POWER_SIZE,
          borderRadius: POWER_SIZE / 2,
          backgroundColor: color,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressed ? 0.85 : 1,
          transform: [{scale: pressed ? 0.96 : 1}],
          shadowColor: color,
          shadowOpacity: 0.35,
          shadowRadius: 12,
          shadowOffset: {width: 0, height: 4},
          elevation: 6,
        })}>
        {spinning ? <ActivityIndicator color={t.signalText} size="large" /> : <PowerIcon color={t.signalText} />}
      </Pressable>
    </View>
  );
}

/** Плашка состояния VPN в верхней строке главной карточки. */
export function PowerPill({phase, label}: {phase: PowerPhase; label: string}) {
  const t = useTheme();
  const tone = phase === 'on' ? t.ok : phase === 'off' ? t.muted : t.signal;
  return (
    <View
      testID="tunnel-power-pill"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: `${tone}66`,
        backgroundColor: `${tone}14`,
        paddingHorizontal: 12,
        paddingVertical: 6,
      }}>
      <View style={{width: 6, height: 6, borderRadius: 3, backgroundColor: tone}} />
      <Text style={{color: tone, fontFamily: t.font.sans, fontSize: 12}}>{label}</Text>
    </View>
  );
}
