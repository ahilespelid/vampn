import {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Animated, Pressable, StyleSheet, View} from 'react-native';

import {ApiError, type KeyConf} from './api';
import {useAuth} from './auth';
import {placeName, placesOf, savePlaces, withKnownCountries} from './countries';
import {advance, confList, failoverStep, newPlan, restarted, RETRY_ALL_MS, settle, STALE_HANDSHAKE_MS, type FailoverPlan} from './failover';
import {record} from './diagnostics';
import {describeError} from './format';
import {loadKeyCells, onKeyCellChange, pickConfs} from './keyCells';
import {ThreadEnd, useSky} from './sky/Sky';
import {tunnelWarning} from './tunnel';
import {clearNewKey, lastTunnelKey, onNewKey, pendingNewKey, pickTunnelKey, rememberTunnelKey, powerLabel, powerPhase, type PowerPhase} from './tunnelSession';
import {PowerToy} from './ToyIcon';
import {useAwake} from './awake';
import {tokenFor} from './keyCache';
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
  const {api, refreshUser} = useAuth();
  const awake = useAwake();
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
  /** Сервер, через который идёт работа, и выбранный человеком (null - «Авто»). */
  const [place, setPlace] = useState<KeyConf | null>(null);
  const pinned = useRef<KeyConf | null>(null);
  const settled = useRef('');
  /** Работаем через этот сервер: подпись и, если это не та страна, что выбрана, - предупреждение. */
  const arrive = useCallback((conf: KeyConf | null) => {
    setPlace(conf);
    const want = placeName(pinned.current?.country);
    const have = placeName(conf?.country);
    setNotice(!conf ? '' : want && want !== have ? `${want}: серверы сейчас не отвечают. Пока подключили ${have ? `через страну ${have}` : 'другой сервер'}.` : settled.current);
  }, []);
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

  // iPhone: не ответил ни один сервер - туннель снят, интернет идёт напрямую, через полминуты пробуем снова (Android делает это сам)
  const [direct, setDirect] = useState(false);
  const directAt = useRef(0);
  const phase: PowerPhase = direct ? 'starting' : powerPhase(status, busy, fetching);

  useEffect(() => {
    if (!awake || (phase !== 'starting' && phase !== 'on')) {
      return undefined;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [phase, awake]);

  // Все ключи удалены: кнопка исчезает, и туннель на удалённом ключе не должен оставаться включённым.
  const noKeys = namesKnown && names.length === 0;
  const tunnelLive = status.state === 'up' || status.state === 'connecting';
  useEffect(() => {
    if (noKeys && tunnelLive && busy === '') {
      disconnect();
    }
  }, [noKeys, tunnelLive, busy, disconnect]);

  // Ключ удалили, отдали или забрали: туннель на нём не остаётся (одновременно ключ работает только у одного).
  const seen = useRef<Set<string>>(new Set());
  const foreignKey = foreign.map(f => f.name).join(',');
  const lentKey = lent.join(',');
  useEffect(() => {
    for (const n of foreignKey.split(',')) {
      if (n) {
        seen.current.add(n);
      }
    }
    names.forEach(n => seen.current.add(n));
    const current = status.name;
    if (!namesKnown || !tunnelLive || busy !== '' || !current || names.includes(current)) {
      return;
    }
    if (lentKey.split(',').includes(current) || seen.current.has(current)) {
      disconnect();
    }
  }, [foreignKey, lentKey, names, namesKnown, tunnelLive, busy, status.name, disconnect]);

  const keyName = pickTunnelKey(names, last);
  // VPN в системе включён, а рукопожатия с сервером так и нет; или не отвечает ни один сервер и интернет идёт напрямую;
  // или рукопожатие было, но давно: сервер пропал посреди работы
  const stalled =
    (phase === 'starting' && (!!status.noServer || direct || !!tunnelWarning(status, upSince, now))) ||
    (phase === 'on' && !!status.handshakeAt && now - status.handshakeAt >= STALE_HANDSHAKE_MS);

  // Подключиться ключом name: свой ключ - через «показать ключ», чужой (друга) - через передачу.
  // У ключа выбрана страна - сначала она, а замолчит вся - остальные.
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
        // наш сервер молчит или долго думает - включаемся по запомненным настройкам: серверам VPN он не нужен
        const token = await tokenFor(name, () => (held ? api.shareConf(held.id) : api.keyLink(name)));
        if (mine !== attempt.current) {
          return;
        }
        const all = await withKnownCountries(name, confList(token));
        if (mine !== attempt.current) {
          return;
        }
        if (all.length === 0) {
          record('config');
          setError(`Сервер не отдал файл настроек ключа «${name}». Откройте ключ на вкладке «ключи».`);
          return;
        }
        savePlaces(name, placesOf(all)).catch(() => undefined);   // список стран откроется сразу, без ожидания сервера
        const picked = pickConfs(all, cells[name]);
        const confs = picked.confs;
        setFetching(false);
        plan.current = newPlan(name, confs, Date.now());
        liveKeys.current = [name];
        pinned.current = picked.pinned;
        settled.current = picked.notice;
        arrive(confs[0]);
        await connect(name, confs[0].conf, confs);
        if (mine === attempt.current && plan.current) {
          plan.current = restarted(plan.current, Date.now());   // ждать рукопожатия - с момента, когда туннель поднят
        }
      } catch (e) {
        record('config', e);
        if (mine === attempt.current) {
          setError(describeError(e));
        }
        if (e instanceof ApiError && e.code === 'key_busy') {
          refreshUser().catch(() => undefined);   // ключ заняло другое устройство: здесь предложим создать новый
        }
      } finally {
        if (mine === attempt.current) {
          setFetching(false);
        }
      }
    },
    [api, arrive, connect, foreign, refreshUser, setError],
  );

  // Сервер не отвечает (нет рукопожатия 10 с после подключения или отправляем, а ответа нет 14 с) - тот же ключ на следующем сервере.
  useEffect(() => {
    const current = plan.current;
    if (!current || switching.current || busy !== '' || fetching) {
      return;
    }
    if (status.name && status.name !== current.name) {
      plan.current = null;   // туннель поднят другим ключом (или чужим приложением) - это уже не наш план
      arrive(null);
      return;
    }
    if (status.auto) {
      // серверы меняет сам туннель, экран только показывает, через какой идёт работа
      const index = current.confs.findIndex(c => c.cell === status.cell);
      if (index >= 0 && index !== current.index) {
        plan.current = {...current, index};
        arrive(current.confs[index]);
      }
      return;
    }
    if (direct) {
      if (now - directAt.current < RETRY_ALL_MS) {
        return;
      }
      setDirect(false);
    } else {
      plan.current = settle(current, status, now);
      const step = failoverStep(plan.current, status, now);
      if (step === 'giveup') {
        // все молчат: снимаем туннель, чтобы интернет работал напрямую; экран пишет «Нет связи с сервером VPN»
        directAt.current = Date.now();
        setDirect(true);
        switching.current = true;
        disconnect().finally(() => {
          switching.current = false;
        });
        return;
      }
      if (step !== 'next') {
        return;
      }
    }
    const next = advance(plan.current ?? current, Date.now());
    plan.current = next;
    arrive(next.confs[next.index]);
    switching.current = true;
    connect(next.name, next.confs[next.index].conf).finally(() => {
      switching.current = false;
      if (plan.current === next) {
        plan.current = restarted(next, Date.now());
      }
    });
  }, [now, status, busy, fetching, arrive, connect, disconnect, direct]);

  const press = useCallback(async () => {
    if (phase === 'stopping') {
      return;
    }
    if (phase === 'on' || phase === 'starting') {
      attempt.current += 1; // отменяет подключение, если ключ ещё загружается
      plan.current = null;
      setDirect(false);
      arrive(null);
      setFetching(false);
      await disconnect();
      return;
    }
    if (keyName) {
      await start(keyName);
    }
  }, [arrive, disconnect, keyName, phase, start]);

  /** Подключиться именно этим ключом (например, ключом друга, когда есть и свои): прежний туннель сначала закрывается. */
  const connectWith = useCallback(
    async (name: string) => {
      if (phase === 'on' || phase === 'starting') {
        attempt.current += 1;
        plan.current = null;
        setDirect(false);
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

  // Вставили новый ключ: кнопка переходит на него; VPN был включён - переподключается уже новым ключом.
  const [, noticeNewKey] = useState(0);
  useEffect(() => onNewKey(() => noticeNewKey(n => n + 1)), []);
  useEffect(() => {
    const fresh = pendingNewKey();
    if (fresh && names.includes(fresh) && phase !== 'stopping') {
      clearNewKey();
      choose(fresh);
    }
  });

  // У ключа включённого VPN сменили ячейку (на вкладке «ключи»): переподключаемся по новому выбору.
  const restart = useRef<(name: string) => void>(() => undefined);
  restart.current = (name: string) => {
    if ((phase === 'on' || phase === 'starting') && liveKeys.current.includes(name) && startedWith.current) {
      connectWith(startedWith.current);
    }
  };
  useEffect(() => onKeyCellChange(name => restart.current(name)), []);

  const server = placeName(place?.country);
  const suffix = phase === 'on' && server ? ` · ${server}` : '';
  return {
    visible: available && !!keyName,
    phase,
    label: powerLabel(phase, stalled) + suffix,
    /** Через какую страну идёт туннель; неизвестно - пусто. */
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

/** Большая кнопка VPN - узел, к которому от шара тянется нить: красная - выключено, синяя - туннель работает. Стекло рисует живой шар (sky/glass.ts), здесь - нажатие и запасной рисунок. */
export function PowerButton({phase, onPress}: {phase: PowerPhase; onPress: () => void}) {
  // синяя только при рабочем туннеле; после нажатия на синюю сразу снова красная
  const on = phase === 'on';
  const spinning = phase === 'starting' || phase === 'stopping';
  const sky = useSky();
  const {act, glass, onBat} = sky;
  useEffect(() => () => act({touch: null}), [act]);
  /** Крылан прыгнул на кнопку: она проседает под ним и пружинит. */
  const sag = useRef(new Animated.Value(0)).current;
  useEffect(
    () =>
      onBat(what => {
        if (what === 'bat:thump') {
          Animated.sequence([
            Animated.timing(sag, {toValue: 1, duration: 70, useNativeDriver: true}),
            Animated.spring(sag, {toValue: 0, stiffness: 300, damping: 9, mass: 1, useNativeDriver: true}),
          ]).start();
        }
      }),
    [onBat, sag],
  );
  const sink = sag.interpolate({inputRange: [-1, 1], outputRange: [-5, 5]});
  const flat = sag.interpolate({inputRange: [-1, 1], outputRange: [1.06, 0.94]});
  return (
    <Animated.View
      onPointerMove={e => {
        // мышь водит светом внутри стекла; палец об этом говорит нажатием
        if (e.nativeEvent.pointerType === 'mouse' && phase !== 'stopping') {
          act({touch: [e.nativeEvent.pageX, e.nativeEvent.pageY, e.nativeEvent.buttons ? 1 : 0]});
        }
      }}
      style={{transform: [{translateY: sink}, {scaleY: flat}]}}>
      <Pressable
        onPress={onPress}
        onPressIn={e => act({touch: [e.nativeEvent.pageX, e.nativeEvent.pageY, 1]})}
        onPressOut={() => act({touch: null})}
        onHoverOut={() => act({touch: null})}
        disabled={phase === 'stopping'}
        accessibilityRole="button"
        accessibilityLabel={phase === 'off' ? 'Включить VPN' : 'Выключить VPN'}
        accessibilityState={{checked: on, busy: spinning}}
        testID={`tunnel-power-${phase}`}>
        {({pressed}) => (
          <ThreadEnd
            power
            style={{
              // нить подходит к самому ободу
              padding: 2,
              margin: 8,
              borderRadius: POWER_SIZE,
              transform: [{scale: pressed ? 0.95 : 1}],
            }}>
            <View style={{opacity: glass ? 0 : 1}}>
              <PowerToy size={POWER_SIZE} on={on} pressed={pressed} busy={spinning} />
            </View>
            {spinning && !glass ? (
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
