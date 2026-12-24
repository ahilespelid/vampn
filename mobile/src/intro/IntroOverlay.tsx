import {useCallback, useEffect, useMemo, useRef, useState, type ForwardRefExoticComponent, type RefAttributes} from 'react';
import {Animated, DeviceEventEmitter, Easing, Platform, Pressable, requireNativeComponent, StyleSheet, Text, useWindowDimensions, View, type ViewProps} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {WebView, type WebViewMessageEvent} from 'react-native-webview';
import type {AndroidWebViewProps, IOSWebViewProps, ShouldStartLoadRequest} from 'react-native-webview/lib/WebViewTypes';

import type {Epigraph} from '../api';
import {BatMark} from '../night';
import {introWithEpigraph} from './introPrefs';

type WebHandle = {injectJavaScript: (js: string) => void};
// типы WebView в библиотеке выбираются по платформе (.ios.d.ts без свойств Android): здесь нужны свойства обеих
const Web = WebView as unknown as ForwardRefExoticComponent<IOSWebViewProps & AndroidWebViewProps & RefAttributes<WebHandle>>;

export const INTRO_DONE = 'vampn:intro-done';
const Flight = requireNativeComponent<ViewProps>('VampnFlight');

function verseDuration(verse: Epigraph) {
  return Math.min(28000, 5400 + 340 * (verse.lines.filter(Boolean).length + 1));
}

function Credits({verse}: {verse: Epigraph | null}) {
  const {width, height} = useWindowDimensions();
  const {top, bottom} = useSafeAreaInsets();
  const duration = verse ? verseDuration(verse) : 2600;
  const clock = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(clock, {toValue: duration, duration, easing: Easing.linear, useNativeDriver: true});
    animation.start();
    return () => animation.stop();
  }, [clock, duration]);
  const fade = (start: number, ms: number) => clock.interpolate({
    inputRange: [start, start + ms], outputRange: [0, 1], extrapolate: 'clamp',
  });
  if (!verse) {
    return (
      <View style={[styles.shade, {justifyContent: 'flex-end', paddingBottom: Math.max(84, height * 0.13)}]}>
        <View accessible accessibilityLabel="vampn" testID="intro-title" style={{flexDirection: 'row'}}>
          {Array.from('vampn', (letter, i) => {
            const opacity = fade(i * 120, 1050);
            const translateY = opacity.interpolate({inputRange: [0, 0.5, 1], outputRange: [32, 5, 0]});
            return <Animated.Text key={letter} allowFontScaling={false}
              style={[styles.title, {opacity, transform: [{translateY}], fontSize: Math.min(68, width * 0.17)}]}>{letter}</Animated.Text>;
          })}
        </View>
        <Animated.Text allowFontScaling={false} style={[styles.subtitle, {opacity: fade(800, 1150)}]}>YOUR NETWORK.</Animated.Text>
      </View>
    );
  }
  const count = verse.lines.filter(Boolean).length;
  const step = (duration - 5400) / (count + 1);
  const space = height - top - bottom - 120;
  const size = Math.min(26, space / (count * 1.36 + (verse.lines.length - count) * 0.65 + 4.5));
  const meta = {fontSize: size * 0.78, lineHeight: size * 1.4};
  let index = 0;
  return (
    <View style={[styles.shade, {paddingTop: top + 20, paddingBottom: 80}]}>
      <Animated.View testID="intro-verse" style={{width: '92%', opacity: clock.interpolate({
        inputRange: [0, duration - 900, duration], outputRange: [1, 1, 0],
      })}}>
        {!!verse.title && <Animated.Text numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}
          testID="verse-heading" style={[styles.meta, meta, {opacity: fade(0, 900), marginBottom: size * 0.6}]}>{verse.title}</Animated.Text>}
        {verse.lines.map((line, i) => {
          if (!line) return <View key={i} style={{height: size * 0.65}} />;
          const opacity = fade(700 + index++ * step, 1250);
          const translateY = opacity.interpolate({inputRange: [0, 1], outputRange: [7, 0]});
          return <Animated.Text key={i} testID={`verse-line-${i}`} allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit
            style={[styles.verse, index === count && styles.last, {fontSize: size, lineHeight: size * 1.36, opacity, transform: [{translateY}]}]}>{line}</Animated.Text>;
        })}
        {!!verse.author && <Animated.Text numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}
          testID="verse-author" style={[styles.meta, meta, {opacity: fade(700 + count * step, 1100), marginTop: size * 0.8}]}>{verse.author}</Animated.Text>}
      </Animated.View>
    </View>
  );
}

function AndroidFlight({verse, finish}: {verse: Epigraph | null; finish: () => void}) {
  const [phase, setPhase] = useState<'loading' | 'playing' | 'verse' | 'title'>('loading');
  const [shown, setShown] = useState<Epigraph | null>(null);
  const latest = useRef(verse);
  latest.current = verse;
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('vampnFlight', (state: string) => {
      if (state === 'playing') setPhase('playing');
      if (state === 'error') finish();
      if (state === 'ended') {
        setShown(latest.current);
        setPhase(latest.current?.lines.some(Boolean) ? 'verse' : 'title');
      }
    });
    return () => sub.remove();
  }, [finish]);
  useEffect(() => {
    if (phase === 'playing') return;
    const ms = phase === 'loading' ? 4000 : phase === 'verse' && shown ? verseDuration(shown) : 2600;
    const timer = setTimeout(phase === 'verse' ? () => setPhase('title') : finish, ms);
    return () => clearTimeout(timer);
  }, [phase, shown, finish]);
  return (
    <Pressable onPress={finish} style={styles.web} accessibilityLabel="Пропустить заставку">
      <Flight testID="intro-flight" style={StyleSheet.absoluteFill} />
      {phase === 'loading' && <LaunchCover />}
      {phase === 'verse' && shown && <Credits key="verse" verse={shown} />}
      {phase === 'title' && <Credits key="title" verse={null} />}
    </Pressable>
  );
}

