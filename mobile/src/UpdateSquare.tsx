import {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, AppState, Easing, Pressable, StyleSheet, Text, View} from 'react-native';
import Svg, {Circle, Path} from 'react-native-svg';

import {getNativeVampnDesktop} from '../specs/NativeVampnDesktop';
import {useAppUpdate} from './appUpdate';
import {Icon} from './icons';
import {useIntroControl} from './intro/useIntro';
import {useSkyHands} from './sky/Sky';
import {fontStyle, useTheme} from './theme';

/**
 * Что сейчас с обновлением: offer - вышла новая версия, page - то же, но ставить её с сайта, load - скачивается (progress - проценты,
 * null - неизвестно), install - ставится, done - уже стоит новая, fail - не получилось, нажатие пробует ещё раз.
 */
export type UpdateLook = {step: 'offer' | 'page' | 'load' | 'install' | 'done' | 'fail'; version: string; progress: number | null};
type Update = {look: UpdateLook | null; press: () => void; seen: () => void};

const SIZE = 44;
const RING = 19.5;
const AROUND = 2 * Math.PI * RING;
const LOOK_EVERY_MS = 2000;
/** Сколько видна галочка «Обновлено», прежде чем исчезнуть. */
export const DONE_MS = 3000;

/** Обновление программы на компьютере: качает и ставит служба, экран спрашивает, что с ним. */
function useDesktopUpdate(): Update {
  const [look, setLook] = useState<UpdateLook | null>(null);
  useEffect(() => {
    const desktop = getNativeVampnDesktop();
    if (!desktop) {
      return undefined;
    }
    let alive = true;
    const ask = () =>
      desktop
        .updateOffer()
        .then(raw => alive && setLook(raw ? (JSON.parse(raw) as UpdateLook) : null))
        .catch(() => undefined);
    ask();
    const timer = setInterval(ask, LOOK_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const press = useCallback(() => {
    // кнопка отвечает сразу, не дожидаясь службы
    setLook(l => (l && l.step !== 'page' ? {...l, step: 'load', progress: 0} : l));
    getNativeVampnDesktop()?.updateNow().catch(() => undefined);
  }, []);
  const seen = useCallback(() => {
    setLook(null);
    getNativeVampnDesktop()?.updateSeen().catch(() => undefined);
  }, []);
  return {look, press, seen};
}

/** Обновление приложения на Android (appUpdate.tsx). */
function usePhoneUpdate(): Update {
  const update = useAppUpdate();
  const version = update?.release?.version ?? '';
  let look: UpdateLook | null = null;
  if (update?.updated) {
    look = {step: 'done', version: update.updated, progress: null};
  } else if (update && version) {
    const step = ({available: 'offer', ready: 'offer', permission: 'offer', downloading: 'load', installing: 'install', error: 'fail'} as const)[
      update.phase as 'available'
    ];
    look = step ? {step, version, progress: null} : null;
  }
  return {
    look,
    press: () => (update?.phase === 'permission' ? update.allowInstalls() : update?.installNow()),
    seen: () => update?.seen(),
  };
}

/** Число, которое плавно догоняет цель. */
function useGlide(to: number, ms: number): number {
  const [value, setValue] = useState(to);
  const now = useRef(to);
  useEffect(() => {
    const from = now.current;
    if (from === to) {
      return undefined;
    }
    const start = Date.now();
    let frame = 0;
    const step = () => {
      const k = Math.min(1, (Date.now() - start) / ms);
      now.current = from + (to - from) * (1 - (1 - k) ** 2);
      setValue(now.current);
      if (k < 1) {
        frame = requestAnimationFrame(step);
      }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [to, ms]);
  return value;
}

/** Бесконечное движение от 0 до 1. */
function useLoop(ms: number, on: boolean): Animated.Value {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!on) {
      return undefined;
    }
    value.setValue(0);
    const loop = Animated.loop(Animated.timing(value, {toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: true}));
    loop.start();
    return () => loop.stop();
  }, [value, ms, on]);
  return value;
}

/** Квадратик слева внизу главного экрана: стрелка - кольцо загрузки - галочка, и исчезает. */
export function UpdateSquare() {
  const desktop = useDesktopUpdate();
  const phone = usePhoneUpdate();
  const {showing} = useIntroControl();
  const [awake, setAwake] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setAwake(s === 'active'));
    return () => sub.remove();
  }, []);
  const now = desktop.look ? desktop : phone;
  // «Обновлено» ждёт, пока человек увидит экран: заставка кончилась и окно открыто
  if (!now.look || (now.look.step === 'done' && (showing || !awake))) {
    return null;
  }
  return <Square look={now.look} press={now.press} seen={now.seen} />;
}

