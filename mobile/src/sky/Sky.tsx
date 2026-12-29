import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ForwardRefExoticComponent,
  type ReactNode,
  type RefAttributes,
} from 'react';
import {Animated, AppState, PanResponder, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import Svg, {G, Path} from 'react-native-svg';
import {WebView, type WebViewMessageEvent} from 'react-native-webview';
import type {AndroidWebViewProps, IOSWebViewProps} from 'react-native-webview/lib/WebViewTypes';

import {useTheme} from '../theme';
import {BATS, loadBat, saveBat, type BatKind} from './batPrefs';
import {skyHtml} from './skyHtml';
import {loadSound, saveSound} from './soundPrefs';

type Box = ComponentRef<typeof View>;
type WebHandle = {injectJavaScript: (js: string) => void};
const Web = WebView as unknown as ForwardRefExoticComponent<IOSWebViewProps & AndroidWebViewProps & RefAttributes<WebHandle>>;

/** Полёт крылана: облёт шара, пролёт прямо на человека, испуг при ошибке. */
export type Flight = 'orbit' | 'swoop' | 'scare';
/** Нить к устройству: золотая живая, спокойная, оборванная, пунктир к свободному месту, работа идёт. Без вида - обычная, к кнопке. */
export type ThreadTone = 'on' | 'still' | 'cut' | 'free' | 'busy';
/** Звуки приложения (sound.ts): нажатие вкладки или кнопки, переключатель, «Обновлено». */
export type Cue = 'tap' | 'tick' | 'done';
type Mark = {tag?: string; tone?: ThreadTone; /** Большая кнопка VPN: стекло на её месте рисует сам шар. */ power?: boolean};
type Point = Mark & {x: number; y: number; /** Радиус круглой кнопки. */ r?: number};
/** То, что держится, пока не сменят: насколько полна луна, занята ли, где стоит шар и куда идут нити. */
type Pose = {goal?: number; busy?: boolean; flow?: -1 | 0 | 1; live?: boolean; idle?: boolean; lens?: boolean; /** Шар маленький, в правом верхнем углу, без крылана. */ corner?: boolean; y?: number; h?: number; nodes?: Point[]; /** Высота нижнего меню: на нём у крылана пол. */ floor?: number};
/** Общее для всего приложения: duo - экран выбора персонажа, на месте шара они оба; quiet - приложение свёрнуто, sound - настройка звука. */
/** За что крылан хватается на экране: perchKey, perchSound, perch - ключ, громкость и страна наверху (висит на них вниз головой), word - надпись под кнопкой VPN (дёргает). */
type SpotName = 'perchKey' | 'perchSound' | 'perch' | 'word';
type Spot = {x: number; y: number; w: number; h: number};
type Rest = {duo?: boolean; /** Крылан отправлен работать на серверы: на экране его нет. */ work?: boolean; bat?: BatKind; perchKey?: Spot | null; perchSound?: Spot | null; perch?: Spot | null; word?: Spot | null; dark?: boolean; paused?: boolean; rest?: boolean; quiet?: boolean; sound?: boolean};
/** Место и полнота шара на экране. */
export type Place = {y: number; h: number; goal?: number; live?: boolean; idle?: boolean; /** Где под заставкой спит крылан (VPN выключен); нет - он ждёт посреди шара. */ bed?: Point | null};
/**
 * Разовое: полёт, вспышка, волна по точкам, поворот пальцем, касание; charge - заряд от кнопки в шар (1) или обратно (-1),
 * shield - от шара расходится защитный круг. to - заряд только по нити с этим tag, ping - по ней пробегает огонёк.
 */
type Act = {/** Палец или мышь у кнопки VPN: где и нажата ли (1); null - ушёл. */ touch?: [number, number, 0 | 1] | null; /** Заставка уходит: шару под ней пора просыпаться. */ stir?: boolean; to?: string; ping?: string; charge?: 1 | -1; shield?: boolean; fly?: Flight; flash?: boolean; ripple?: number; drag?: number; drop?: boolean; press?: [number, number]; pointer?: [number, number]; /** Сыграть звук приложения. */ sound?: Cue; /** Покрутить персонажа на экране выбора: кто, сдвиг пальца; третьим - с какой скоростью отпустили. */ twirl?: [BatKind, number] | [BatKind, number, number]};

type Sky = {
  pose: (next: Pose & {duo?: boolean}) => void;
  act: (what: Act) => void;
  /** Экран со своим шаром на виду: пока таких нет, шар спит и батарею не тратит. */
  hold: () => () => void;
  /** Кнопка, к которой от шара тянется нить. */
  node: (id: number, view: Box | null, mark?: Mark) => void;
  measure: () => void;
  /** Сверху заставка: крылан замирает, а заставка узнаёт, где стоит шар, чтобы закончиться ровно на нём. Возвращает «отпустить». */
  rest: (onPlace: (place: Place) => void) => () => void;
  /** Где кнопка или место шара внутри экрана: окно может ещё выезжать, а экран - быть прокручен. */
  locate: (view: Box, done: (x: number, y: number, w: number, h: number) => void) => void;
  /** Кто на шаре; null - выбор ещё не прочитан. */
  bat: BatKind | null;
  setBat: (bat: BatKind) => void;
  spot: (name: SpotName, view: Box | null) => void;
  /** Что крылан сделал с кнопкой или надписью: bat:perch (и bat:perchKey, bat:perchSound), bat:tug, bat:snap, bat:thump (прыгнул на кнопку VPN). Возвращает «больше не слушать». */
  onBat: (hear: (what: string) => void) => () => void;
  /** Шар рисует стеклянную кнопку VPN; нет - кнопка рисует себя сама. */
  glass: boolean;
  /** Включён ли звук; null - настройка ещё не прочитана. */
  sound: boolean | null;
  setSound: (on: boolean) => void;
  /** Крылан работает на серверах: улетел и не показывается, пока не позовут. Не запоминается: откроют приложение снова - он на месте. */
  working: boolean;
  setWorking: (on: boolean) => void;
  /** Крылан сейчас в руке: экран под пальцем не прокручивается. */
  holding: () => boolean;
  /** Прокрутка экрана: шар едет вместе с ним. */
  scroll: Animated.Value;
};

const SkyContext = createContext<Sky | null>(null);
const nothing = new Animated.Value(0);
const NO_SKY: Sky = {pose: () => undefined, act: () => undefined, hold: () => () => undefined, node: () => undefined, measure: () => undefined, rest: () => () => undefined, locate: () => undefined, bat: 'he', glass: false, setBat: () => undefined, spot: () => undefined, onBat: () => () => undefined, sound: null, setSound: () => undefined, working: false, setWorking: () => undefined, holding: () => false, scroll: nothing};

export function useSky(): Sky {
  return useContext(SkyContext) ?? NO_SKY;
}

/** Только действия: от нажатий на «звук» и «работу» они не меняются. Привязки к месту на экране (нити, кнопки, надпись) берут их, иначе при каждом нажатии терялись бы. */
export type SkyHands = Pick<Sky, 'pose' | 'act' | 'hold' | 'node' | 'measure' | 'rest' | 'locate' | 'spot' | 'onBat' | 'holding' | 'scroll'>;
const HandsContext = createContext<SkyHands>(NO_SKY);
export function useSkyHands(): SkyHands {
  return useContext(HandsContext);
}

/** Один живой шар на всё приложение: лежит под экранами и переезжает туда, где экран отвёл ему место. */
export function SkyHost({children}: {children: ReactNode}) {
  const t = useTheme();
  const web = useRef<WebHandle>(null);
  const ready = useRef(false);
  const held = useRef(false);
  const state = useRef<Pose & Rest>({});
  const bed = useRef<Point | null>(null);
  const onPlace = useRef<((place: Place) => void) | null>(null);
  const scroll = useRef(new Animated.Value(0)).current;
  const nodes = useRef(new Map<number, Box>());
  const spots = useRef(new Map<number, Point>());
  const marks = useRef(new Map<number, Mark>());
  const holders = useRef(0);
  const places = useRef(new Map<SpotName, Box>());
  const hearers = useRef(new Set<(what: string) => void>());
  const root = useRef<Box>(null);
  const scrolled = useRef(0);
  const [shown, setShown] = useState(false);
  const [round, setRound] = useState(0);
  const [bat, setBatKind] = useState<BatKind | null>(null);
  const [sound, setSoundOn] = useState<boolean | null>(null);
  const [working, setAtWork] = useState(false);
  const [glass, setGlass] = useState(false);
  const left = useRef(false);

  const send = useCallback((o: object) => {
    if (ready.current) {
      web.current?.injectJavaScript(`window.vampnSky && window.vampnSky(${JSON.stringify(o)}); true;`);
    }
  }, []);

  const pose = useCallback(
    (next: Pose & Rest) => {
      state.current = {...state.current, ...next};
      send(next);
      const {y, h, goal, live, idle} = state.current;
      if (h && y !== undefined && ('h' in next || 'goal' in next || 'live' in next || 'idle' in next || next.rest)) {
        onPlace.current?.({y, h, goal, live, idle, bed: bed.current});
      }
    },
    [send],
  );

  const pushNodes = useCallback(() => pose({nodes: [...spots.current.values()]}), [pose]);

  useEffect(() => {
    const id = scroll.addListener(({value: y}) => {
      scrolled.current = y;
    });
    return () => scroll.removeListener(id);
  }, [scroll]);

  const locate = useCallback<Sky['locate']>((view, done) => {
    // оба замера в одном проходе: сдвиг выезжающего окна у них общий и вычитается
    let base: Point | null = null;
    root.current?.measureInWindow((x, y) => {
      base = {x: x || 0, y: y || 0};
    });
    view.measureInWindow((x, y, w, h) => done(x - (base?.x ?? 0), y - (base?.y ?? 0) + scrolled.current, w, h));
  }, []);

  const measureSpot = useCallback(
    (name: SpotName, view: Box) =>
      locate(view, (x, y, w, h) => {
        if (places.current.get(name) === view && w) {
          pose({[name]: {x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h)}});
        }
      }),
    [locate, pose],
  );
  const spot = useCallback<Sky['spot']>(
    (name, view) => {
      if (view) {
        places.current.set(name, view);
        measureSpot(name, view);
      } else {
        places.current.delete(name);
        pose({[name]: null});
      }
    },
    [measureSpot, pose],
  );
  const onBat = useCallback<Sky['onBat']>(hear => {
    hearers.current.add(hear);
    return () => {
      hearers.current.delete(hear);
    };
  }, []);

  const measure = useCallback(() => {
    places.current.forEach((view, name) => measureSpot(name, view));
    for (const [id, view] of nodes.current) {
      locate(view, (x, y, w) => {
        if (nodes.current.has(id) && w) {
          spots.current.set(id, {x: Math.round(x + w / 2), y: Math.round(y), r: marks.current.get(id)?.tone ? 0 : Math.round(w / 2), ...marks.current.get(id)});
          pushNodes();
        }
      });
    }
  }, [locate, measureSpot, pushNodes]);

  const node = useCallback(
    (id: number, view: Box | null, mark: Mark = {}) => {
      if (view) {
        nodes.current.set(id, view);
        marks.current.set(id, mark);
        measure();
      } else {
        nodes.current.delete(id);
        spots.current.delete(id);
        marks.current.delete(id);
        pushNodes();
      }
    },
    [measure, pushNodes],
  );

  const hold = useCallback(() => {
    holders.current += 1;
    setShown(true);
    pose({paused: false});
    return () => {
      holders.current -= 1;
      // следующий экран берёт шар в том же проходе: гасим, только если не взял никто
      setTimeout(() => {
        if (holders.current === 0) {
          setShown(false);
          pose({paused: true});
        }
      }, 0);
    };
  }, [pose]);

  const rest = useCallback<Sky['rest']>(
    tell => {
      onPlace.current = tell;
      pose({rest: true});
      return () => {
        onPlace.current = null;
        pose({rest: false});
      };
    },
    [pose],
  );

  useEffect(() => pose({dark: t.dark}), [pose, t.dark]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', app => {
      pose({quiet: app !== 'active', paused: app !== 'active' || holders.current === 0});
      if (app === 'background') {
        left.current = true;
      } else if (app === 'active' && left.current) {
        left.current = false;
        // пока VPN включается, сверху бывает окно системы с вопросом: это не «открыли заново»
        if (!state.current.busy) {
          setAtWork(false);
          pose({work: false});
          send({dawn: true});
        }
      }
    });
    return () => sub.remove();
  }, [pose, send]);

  useEffect(() => {
    let alive = true;
    loadSound().then(on => {
      if (alive) {
        setSoundOn(on);
        pose({sound: on});
      }
    });
    return () => {
      alive = false;
    };
  }, [pose]);

  useEffect(() => {
    let alive = true;
    loadBat().then(kind => {
      if (alive) {
        setBatKind(kind);
        pose({bat: kind});
      }
    });
    return () => {
      alive = false;
    };
  }, [pose]);

  const setBat = useCallback(
    (kind: BatKind) => {
      setBatKind(kind);
      saveBat(kind);
      pose({bat: kind});
    },
    [pose],
  );

  const setSound = useCallback(
    (on: boolean) => {
      setSoundOn(on);
      saveSound(on);
      pose({sound: on});
      if (on) {
        send({sound: 'tick'});
      }
    },
    [pose, send],
  );

  const setWorking = useCallback(
    (on: boolean) => {
      setAtWork(on);
      pose({work: on});
      send({sound: 'tick'});
    },
    [pose, send],
  );

  const holding = useCallback(() => held.current, []);

  const revive = () => {
    held.current = false;
    ready.current = false;
    setGlass(false);
    setRound(r => r + 1);
  };

  const hands = useMemo<SkyHands>(() => ({pose, act: send, hold, node, measure, rest, locate, spot, onBat, holding, scroll}), [pose, send, hold, node, measure, rest, locate, spot, onBat, holding, scroll]);
  const value = useMemo<Sky>(() => ({...hands, bat, setBat, glass, sound, setSound, working, setWorking}), [hands, bat, setBat, glass, sound, setSound, working, setWorking]);

  return (
    <SkyContext.Provider value={value}><HandsContext.Provider value={hands}>
      <View ref={root} collapsable={false} style={[styles.fill, {backgroundColor: t.bg}]}>
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[StyleSheet.absoluteFill, {opacity: shown ? 1 : 0, transform: [{translateY: Animated.multiply(scroll, -1)}]}]}>
          <Web
            key={round}
            ref={web}
            testID="sky"
            source={{html: skyHtml, baseUrl: 'https://sky.vampn.local/'}}
            originWhitelist={['*']}
            onMessage={(e: WebViewMessageEvent) => {
              if (e.nativeEvent.data === 'sky:ready') {
                ready.current = true;
                send(state.current);
              } else if (e.nativeEvent.data === 'bat:held' || e.nativeEvent.data === 'bat:free') {
                held.current = e.nativeEvent.data === 'bat:held';
              } else if (e.nativeEvent.data.startsWith('sky:glass')) {
                setGlass(e.nativeEvent.data.endsWith('1'));
              } else if (e.nativeEvent.data.startsWith('sky:bed')) {
                const [x, y] = e.nativeEvent.data.split(' ').slice(1).filter(Boolean).map(Number);
                bed.current = y === undefined ? null : {x, y};
                const now = state.current;
                if (now.h && now.y !== undefined) {
                  onPlace.current?.({y: now.y, h: now.h, goal: now.goal, live: now.live, idle: now.idle, bed: bed.current});
                }
              } else if (e.nativeEvent.data.startsWith('bat:')) {
                hearers.current.forEach(hear => hear(e.nativeEvent.data));
              }
            }}
            onShouldStartLoadWithRequest={req => req.url.startsWith('https://sky.vampn.local') || req.url.startsWith('about:') || req.url.startsWith('data:')}
            javaScriptEnabled
            mediaPlaybackRequiresUserAction={false}
            scrollEnabled={false}
            bounces={false}
            overScrollMode="never"
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            setSupportMultipleWindows={false}
            androidLayerType="hardware"
            onRenderProcessGone={revive}
            onContentProcessDidTerminate={revive}
            style={[styles.fill, {backgroundColor: t.bg}]}
          />
        </Animated.View>
        {children}
      </View>
    </HandsContext.Provider></SkyContext.Provider>
  );
}