export function LaunchCover() {
  return (
    <View pointerEvents="none" testID="intro-cover" style={[StyleSheet.absoluteFill, styles.cover]}>
      <BatMark width={116} />
    </View>
  );
}
// Сцене с эпиграфом нужно больше 12 с. Ограничиваем отдельно ожидание первого кадра.
export const INTRO_MAX_MS = 45000;

/**
 * Заставка при запуске - та же, что на сайте: крылан летит от луны, проступает эпиграф, встаёт надпись vampn.
 * Нажатие - пропустить. Конец - сигнал страницы vampn:intro-done; тогда заставка гаснет и под ней уже приложение.
 */
export function IntroOverlay({epigraph, fresh, onDone}: {
  /** Стих, который был при запуске (из памяти телефона). */
  epigraph: Epigraph | null;
  /** Свежий стих с сервера, если пришёл, пока крылан ещё летит. */
  fresh?: Epigraph | null;
  onDone: () => void;
}) {
  const android = Platform.OS === 'android';
  const html = useMemo(() => android ? '' : introWithEpigraph(require('./introHtml').default, epigraph), [android, epigraph]);
  const {bottom, left, right} = useSafeAreaInsets();
  const opacity = useRef(new Animated.Value(1)).current;
  const web = useRef<WebHandle>(null);
  const finished = useRef(false);

  const finish = useCallback(() => {
    if (finished.current) {
      return;
    }
    finished.current = true;
    Animated.timing(opacity, {toValue: 0, duration: 240, useNativeDriver: true}).start(() => onDone());
  }, [opacity, onDone]);

  useEffect(() => {
    const timer = setTimeout(finish, android ? INTRO_MAX_MS : 12000);
    return () => clearTimeout(timer);
  }, [finish, android]);

  useEffect(() => {
    if (fresh !== undefined) {
      const json = JSON.stringify(fresh ? {title: fresh.title, author: fresh.author, lines: fresh.lines} : null);
      web.current?.injectJavaScript(`window.vampnSetEpigraph && window.vampnSetEpigraph(${json}); true;`);
    }
  }, [fresh]);

  const onMessage = (e: WebViewMessageEvent) => {
    if (e.nativeEvent.data === INTRO_DONE) {
      finish();
    }
  };

  return (
    <Animated.View testID="intro" style={[StyleSheet.absoluteFill, styles.box, {opacity, paddingBottom: bottom, paddingLeft: left, paddingRight: right}]}>
      {android ? <AndroidFlight verse={fresh === undefined ? epigraph : fresh} finish={finish} /> : <Web
        ref={web}
        testID="intro-web"
        source={{html, baseUrl: 'https://intro.vampn.local/'}}
        originWhitelist={['*']}
        onMessage={onMessage}
        onShouldStartLoadWithRequest={(req: ShouldStartLoadRequest) => {
          if (req.url.startsWith('vampn-intro:')) {
            finish();
            return false;
          }
          return req.url.startsWith('https://intro.vampn.local') || req.url.startsWith('about:') || req.url.startsWith('data:');
        }}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        setSupportMultipleWindows={false}
        allowsInlineMediaPlayback
        androidLayerType="hardware"
        onError={finish}
        onHttpError={finish}
        onRenderProcessGone={finish}
        onContentProcessDidTerminate={finish}
        style={styles.web}
      />}
      <Pressable accessibilityRole="button" testID="intro-skip" onPress={finish}
        style={[styles.skip, {bottom: bottom + 12, right: right + 16}]}>
        <Text style={styles.caption}>Пропустить</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  shade: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#09030ad9'},
  verse: {fontFamily: 'CormorantGaramond-MediumItalic', color: '#fff2e4', textAlign: 'center', includeFontPadding: false},
  last: {fontFamily: 'CormorantGaramond-SemiBold', color: '#ff7885'},
  meta: {fontFamily: 'CormorantGaramond-SemiBold', textTransform: 'uppercase', textAlign: 'center', color: '#efc065', letterSpacing: 2, includeFontPadding: false},
  title: {fontFamily: 'CormorantGaramond-SemiBold', marginHorizontal: 5, color: '#efd192'},
  subtitle: {color: '#e6c6a3', fontSize: 11, letterSpacing: 5, marginTop: 8},
  cover: {backgroundColor: '#190912', alignItems: 'center', justifyContent: 'center'},
  box: {backgroundColor: '#040205', zIndex: 100, elevation: 100},
  web: {flex: 1, backgroundColor: '#040205'},
  skip: {position: 'absolute', backgroundColor: '#230e16', borderRadius: 22, minHeight: 46, justifyContent: 'center', paddingHorizontal: 20},
  caption: {color: '#efd192', fontSize: 15},
});
