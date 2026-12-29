import {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, AppState, Easing, Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Circle, Path} from 'react-native-svg';

import {getNativeVampnDesktop} from '../specs/NativeVampnDesktop';
import {useAppUpdate, type UpdateAnswer} from './appUpdate';
import {Icon} from './icons';
import {useIntroControl} from './intro/useIntro';
import {useSkyHands} from './sky/Sky';
import {fontStyle, useTheme} from './theme';
import {useAwake} from './awake';

/**
 * Что сейчас с обновлением: offer - вышла новая версия, page - то же, но ставить её с сайта, load - скачивается (progress - проценты,
 * null - неизвестно), install - ставится, done - уже стоит новая, fail - не получилось, нажатие пробует ещё раз.
 */
export type UpdateLook = {step: 'offer' | 'page' | 'load' | 'install' | 'done' | 'fail'; version: string; progress: number | null};
type Update = {look: UpdateLook | null; press: () => void; seen: () => void; check: () => Promise<UpdateAnswer>};

const SIZE = 44;
const RING = 19.5;
const AROUND = 2 * Math.PI * RING;
const LOOK_EVERY_MS = 2000;
/** Сколько видна галочка «Обновлено», прежде чем исчезнуть. */
export const DONE_MS = 3000;
/** Чёлка «Вышла версия»: сколько ждёт после заставки и сколько видна, прежде чем уйти. */
export const NOTCH_WAIT_MS = 700;
export const NOTCH_MS = 3500;
const NOTCH_HEIGHT = 28;
/** О какой версии чёлка уже сказала: за один запуск программы - один раз. */
let told = '';

/** Обновление программы на компьютере: качает и ставит служба, экран спрашивает, что с ним. */
function useDesktopUpdate(): Update {
  const awake = useAwake();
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
    if (!awake) {
      return undefined;
    }
    ask();
    const timer = setInterval(ask, LOOK_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [awake]);
  const press = useCallback(() => {
    // кнопка отвечает сразу, не дожидаясь службы
    setLook(l => (l && l.step !== 'page' ? {...l, step: 'load', progress: 0} : l));
    getNativeVampnDesktop()?.updateNow().catch(() => undefined);
  }, []);
  const seen = useCallback(() => {
    setLook(null);
    getNativeVampnDesktop()?.updateSeen().catch(() => undefined);
  }, []);
  const check = useCallback(async () => {
    const desktop = getNativeVampnDesktop();
    const answer = ((await desktop?.updateCheck().catch(() => 'fail')) ?? 'off') as UpdateAnswer;
    const raw = answer === 'offer' ? await desktop?.updateOffer().catch(() => null) : null;
    if (raw) {
      setLook(JSON.parse(raw) as UpdateLook);
    }
    return answer;
  }, []);
  return {look, press, seen, check};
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
    check: async () => update?.look() ?? 'off',
  };
}

/** Обновление там, где открыт vampn: программа на компьютере или приложение на телефоне. */
export function useUpdate(): Update {
  const desktop = useDesktopUpdate();
  const phone = usePhoneUpdate();
  return getNativeVampnDesktop() ? desktop : phone;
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
export function useLoop(ms: number, on: boolean): Animated.Value {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!on) {
      return undefined;
    }
    // круг за кругом сами: Animated.loop в окне на компьютере замирает после первого круга
    let alive = true;
    const round = () => {
      value.setValue(0);
      Animated.timing(value, {toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: true}).start(({finished}) => finished && alive && round());
    };
    round();
    return () => {
      alive = false;
      value.stopAnimation();
    };
  }, [value, ms, on]);
  return value;
}

/** Квадратик слева внизу главного экрана: стрелка - кольцо загрузки - галочка, и исчезает. */
export function UpdateSquare() {
  const now = useUpdate();
  const {showing} = useIntroControl();
  const [awake, setAwake] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setAwake(s === 'active'));
    return () => sub.remove();
  }, []);
  // «Обновлено» ждёт, пока человек увидит экран: заставка кончилась и окно открыто
  if (!now.look || (now.look.step === 'done' && (showing || !awake))) {
    return null;
  }
  const {step, version} = now.look;
  return (
    <>
      {(step === 'offer' || step === 'page') && !showing && awake ? <Notch key={version} version={version} /> : null}
      <Square look={now.look} press={now.press} seen={now.seen} />
    </>
  );
}

