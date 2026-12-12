import {useEffect, useMemo, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, Easing, LayoutAnimation, Platform, Pressable, Text, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';

import type {Epigraph} from './api';
import {fontStyle, useTheme} from './theme';
import {Card, Label} from './ui';

/** Стихи набираются системным шрифтом с засечками курсивом: Georgia на iPhone, serif (Noto Serif) на Android. */
const SERIF = Platform.select({ios: 'Georgia', default: 'serif'});
/** Строк видно в свёрнутой карточке. */
const PREVIEW = 2;
/** Пауза между строками при раскрытии, мс. */
const STAGGER = 85;

type Row = {key: string; text: string; gap: boolean; index: number; last: boolean};

/** Строки эпиграфа для показа: '' - разрыв строфы; index - номер строки текста (для очереди анимации). */
export function epigraphRows(lines: string[]): Row[] {
  const total = lines.filter(l => l !== '').length;
  let i = 0;
  return lines.map((text, k) => {
    if (text === '') {
      return {key: `g${k}`, text, gap: true, index: -1, last: false};
    }
    const index = i++;
    return {key: `l${k}`, text, gap: false, index, last: index === total - 1};
  });
}

/**
 * Карточка «эпиграф» на экране «Сервис». Свёрнута - название, подпись и первые строки; «читать целиком» раскрывает
 * карточку, остальные строки проступают по одной снизу вверх, последняя вспыхивает алым. «свернуть» - обратно.
 */
export function EpigraphCard({epigraph}: {epigraph: Epigraph}) {
  const t = useTheme();
  const rows = useMemo(() => epigraphRows(epigraph.lines), [epigraph.lines]);
  const count = rows.filter(r => !r.gap).length;
  const [open, setOpen] = useState(false);
  const [calm, setCalm] = useState(false);
  // на каждую строку своё значение 0..1: прозрачность, подъём и лёгкое увеличение
  const values = useMemo(() => Array.from({length: count}, (_, i) => new Animated.Value(i < PREVIEW ? 1 : 0)), [count]);
  const flare = useRef(new Animated.Value(0)).current;
  const turn = useRef(new Animated.Value(0)).current;
  const running = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setCalm)
      .catch(() => undefined);
  }, []);

  const toggle = () => {
    running.current?.stop();
    const next = !open;
    LayoutAnimation.configureNext(
      next
        ? {duration: 420, create: {type: 'easeInEaseOut', property: 'opacity'}, update: {type: 'spring', springDamping: 0.82}}
        : LayoutAnimation.Presets.easeInEaseOut,
    );
    setOpen(next);
    Animated.timing(turn, {toValue: next ? 1 : 0, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true}).start();
    if (!next) {
      values.forEach((v, i) => v.setValue(i < PREVIEW ? 1 : 0));
      flare.setValue(0);
      return;
    }
    if (calm) {
      values.forEach(v => v.setValue(1));
      flare.setValue(1);
      return;
    }
    const lines = values
      .slice(PREVIEW)
      .map(v => Animated.timing(v, {toValue: 1, duration: 620, easing: Easing.out(Easing.cubic), useNativeDriver: true}));
    running.current = Animated.sequence([
      Animated.delay(160),
      Animated.stagger(STAGGER, lines),
      Animated.sequence([
        Animated.timing(flare, {toValue: 1.6, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: true}),
        Animated.spring(flare, {toValue: 1, friction: 4, tension: 90, useNativeDriver: true}),
      ]),
    ]);
    running.current.start();
  };

  const serif = {fontFamily: SERIF, fontStyle: 'italic' as const};
  const shown = open ? rows : rows.filter(r => !r.gap && r.index < PREVIEW);

  return (
    <Card style={{gap: 10, overflow: 'hidden'}}>
      <View testID="epigraph-card" style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}}>
        <Label>эпиграф</Label>
        {epigraph.author ? (
          <Text style={{color: t.signalSoft, fontFamily: t.font.mono, fontSize: 12, letterSpacing: 1.5, textTransform: 'uppercase'}}>{epigraph.author}</Text>
        ) : null}
      </View>
      {epigraph.title ? (
        <Text style={{color: t.text, ...serif, fontWeight: '700', fontSize: 22, lineHeight: 28}}>{epigraph.title}</Text>
      ) : null}
      <View style={{gap: 4, paddingTop: 2}}>
        {shown.map(r => {
          if (r.gap) {
            return <View key={r.key} style={{height: 10}} />;
          }
          const v = values[r.index];
          const preview = !open && r.index === PREVIEW - 1 && count > PREVIEW;
          const lift = v.interpolate({inputRange: [0, 1], outputRange: [12, 0]});
          const scale = r.last
            ? flare.interpolate({inputRange: [0, 1, 1.6], outputRange: [1, 1, 1.12]})
            : v.interpolate({inputRange: [0, 1], outputRange: [0.97, 1]});
          return (
            <Animated.Text
              key={r.key}
              style={{
                color: r.last ? t.signalSoft : t.text,
                ...serif,
                fontSize: r.last ? 19 : 16,
                lineHeight: r.last ? 28 : 24,
                fontWeight: r.last ? '700' : '400',
                letterSpacing: r.last ? 0.6 : 0,
                opacity: preview ? 0.45 : v,
                transform: [{translateY: lift}, {scale}],
                textShadowColor: r.last && open ? t.signal : 'transparent',
                textShadowRadius: r.last && open ? 12 : 0,
                alignSelf: r.last ? 'flex-start' : undefined,
              }}>
              {r.text}
            </Animated.Text>
          );
        })}
      </View>
      {count > PREVIEW || epigraph.title ? (
        <Pressable
          onPress={toggle}
          testID="epigraph-toggle"
          accessibilityRole="button"
          hitSlop={8}
          style={{alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44}}>
          <Text style={{color: t.signalSoft, ...fontStyle(t, 'mono', '600'), fontSize: 12, letterSpacing: 1.5, textTransform: 'uppercase'}}>
            {open ? 'свернуть' : 'читать целиком'}
          </Text>
          <Animated.View style={{transform: [{rotate: turn.interpolate({inputRange: [0, 1], outputRange: ['0deg', '180deg']})}]}}>
            <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
              <Path d="M6 9l6 6 6-6" stroke={t.signalSoft} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </Animated.View>
        </Pressable>
      ) : null}
    </Card>
  );
}
