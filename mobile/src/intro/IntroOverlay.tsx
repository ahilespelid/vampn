import {useCallback, useEffect, useMemo, useRef, type ForwardRefExoticComponent, type RefAttributes} from 'react';
import {Animated, StyleSheet} from 'react-native';
import {WebView, type WebViewMessageEvent} from 'react-native-webview';
import type {AndroidWebViewProps, IOSWebViewProps, ShouldStartLoadRequest} from 'react-native-webview/lib/WebViewTypes';

import type {Epigraph} from '../api';
import introHtml from './introHtml';
import {introWithBat, introWithEpigraph} from './introPrefs';
import {useSky, type Place} from '../sky/Sky';
import {useAwake} from '../awake';

type WebHandle = {injectJavaScript: (js: string) => void};
// типы WebView в библиотеке выбираются по платформе (.ios.d.ts без свойств Android): здесь нужны свойства обеих
const Web = WebView as unknown as ForwardRefExoticComponent<IOSWebViewProps & AndroidWebViewProps & RefAttributes<WebHandle>>;

export const INTRO_DONE = 'vampn:intro-done';
const INTRO_READY = 'vampn:intro-ready';
/** Заставка начала уходить: шар под ней до этого спал, чтобы телефон рисовал что-то одно. */
const INTRO_LEAVE = 'vampn:intro-leave';
/** Заставка не дошла до конца сама (страница зависла, нет WebGL) - приложение откроется через столько. */
export const INTRO_MAX_MS = 45000;

/**
 * Заставка при запуске: крылан летит от луны, проступает эпиграф, встаёт надпись vampn. Крылан тот же, что на шаре
 * под заставкой, и последний её кадр совпадает с экраном под ней.
 * Нажатие - пропустить. Конец - сигнал страницы vampn:intro-done; тогда заставка гаснет и под ней уже приложение.
 */
export function IntroOverlay({epigraph, fresh, onDone}: {
  /** Стих, который был при запуске (из памяти телефона). */
  epigraph: Epigraph | null;
  /** Свежий стих с сервера, если пришёл, пока крылан ещё летит. */
  fresh?: Epigraph | null;
  onDone: () => void;
}) {
  const opacity = useRef(new Animated.Value(1)).current;
  const web = useRef<WebHandle>(null);
  const finished = useRef(false);

  const sky = useSky();
  const {rest, act} = sky;
  const bat = sky.bat ?? 'he';
  const html = useMemo(() => introWithEpigraph(introWithBat(introHtml, bat), epigraph), [bat, epigraph]);
  const place = useRef<Place | null>(null);
  // свёрнутое приложение заставку не рисует: она стоит и ждёт
  const awake = useAwake();
  const awakeRef = useRef(awake);
  awakeRef.current = awake;
  const tellPlace = useCallback(() => {
    if (place.current) {
      web.current?.injectJavaScript(`window.vampnStage && window.vampnStage(${JSON.stringify(place.current)}); true;`);
    }
    web.current?.injectJavaScript(`window.vampnIntroHold && window.vampnIntroHold(${awakeRef.current ? 'false' : 'true'}); true;`);
  }, []);
  useEffect(() => {
    web.current?.injectJavaScript(`window.vampnIntroHold && window.vampnIntroHold(${awake ? 'false' : 'true'}); true;`);
  }, [awake]);
  useEffect(
    () =>
      rest(p => {
        place.current = p;
        tellPlace();
      }),
    [rest, tellPlace],
  );

  const finish = useCallback(() => {
    if (finished.current) {
      return;
    }
    finished.current = true;
    Animated.timing(opacity, {toValue: 0, duration: 700, useNativeDriver: true}).start(() => onDone());
  }, [opacity, onDone]);

  useEffect(() => {
    const timer = setTimeout(finish, INTRO_MAX_MS);
    return () => clearTimeout(timer);
  }, [finish]);

  useEffect(() => {
    if (fresh !== undefined) {
      const json = JSON.stringify(fresh ? {title: fresh.title, author: fresh.author, lines: fresh.lines} : null);
      web.current?.injectJavaScript(`window.vampnSetEpigraph && window.vampnSetEpigraph(${json}); true;`);
    }
  }, [fresh]);

  const onMessage = (e: WebViewMessageEvent) => {
    if (e.nativeEvent.data === INTRO_READY) {
      tellPlace();
    } else if (e.nativeEvent.data === INTRO_LEAVE) {
      act({stir: true});
    } else if (e.nativeEvent.data === INTRO_DONE) {
      finish();
    }
  };

  return (
    <Animated.View testID="intro" style={[StyleSheet.absoluteFill, styles.box, {opacity}]}>
      <Web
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
        mediaPlaybackRequiresUserAction={false}
        androidLayerType="hardware"
        onError={finish}
        onHttpError={finish}
        onRenderProcessGone={finish}
        onContentProcessDidTerminate={finish}
        style={styles.web}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: {backgroundColor: '#040205', zIndex: 100, elevation: 100},
  web: {flex: 1, backgroundColor: '#040205'},
});