/**
 * Место экрана, отведённое шару. Его можно крутить пальцем, от касания по точкам расходится волна;
 * крылана можно нажать, погладить, потянуть и бросить, в том числе с размаху о край экрана.
 * goal - насколько полна луна (0…1), busy - идёт работа (дышит, сигналы чаще), lens - шар притушен под камерой.
 * flow - куда идёт работа: 1 - шар раскручивается и точки загораются снизу вверх, -1 - наоборот; live - VPN включён.
 */
export function SkyStage({goal, busy = false, flow = 0, live = false, idle = false, lens = false, corner = false, style, children}: {
  goal: number;
  busy?: boolean;
  flow?: -1 | 0 | 1;
  live?: boolean;
  /** VPN выключен: вокруг шара тихий красный круг. */
  idle?: boolean;
  lens?: boolean;
  /** Маленький шар в правом верхнем углу, крылана на экране нет. */
  corner?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const sky = useSkyHands();
  const box = useRef<Box>(null);

  useEffect(() => sky.hold(), [sky]);
  useEffect(() => sky.pose({goal, busy, flow, live, idle, lens, corner}), [sky, goal, busy, flow, live, idle, lens, corner]);

  const place = () => {
    if (box.current) {
      sky.locate(box.current, (_x, y, _w, h) => {
        if (h) {
          sky.pose({y: Math.round(y), h: Math.round(h)});
        }
      });
    }
    sky.measure();
  };

  const pan = useMemo(() => {
    let last = 0;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // вбок - крутим шар, вверх и вниз - обычная прокрутка экрана
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
      // отклик сразу, а не когда палец отпустят: так нажимать приятно
      onPanResponderGrant: e => {
        last = 0;
        sky.act({press: [e.nativeEvent.pageX, e.nativeEvent.pageY]});
      },
      onPanResponderMove: (e, g) => {
        sky.act({drag: g.dx - last, pointer: [e.nativeEvent.pageX, e.nativeEvent.pageY]});
        last = g.dx;
      },
      // крылан в руке - вверх и вниз летит он, а не экран
      onPanResponderTerminationRequest: () => !sky.holding(),
      onPanResponderRelease: () => sky.act({drop: true}),
      onPanResponderTerminate: () => sky.act({drop: true}),
    });
  }, [sky]);

  return (
    <View ref={box} onLayout={place} style={style} {...pan.panHandlers}>
      {children}
    </View>
  );
}

