import {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Animated, Pressable, StyleSheet, View} from 'react-native';

import {useAuth} from './auth';
import {placesOf, savePlaces} from './countries';
import {advance, confList, failoverStep, newPlan, serverLabel, settle, type FailoverPlan} from './failover';
import {describeError} from './format';
import {cellTitle, loadKeyCells, onKeyCellChange, pickConfs} from './keyCells';
import {ThreadEnd, useSky, useSkyHands} from './sky/Sky';
import {tunnelWarning} from './tunnel';
import {lastTunnelKey, pickTunnelKey, rememberTunnelKey, powerLabel, powerPhase, type PowerPhase} from './tunnelSession';
import {useTheme} from './theme';
import {PowerToy} from './ToyIcon';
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
        savePlaces(name, placesOf(all)).catch(() => undefined);   // список стран откроется сразу, без ожидания сервера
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

  /** Человек выбрал, каким ключом подключаться: запоминаем; включённый VPN переходит на него сразу. */
  const choose = useCallback(
    async (name: string) => {
      setLast(name);
      setError('');
      setNotice('');
      await rememberTunnelKey(name);
      if (phase === 'on' || phase === 'starting') {
        await connectWith(name);
      }
    },
    [connectWith, phase, setError],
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
    /** Байты через туннель с момента включения. */
    rx: status.rx,
    tx: status.tx,
    press,
    connectWith,
    choose,
  };
}

/** Диаметр кнопки VPN. */
export const POWER_SIZE = 96;

/** Большая кнопка VPN - узел, к которому от шара тянется нить: голубая - выключено, красная - туннель работает. */
export function PowerButton({phase, onPress}: {phase: PowerPhase; onPress: () => void}) {
  const t = useTheme();
  // красная только при рабочем туннеле; после нажатия на красную сразу снова голубая (с индикатором, пока туннель закрывается)
  const on = phase === 'on';
  const spinning = phase === 'starting' || phase === 'stopping';
  const sky = useSkyHands();
  const {bat} = useSky();
  /** Крылан прыгнул на кнопку: она проседает под ним и пружинит. */
  const sag = useRef(new Animated.Value(0)).current;
  useEffect(
    () =>
      sky.onBat(what => {
        if (what === 'bat:thump') {
          Animated.sequence([
            Animated.timing(sag, {toValue: 1, duration: 70, useNativeDriver: true}),
            Animated.spring(sag, {toValue: 0, stiffness: 300, damping: 9, mass: 1, useNativeDriver: true}),
          ]).start();
        }
      }),
    [sky, sag],
  );
  const sink = sag.interpolate({inputRange: [-1, 1], outputRange: [-5, 5]});
  const flat = sag.interpolate({inputRange: [-1, 1], outputRange: [1.06, 0.94]});
  return (
    <Animated.View style={{transform: [{translateY: sink}, {scaleY: flat}]}}>
      <Pressable
        onPress={onPress}
        disabled={phase === 'stopping'}
        accessibilityRole="button"
        accessibilityLabel={phase === 'off' ? 'Включить VPN' : 'Выключить VPN'}
        accessibilityState={{checked: on, busy: spinning}}
        testID={`tunnel-power-${phase}`}>
        {({pressed}) => (
          <ThreadEnd
            style={{
              padding: 10,
              borderRadius: POWER_SIZE,
              backgroundColor: `${on ? t.signal : t.idle}${pressed ? '44' : '26'}`,
              transform: [{scale: pressed ? 0.95 : 1}],
            }}>
            <PowerToy size={POWER_SIZE} on={on} pressed={pressed} busy={spinning} bat={bat ?? 'he'} />
            {spinning ? (
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, {alignItems: 'center', justifyContent: 'center'}]}>
                <ActivityIndicator color="#ffffff" size="large" />
              </View>
            ) : null}
          </ThreadEnd>
        )}
      </Pressable>
    </Animated.View>
  );
}