/** Тонкая чёлка сверху: вышла, сказала о новой версии и ушла. Нажимать в ней нечего, для этого есть квадратик. */
function Notch({version}: {version: string}) {
  const t = useTheme();
  const inset = useSafeAreaInsets().top;
  // у окна на компьютере строки состояния нет: чёлка прямо от верхнего края
  const top = getNativeVampnDesktop() ? 0 : inset;
  const [on, setOn] = useState(told !== version);
  const out = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!on) {
      return undefined;
    }
    const show = Animated.sequence([
      Animated.delay(NOTCH_WAIT_MS),
      Animated.timing(out, {toValue: 1, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true}),
      Animated.delay(NOTCH_MS),
      Animated.timing(out, {toValue: 0, duration: 320, easing: Easing.in(Easing.cubic), useNativeDriver: true}),
    ]);
    const timer = setTimeout(() => (told = version), NOTCH_WAIT_MS);
    show.start(({finished}) => finished && setOn(false));
    return () => {
      clearTimeout(timer);
      show.stop();
    };
  }, [on, out, version]);
  if (!on) {
    return null;
  }
  const height = top + NOTCH_HEIGHT;
  return (
    <Animated.View
      testID="update-notch"
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={[styles.notch, {transform: [{translateY: out.interpolate({inputRange: [0, 1], outputRange: [-height - 2, 0]})}]}]}>
      <View style={[styles.lip, {height, paddingTop: top, backgroundColor: t.signal}]}>
        <Text numberOfLines={1} style={{color: t.signalText, ...fontStyle(t, 'sans', '600'), fontSize: 12.5, lineHeight: 17}}>
          {`Вышла версия ${version}. Скачайте ниже`}
        </Text>
      </View>
    </Animated.View>
  );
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
  const fall = useLoop(offer ? 1250 : 950, offer || (work && !known));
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
        {offer ? (
          // квадратик моргает красным, пока его не нажмут
          <Animated.View
            pointerEvents="none"
            style={[styles.glow, {backgroundColor: t.signal, opacity: breath.interpolate({inputRange: [0, 0.35, 1], outputRange: [0.75, 0.75, 0.1]})}]}
          />
        ) : null}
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
        {step === 'fail' ? <Icon name="refresh" size={28} color={t.text} /> : null}
        {offer && step !== 'fail' ? <Download fall={fall} color={t.text} /> : null}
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

/** Стрелка, которая всё время падает в лоток, будто уже скачивает. */
function Download({fall, color}: {fall: Animated.Value; color: string}) {
  return (
    <View pointerEvents="none" style={styles.load}>
      <View style={styles.shaft}>
        <Animated.View
          style={{
            opacity: fall.interpolate({inputRange: [0, 0.25, 0.7, 1], outputRange: [0, 1, 1, 0]}),
            transform: [{translateY: fall.interpolate({inputRange: [0, 0.35, 0.65, 1], outputRange: [-20, 0, 1.5, 20]})}],
          }}>
          <Svg width={24} height={24} viewBox="0 0 24 24">
            <Path d="M12 2.500v18m-7-7 7 7 7-7" stroke={color} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </Svg>
        </Animated.View>
      </View>
      <View style={[styles.tray, {backgroundColor: color}]} />
    </View>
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
  glow: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, borderRadius: 11},
  load: {alignItems: 'center'},
  shaft: {width: 26, height: 25, overflow: 'hidden', alignItems: 'center', justifyContent: 'center'},
  tray: {width: 20, height: 2.8, borderRadius: 2, marginTop: 2},
  notch: {position: 'absolute', left: 0, right: 0, top: 0, alignItems: 'center'},
  lip: {paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', borderBottomLeftRadius: 14, borderBottomRightRadius: 14},
  well: {width: 24, height: 24, overflow: 'hidden', alignItems: 'center', justifyContent: 'center'},
  comet: {position: 'absolute', left: SIZE / 2 - 3.5, top: -1, width: 7, height: 7, borderRadius: 4, backgroundColor: '#ffe3b0', shadowOpacity: 1, shadowRadius: 6, shadowOffset: {width: 0, height: 0}},
  spark: {position: 'absolute', left: SIZE / 2 - 2.5, top: SIZE / 2 - 2.5, width: 5, height: 5, borderRadius: 3},
  word: {position: 'absolute', top: SIZE + 4, left: -28, width: SIZE + 56, alignItems: 'center'},
});