/** Кнопка или надпись, до которой крылану есть дело: он виснет на ней или дёргает её, и она качается в ответ. */
export function BatSpot({name, children}: {name: SpotName; children: ReactNode}) {
  const sky = useSkyHands();
  const box = useRef<Box>(null);
  const pull = useRef(new Animated.Value(0)).current;
  const hangs = name !== 'word';
  /** Крылан держится за эту плашку: где его лапки (от середины, px) и крупность рисунка. */
  const [grip, setGrip] = useState<{dx: number; k: number} | null>(null);

  useEffect(() => () => sky.spot(name, null), [sky, name]);
  useEffect(
    () =>
      sky.onBat(what => {
        if (what.startsWith('bat:grip:')) {
          const [id, dx, k] = what.slice(9).split(' ');
          setGrip(id === name ? {dx: Number(dx), k: Number(k)} : null);
          return;
        }
        const mine = what.startsWith('bat:perch') ? what.slice(4) : what === 'bat:thump' ? '' : 'word';
        if (mine === name) {
          Animated.sequence([
            Animated.timing(pull, {toValue: what === 'bat:snap' ? 1.7 : 1, duration: hangs ? 110 : 260, useNativeDriver: true}),
            Animated.spring(pull, {toValue: 0, stiffness: 260, damping: 7, mass: 1, useNativeDriver: true}),
          ]).start();
        }
      }),
    [sky, name, hangs, pull],
  );

  const swing = (to: number) => pull.interpolate({inputRange: [-2, 2], outputRange: [-to * 2, to * 2]});
  const turn = (to: number) => pull.interpolate({inputRange: [-2, 2], outputRange: [`${-to * 2}deg`, `${to * 2}deg`]});
  return (
    <View ref={box} collapsable={false} onLayout={() => sky.spot(name, box.current)} style={styles.spot}>
      <Animated.View style={{transform: hangs ? [{translateY: swing(6)}, {rotate: turn(3)}] : [{translateX: swing(11)}, {rotate: turn(2.4)}]}}>
        {children}
        {grip && hangs ? <Claws dx={grip.dx} k={grip.k} /> : null}
      </Animated.View>
    </View>
  );
}