function Square({look, press, seen}: {look: UpdateLook; press: () => void; seen: () => void}) {
  const t = useTheme();
  const sky = useSkyHands();
  const {step, version} = look;
  const offer = step === 'offer' || step === 'page' || step === 'fail';
  const work = step === 'load' || step === 'install';
  const done = step === 'done';
  const round = useGlide(work ? SIZE / 2 : 13, 380);
  const part = useGlide(step === 'install' ? 1 : (look.progress ?? 0) / 100, 1400);
  const known = step === 'load' && look.progress !== null;
  const breath = useLoop(2200, offer);
  const spin = useLoop(step === 'install' ? 750 : 1300, work);
  const fall = useLoop(950, work && !known);
  const pop = useRef(new Animated.Value(0)).current;
  const burst = useRef(new Animated.Value(0)).current;
  const finish = useRef(seen);
  finish.current = seen;

  // появляется прыжком, а после «Обновлено» сжимается и пропадает
  useEffect(() => {
    pop.setValue(done ? 0.3 : 0);
    const show = Animated.spring(pop, {toValue: 1, stiffness: 260, damping: 13, mass: 1, useNativeDriver: true});
    show.start();
    if (!done) {
      return () => show.stop();
    }
    sky.act({sound: 'done'});
    burst.setValue(0);
    const spray = Animated.timing(burst, {toValue: 1, duration: 750, easing: Easing.out(Easing.cubic), useNativeDriver: true});
    spray.start();
    let hide: Animated.CompositeAnimation | undefined;
    const timer = setTimeout(() => {
      hide = Animated.timing(pop, {toValue: 0, duration: 320, easing: Easing.in(Easing.cubic), useNativeDriver: true});
      hide.start(({finished}) => finished && finish.current());
    }, DONE_MS);
    return () => {
      clearTimeout(timer);
      show.stop();
      spray.stop();
      hide?.stop();
    };
  }, [done, pop, burst, sky]);

  const label = done
    ? `Обновлено до версии ${version}`
    : work
      ? `Обновляется до версии ${version}${known ? `, ${look.progress}%` : ''}`
      : step === 'fail'
        ? `Не получилось обновить до версии ${version}, попробовать ещё раз`
        : `Обновить до версии ${version}`;
  const turn = spin.interpolate({inputRange: [0, 1], outputRange: ['0deg', '360deg']});
  return (
    <Animated.View pointerEvents="box-none" style={[styles.place, {opacity: pop.interpolate({inputRange: [0, 0.4], outputRange: [0, 1], extrapolate: 'clamp'}), transform: [{scale: pop}]}]}>
      {offer ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.fill,
            {borderRadius: 13, backgroundColor: t.signal, opacity: breath.interpolate({inputRange: [0, 0.6, 1], outputRange: [0.45, 0, 0]}), transform: [{scale: breath.interpolate({inputRange: [0, 0.6, 1], outputRange: [1, 1.5, 1.5]})}]},
          ]}
        />
      ) : null}
      {done
        ? Array.from({length: 8}, (_, i) => (
            <Animated.View
              key={i}
              pointerEvents="none"
              style={[
                styles.spark,
                {
                  backgroundColor: i % 2 ? '#ffcd60' : t.signal,
                  opacity: burst.interpolate({inputRange: [0, 0.6, 1], outputRange: [1, 1, 0]}),
                  transform: [{rotate: `${i * 45 + 20}deg`}, {translateY: burst.interpolate({inputRange: [0, 1], outputRange: [-14, -40]})}],
                },
              ]}
            />
          ))
        : null}
      <Pressable
        testID="update-square"
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={!offer}
        hitSlop={6}
        onPress={press}
        style={({pressed}) => [
          styles.fill,
          styles.box,
          {
            borderRadius: round,
            backgroundColor: done ? t.signal : t.dark ? '#212128' : '#ffffff',
            borderWidth: work ? 0 : 1.5,
            borderColor: t.signal,
            transform: [{scale: pressed ? 0.88 : 1}],
          },
        ]}>
        {work ? (
          <>
            <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill} pointerEvents="none">
              <Circle cx={SIZE / 2} cy={SIZE / 2} r={RING} stroke={t.signal} strokeOpacity={0.22} strokeWidth={3} fill="none" />
              <Circle
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={RING}
                stroke={t.signal}
                strokeWidth={3}
                strokeLinecap="round"
                strokeDasharray={`${Math.max(0.01, AROUND * part)} ${AROUND}`}
                transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
                fill="none"
              />
            </Svg>
            {/* искра бежит по кольцу */}
            <Animated.View pointerEvents="none" style={[styles.fill, {transform: [{rotate: turn}]}]}>
              <View style={[styles.comet, {shadowColor: t.signal}]} />
            </Animated.View>
          </>
        ) : null}
        {done ? <Tick color={t.signalText} /> : null}
        {known ? <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 13, lineHeight: 17}}>{Math.round(part * 100)}</Text> : null}
        {offer ? <Icon name={step === 'fail' ? 'refresh' : 'download'} size={22} color={t.dark ? t.signalSoft : t.signal} /> : null}
        {work && !known ? (
          <View pointerEvents="none" style={styles.well}>
            <Animated.View style={{opacity: fall.interpolate({inputRange: [0, 0.3, 0.7, 1], outputRange: [0, 1, 1, 0]}), transform: [{translateY: fall.interpolate({inputRange: [0, 1], outputRange: [-14, 14]})}]}}>
              <Svg width={18} height={18} viewBox="0 0 24 24">
                <Path d="M12 4v16m-6-6 6 6 6-6" stroke={t.text} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill="none" />
              </Svg>
            </Animated.View>
          </View>
        ) : null}
      </Pressable>
      {done ? (
        <View pointerEvents="none" style={styles.word}>
          <Text numberOfLines={1} style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 12, lineHeight: 16}}>Обновлено</Text>
        </View>
      ) : null}
    </Animated.View>
  );
}

