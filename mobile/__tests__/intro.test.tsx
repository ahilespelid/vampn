import AsyncStorage from '@react-native-async-storage/async-storage';
import {Animated, Text} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';

import type {Epigraph} from '../src/api';
import introHtml from '../src/intro/introHtml';
import {INTRO_DONE} from '../src/intro/IntroOverlay';
import {introWithBat, introWithEpigraph, loadIntroPrefs, sameEpigraph} from '../src/intro/introPrefs';
import {IntroHost, useIntroControl} from '../src/intro/useIntro';
import {shareMessage, shareWebLink} from '../src/files';
import {skyHtml} from '../src/sky/skyHtml';

const verse: Epigraph = {title: 'Ночь', author: 'Рама IIII', lines: ['первая', '', 'последняя </script><b>'], updated_at: null};

// анимации в тестах заканчиваются сразу
jest.spyOn(Animated, 'timing').mockImplementation(() => ({start: (cb?: (r: {finished: boolean}) => void) => cb?.({finished: true}), stop: () => {}, reset: () => {}}) as never);

const flush = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(() => resolve(undefined), 0));
  });

let control: ReturnType<typeof useIntroControl> | null = null;
function Probe() {
  control = useIntroControl();
  return <Text>приложение</Text>;
}

/** Первый узел с testID (заглушка WebView даёт два: обёртку и View). */
function ids(r: ReactTestRenderer.ReactTestRenderer, id: string) {
  const all = r.root.findAll(n => n.props.testID === id);
  return all.length ? [all[0]] : [];
}

beforeEach(async () => {
  await AsyncStorage.clear();
  control = null;
});

test('заставка: та же страница, что на сайте; стих подставляется безопасно', () => {
  expect(introHtml).toContain('id="vp-intro"');
  expect(introHtml).toContain("page: 'app'");
  expect(introHtml).toContain('/*EPIGRAPH*/null/*EPIGRAPH*/');
  expect(introHtml).toContain('vampn:intro-done');
  const html = introWithEpigraph(introHtml, verse);
  expect(html).not.toContain('/*EPIGRAPH*/null');
  expect(html).toContain('"title":"Ночь"');
  expect(html).not.toContain('последняя </script>');   // строка стиха не закрывает тег скрипта
  expect(sameEpigraph(verse, {...verse, updated_at: '2026-12-20'})).toBe(true);
  expect(sameEpigraph(verse, null)).toBe(false);
});

test('заставка при запуске: без стиха, даже если он остался в памяти; конец - заставка уходит', async () => {
  await AsyncStorage.setItem('@vampn/intro', JSON.stringify({enabled: true, epigraph: verse}));
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(<IntroHost><Probe /></IntroHost>);
  });
  await flush();
  const web = ids(r, 'intro-web');
  expect(web).toHaveLength(1);
  expect(web[0].props.source.html).not.toContain('первая');
  await act(async () => web[0].props.onMessage({nativeEvent: {data: INTRO_DONE}}));
  await flush();
  expect(ids(r, 'intro-web')).toHaveLength(0);
  // «показать ещё раз» из настроек
  await act(async () => control?.replay());
  expect(ids(r, 'intro-web')).toHaveLength(1);
  const again = ids(r, 'intro-web')[0];
  expect(again.props.source.html).not.toContain('первая');
  expect(again.props.onShouldStartLoadWithRequest({url: 'vampn-intro://done'})).toBe(false);
  await flush();
  expect(ids(r, 'intro-web')).toHaveLength(0);
  await act(async () => r.unmount());
});

test('в заставке прилетает тот, кого выбрали', () => {
  expect(introHtml).toContain("window.VAMPN_BAT = /*BAT*/'he'/*BAT*/;");
  expect(introWithBat(introHtml, 'she')).toContain("window.VAMPN_BAT = 'she';");
  expect(introHtml).toContain('puppet.be(window.VAMPN_BAT)');
});

test('заставка выключена в настройках - сразу приложение', async () => {
  await AsyncStorage.setItem('@vampn/intro', JSON.stringify({enabled: false, epigraph: null}));
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(<IntroHost><Probe /></IntroHost>);
  });
  await flush();
  expect(ids(r, 'intro-web')).toHaveLength(0);
  expect(ids(r, 'intro-wait')).toHaveLength(0);
  expect(control?.enabled).toBe(false);
  await act(async () => control?.setEnabled(true));
  expect((await loadIntroPrefs()).enabled).toBe(true);
  await act(async () => r.unmount());
});

test('ссылка и сообщение для друга из файла .vampn', () => {
  const file = {server: 'https://vamp.new.litewms.ru/', code: 'vampn://share/AbC_def-1234567890xyz', expires_at: '2026-12-27T10:00:00Z'};
  expect(shareWebLink(file)).toBe('https://vamp.new.litewms.ru/share/AbC_def-1234567890xyz');
  expect(shareMessage(file)).toContain('https://vamp.new.litewms.ru/share/AbC_def-1234567890xyz');
  expect(shareMessage(file)).toContain('27 декабря');
});

test('крылан заставки и крылан на шаре - один и тот же: запасной снимок совпадает', () => {
  const art = /var BAT_ART = (\{[^}]+\})/.exec(skyHtml)?.[1];
  expect(art).toContain('data:image/webp;base64,');
  expect(introHtml).toContain(art);
});