/**
 * Пальцы крылана спереди на нижнем краю плашки: он висит под ней вниз головой и вцепился - с нашей стороны видны
 * по четыре загнутых пальца с когтями на каждой лапке (большой палец держит плашку сзади, его не видно).
 */
function Claws({dx, k}: {dx: number; k: number}) {
  const u = Math.max(0.8, Math.min(k, 2.5)) * 1.35;
  const w = 34 * u;
  const h = 11 * u;
  return (
    <View pointerEvents="none" style={{position: 'absolute', bottom: -4 * u, left: '50%', marginLeft: dx - w / 2, width: w, height: h}}>
      <Svg width={w} height={h} viewBox="0 0 34 11">
        {[-1, 1].map(side =>
          [0, 1, 2, 3].map(i => {
            const x = 17 + side * (6.2 + (i - 1.5) * 2.1);
            return (
              <Path
                key={side * 10 + i}
                d={`M${x} 11 C${x} 7 ${x} 4.2 ${x + side * 0.5} 3 Q${x + side * 0.9} 1.6 ${x + side * 0.2} 2.4`}
                stroke="#2a1d36"
                strokeWidth={2.6}
                strokeLinecap="round"
                fill="none"
              />
            );
          }),
        )}
        {[-1, 1].map(side =>
          [0, 1, 2, 3].map(i => {
            const x = 17 + side * (6.2 + (i - 1.5) * 2.1);
            return (
              <G key={side * 10 + i}>
                <Path d={`M${x} 11 C${x} 7 ${x} 4.2 ${x + side * 0.5} 3`} stroke="#c2acd6" strokeWidth={1.6} strokeLinecap="round" fill="none" />
                <Path d={`M${x + side * 0.5} 3 Q${x + side * 0.9} 1.6 ${x + side * 0.2} 2.4`} stroke="#f4eef7" strokeWidth={1} strokeLinecap="round" fill="none" />
              </G>
            );
          }),
        )}
      </Svg>
    </View>
  );
}