/** Галочка, которая рисуется на глазах. */
function Tick({color}: {color: string}) {
  const [go, setGo] = useState(0);
  useEffect(() => setGo(1), []);
  const drawn = useGlide(go, 420);
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24" pointerEvents="none">
      <Path d="m5 12.500 4.800 4.800L19 7.500" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={`${Math.max(0.01, 21 * drawn)} 40`} fill="none" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  place: {position: 'absolute', left: 36, bottom: 30, width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center'},
  fill: {position: 'absolute', left: 0, top: 0, width: SIZE, height: SIZE},
  box: {alignItems: 'center', justifyContent: 'center'},
  well: {width: 24, height: 24, overflow: 'hidden', alignItems: 'center', justifyContent: 'center'},
  comet: {position: 'absolute', left: SIZE / 2 - 3.5, top: -1, width: 7, height: 7, borderRadius: 4, backgroundColor: '#ffe3b0', shadowOpacity: 1, shadowRadius: 6, shadowOffset: {width: 0, height: 0}},
  spark: {position: 'absolute', left: SIZE / 2 - 2.5, top: SIZE / 2 - 2.5, width: 5, height: 5, borderRadius: 3},
  word: {position: 'absolute', top: SIZE + 4, left: -28, width: SIZE + 56, alignItems: 'center'},
});
