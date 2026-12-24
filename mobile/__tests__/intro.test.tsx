import AsyncStorage from '@react-native-async-storage/async-storage';
import {Animated, DeviceEventEmitter, Platform, Text} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';

import type {ApiClient, Epigraph} from '../src/api';
import introHtml from '../src/intro/introHtml';
import {INTRO_DONE} from '../src/intro/IntroOverlay';
import {introWithEpigraph, loadIntroPrefs, sameEpigraph} from '../src/intro/introPrefs';
import {IntroHost, useIntroControl} from '../src/intro/useIntro';
import {shareMessage, shareWebLink} from '../src/files';

const verse: Epigraph = {title: 'Ночь', author: 'Рама IIII', lines: ['первая', '', 'последняя </script><b>'], updated_at: null};

// анимации в тестах заканчиваются сразу
jest.spyOn(Animated, 'timing').mockImplementation(() => ({start: (cb?: (r: {finished: boolean}) => void) => cb?.({finished: true}), stop: () => {}, reset: () => {}}) as never);

const flush = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(() => resolve(undefined), 0));
  });

function api(epigraph: Epigraph | null | Error) {
  return {epigraph: jest.fn(async () => {
    if (epigraph instanceof Error) {
      throw epigraph;
    }
    return epigraph;
  })} as unknown as ApiClient;
}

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

test('Android: первый запуск без сети, пропуск, повторный запуск и ручной показ', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  let r!: ReactTestRenderer.ReactTestRenderer;
  const launch = async () => {
    await act(async () => {
      r = ReactTestRenderer.create(<IntroHost api={api(new Error('offline'))} ready><Probe /></IntroHost>);
    });
  };
  try {
    await launch();
    expect(ids(r, 'intro-flight')).toHaveLength(1);
    expect(ids(r, 'intro-web')).toHaveLength(0);
    await act(async () => ids(r, 'intro-skip')[0].props.onPress());
    await act(async () => r.unmount());
    await launch();
    expect(ids(r, 'intro')).toHaveLength(0);
    await act(async () => control?.replay());
    expect(ids(r, 'intro-flight')).toHaveLength(1);
    await act(async () => r.unmount());
    await launch();
    expect(ids(r, 'intro')).toHaveLength(0);
  } finally {
    await act(async () => r.unmount());
    platform.restore();
  }
});

test('Android: после первого кадра заставка успевает показать эпиграф', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  let r!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      r = ReactTestRenderer.create(<IntroHost api={api(verse)} ready><Probe /></IntroHost>);
    });
    await act(async () => DeviceEventEmitter.emit('vampnFlight', 'playing'));
    await act(async () => DeviceEventEmitter.emit('vampnFlight', 'ended'));
    expect(ids(r, 'intro-verse')).toHaveLength(1);
    expect(ids(r, 'verse-heading')[0]?.props.children).toBe('Ночь');
    expect(ids(r, 'verse-line-0')[0]?.props.children).toBe('первая');
    expect(ids(r, 'verse-line-2')[0]?.props.children).toBe('последняя </script><b>');
    expect(ids(r, 'verse-author')[0]?.props.children).toBe('Рама IIII');
    await act(async () => {jest.advanceTimersByTime(8500);});
    expect(ids(r, 'intro-title')).toHaveLength(1);
    expect(ids(r, 'intro-verse')).toHaveLength(0);
    expect(ids(r, 'intro-title')[0].props.accessibilityLabel).toBe('vampn');
    await act(async () => {jest.advanceTimersByTime(3000);});
    expect(ids(r, 'intro')).toHaveLength(0);
  } finally {
    await act(async () => r.unmount());
    jest.useRealTimers();
    platform.restore();
  }
});

test('Android: обычный запуск не ждёт WebView, полная заставка доступна из настроек', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  let r!: ReactTestRenderer.ReactTestRenderer;
  try {
    await AsyncStorage.setItem('@vampn/intro', JSON.stringify({enabled: true, epigraph: verse}));
    await act(async () => {
      r = ReactTestRenderer.create(<IntroHost api={api(verse)} ready><Probe /></IntroHost>);
    });
    expect(ids(r, 'intro-web')).toHaveLength(0);
    expect(control?.enabled).toBe(false);
    await act(async () => control?.replay());
    expect(ids(r, 'intro-flight')).toHaveLength(1);
    expect(ids(r, 'intro-cover')).toHaveLength(1);
    await act(async () => DeviceEventEmitter.emit('vampnFlight', 'playing'));
    expect(ids(r, 'intro-cover')).toHaveLength(0);
    expect(ids(r, 'intro-flight')).toHaveLength(1);
    expect((await loadIntroPrefs()).enabled).toBe(false);
  } finally {
    await act(async () => r.unmount());
    platform.restore();
  }
});

test('заставка при запуске: стих из памяти, свежий с сервера запоминается; конец - заставка уходит', async () => {
  await AsyncStorage.setItem('@vampn/intro', JSON.stringify({enabled: true, epigraph: verse}));
  const fresh = {...verse, lines: ['новый стих']};
  const client = api(fresh);
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(<IntroHost api={client} ready><Probe /></IntroHost>);
  });
  await flush();
  const web = ids(r, 'intro-web');
  expect(web).toHaveLength(1);
  expect(ids(r, 'intro')[0].props.style).toEqual(expect.arrayContaining([expect.objectContaining({paddingBottom: expect.any(Number)})]));
  expect(web[0].props.source.html).toContain('"lines":["первая","","последняя');
  expect(client.epigraph).toHaveBeenCalledTimes(1);
  expect((await loadIntroPrefs()).epigraph?.lines).toEqual(['новый стих']);
  await act(async () => web[0].props.onMessage({nativeEvent: {data: INTRO_DONE}}));
  await flush();
  expect(ids(r, 'intro-web')).toHaveLength(0);
  // «показать ещё раз» из настроек
  await act(async () => control?.replay());
  expect(ids(r, 'intro-web')).toHaveLength(1);
  const again = ids(r, 'intro-web')[0];
  expect(again.props.source.html).toContain('новый стих');
  await act(async () => {
    expect(again.props.onShouldStartLoadWithRequest({url: 'vampn-intro://done'})).toBe(false);
  });
  await flush();
  expect(ids(r, 'intro-web')).toHaveLength(0);
  await act(async () => control?.replay());
  await act(async () => ids(r, 'intro-skip')[0].props.onPress());
  await flush();
  expect(ids(r, 'intro-web')).toHaveLength(0);
  await act(async () => r.unmount());
});

test('заставка выключена в настройках - сразу приложение; сервер недоступен - не мешает', async () => {
  await AsyncStorage.setItem('@vampn/intro', JSON.stringify({enabled: false, epigraph: null}));
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(<IntroHost api={api(new Error('нет связи'))} ready><Probe /></IntroHost>);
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