/** Половина экрана выбора: персонажа крутят пальцем вбок, нажатие выбирает его. */
function BatHalf({kind, label}: {kind: BatKind; label: string}) {
  const t = useTheme();
  const sky = useSky();
  const chosen = sky.bat === kind;
  const choose = useRef(() => undefined as void);
  choose.current = () => {
    sky.act({sound: 'tick'});
    sky.setBat(kind);
  };
  const act = sky.act;
  const pan = useMemo(() => {
    let last = 0;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        last = 0;
        act({twirl: [kind, 0]});
      },
      onPanResponderMove: (_e, g) => {
        act({twirl: [kind, g.dx - last]});
        last = g.dx;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_e, g) => {
        act({twirl: [kind, 0, g.vx]});
        if (Math.hypot(g.dx, g.dy) < 8) {
          choose.current();
        }
      },
      onPanResponderTerminate: () => act({twirl: [kind, 0, 0]}),
    });
  }, [act, kind]);
  return (
    <View testID={`bat-half-${kind}`} style={styles.half} {...pan.panHandlers}>
      <Pressable
        testID={`bat-${kind}`}
        accessibilityRole="radio"
        accessibilityState={{checked: chosen}}
        accessibilityLabel={label}
        hitSlop={12}
        onPress={() => choose.current()}
        style={[styles.name, {borderColor: chosen ? t.signal : t.goldLine, backgroundColor: chosen ? t.signal : t.bg}]}>
        <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{color: chosen ? '#fff' : t.text, fontFamily: t.font.sans, fontSize: 13, lineHeight: 18}}>{label}</Text>
      </Pressable>
    </View>
  );
}

/** Выбор персонажа поверх места шара: девочка сверху, мальчик снизу. */
export function BatPick() {
  const {pose} = useSky();
  useEffect(() => {
    pose({duo: true});
    return () => pose({duo: false});
  }, [pose]);
  return (
    <View testID="login-bat" accessibilityRole="radiogroup" style={styles.fill}>
      {BATS.map(b => (
        <BatHalf key={b.value} kind={b.value} label={b.label[0].toUpperCase() + b.label.slice(1)} />
      ))}
    </View>
  );
}

let nextNode = 1;

/** Точка, к которой от шара тянется нить: ставится вокруг кнопки или устройства. tag - имя нити, tone - её вид. */
export function ThreadEnd({children, style, tag, tone, power}: {children: ReactNode; style?: StyleProp<ViewStyle>} & Mark) {
  const sky = useSkyHands();
  const id = useRef(0);
  const box = useRef<Box>(null);
  if (!id.current) {
    id.current = nextNode++;
  }
  useEffect(() => {
    const key = id.current;
    return () => sky.node(key, null);
  }, [sky]);
  useEffect(() => {
    if (box.current && tone) {
      sky.node(id.current, box.current, {tag, tone});
    }
  }, [sky, tag, tone]);
  return (
    <View ref={box} collapsable={false} onLayout={() => sky.node(id.current, box.current, {tag, tone, power})} style={style}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({fill: {flex: 1}, spot: {flexShrink: 1}, half: {flex: 1, alignItems: 'flex-end', justifyContent: 'flex-start', paddingHorizontal: 16, paddingTop: 14}, name: {paddingVertical: 4, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1}});
