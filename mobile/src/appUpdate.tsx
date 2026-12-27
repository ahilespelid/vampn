import AsyncStorage from '@react-native-async-storage/async-storage';
import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {AppState, Platform} from 'react-native';
import {record} from './diagnostics';

import {getNativeVampnUpdate} from '../specs/NativeVampnUpdate';
import type {ApiClient, AppRelease} from './api';
import {describeError} from './format';

/** Что знает о себе установленное приложение (NativeVampnUpdate.info). */
export type InstalledInfo = {version: string; code: number; canInstall: boolean; silent: boolean; sdk: number; pending: string};

export type UpdatePhase =
  | 'off' // нет обновлятеля (iPhone, Expo Go)
  | 'idle'
  | 'checking'
  | 'latest' // стоит последняя версия
  | 'available' // вышла новая, ждём нажатия
  | 'downloading'
  | 'ready' // скачано и проверено, поставится, когда приложение уйдёт в фон
  | 'installing'
  | 'permission' // нужно разрешить vampn ставить обновления
  | 'error';

export type UpdateState = {
  phase: UpdatePhase;
  installed: InstalledInfo | null;
  release: AppRelease | null;
  error: string;
  auto: boolean;
  /** Только что поставленная версия: главный экран один раз покажет «Обновлено». */
  updated: string | null;
};

/** Первая проверка - сразу после запуска, дальше раз в 15 минут (после ошибки - через 5). */
export const FIRST_CHECK_MS = 5 * 1000;
export const CHECK_EVERY_MS = 15 * 60 * 1000;
export const RETRY_MS = 5 * 60 * 1000;
/** Какую версию человек поставил кнопкой: после перезапуска по ней видно, что обновление встало. */
const ASKED = '@vampn/update-asked';
const PREFS = '@vampn/update';

/** Версия a новее b (X.Y.Z, недостающие части - нули; мусор - ноль). */
export function newerVersion(a: string, b: string): boolean {
  const parse = (v: string) => v.split('.').map(p => Number.parseInt(p, 10) || 0);
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length, 3); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) {
      return d > 0;
    }
  }
  return false;
}

/** Текст состояния для экрана настроек. */
export function updateLabel(s: UpdateState): string {
  const v = s.release?.version ?? '';
  switch (s.phase) {
    case 'off':
      return Platform.OS === 'ios' ? 'На iPhone vampn обновляется через App Store или TestFlight.' : 'Обновление здесь недоступно.';
    case 'checking':
      return 'Проверяю, есть ли новая версия…';
    case 'latest':
      return 'Стоит последняя версия.';
    case 'available':
      return `Вышла версия ${v}.`;
    case 'downloading':
      return `Скачиваю версию ${v}…`;
    case 'ready':
      return s.auto
        ? `Версия ${v} скачана: поставится сама, когда вы свернёте vampn${s.installed?.silent ? '' : ' (система спросит «Установить»)'}.`
        : `Версия ${v} скачана и проверена.`;
    case 'installing':
      return `Ставлю версию ${v}: vampn закроется на секунду, включённый VPN поднимется снова.`;
    case 'permission':
      return `Версия ${v} готова. Разрешите vampn ставить обновления - это нужно один раз.`;
    case 'error':
      return s.error;
    default:
      return '';
  }
}

/** Чем кончилась проверка: есть новая версия, стоит последняя, не получилось, обновлять нечем. */
export type UpdateAnswer = 'offer' | 'latest' | 'fail' | 'off';

type UpdateControl = UpdateState & {
  /** Только посмотреть, есть ли новая версия: качать начнёт нажатие. */
  look: () => Promise<UpdateAnswer>;
  check: () => void;
  installNow: () => void;
  setAuto: (on: boolean) => void;
  allowInstalls: () => void;
  /** «Обновлено» показали. */
  seen: () => void;
};

const UpdateContext = createContext<UpdateControl | null>(null);

export function useAppUpdate(): UpdateControl | null {
  return useContext(UpdateContext);
}

/**
 * Обновление Android: проверяет сервер vampn (/v1/app/latest); нашлась новая версия - на главном экране появляется квадратик
 * (UpdateSquare). После нажатия качает её, сверяет SHA-256 и подпись и ставит. С включённым «обновлять автоматически» качает сам
 * и ставит, когда приложение уходит в фон.
 */
export function UpdateProvider({api, children}: {api: ApiClient; children: ReactNode}) {
  const native = getNativeVampnUpdate();
  const [state, setState] = useState<UpdateState>({phase: native ? 'idle' : 'off', installed: null, release: null, error: '', auto: false, updated: null});
  const stateRef = useRef(state);
  stateRef.current = state;
  const path = useRef<string | null>(null);
  /** Скачанное - этой версии. */
  const pathOf = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Проверка, которая идёт сейчас: вторую рядом не начинаем. */
  const going = useRef<Promise<UpdateAnswer> | null>(null);

  const patch = useCallback((p: Partial<UpdateState>) => setState(s => ({...s, ...p})), []);

  const install = useCallback(async () => {
    if (!native || !path.current) {
      return;
    }
    try {
      patch({phase: 'installing', error: ''});
      await AsyncStorage.setItem(ASKED, pathOf.current);
      record('install');
      const out = await native.install(path.current);
      if (out === 'permission') {
        record('permission');
        patch({phase: 'permission'});
      }
    } catch (e) {
      record('installError', e);
      patch({phase: 'error', error: `Обновление не поставилось: ${describeError(e)}`});
    }
  }, [native, patch]);

  const go = useCallback(
    async (manual: boolean, look: boolean): Promise<UpdateAnswer> => {
      if (!native) {
        return 'off';
      }
      const offered = !manual && stateRef.current.phase === 'available';
      if (timer.current) {
        clearTimeout(timer.current);
      }
      let next = CHECK_EVERY_MS;
      let downloading = false;
      try {
        if (look && stateRef.current.phase !== 'available') {
          patch({phase: 'checking', error: ''});
        }
        if (manual) {
          patch({phase: stateRef.current.release ? 'downloading' : 'checking', error: ''});
        }
        const installed = JSON.parse(await native.info()) as InstalledInfo;
        patch({installed});
        record('check');
        const release = await api.appLatest('android');
        if (!release.version || !release.url || !release.sha256 || !newerVersion(release.version, installed.version)) {
          patch({phase: 'latest', release: null});
          return 'latest';
        }
        patch({release});
        if (pathOf.current !== release.version) {
          path.current = null;
        }
        if (!stateRef.current.auto && !manual) {
          patch({phase: 'available', error: ''});
          return 'offer';
        }
        patch({phase: 'downloading', error: ''});
        downloading = true;
        record('download');
        path.current = await native.download(release.url, release.sha256, release.size ?? 0);
        pathOf.current = release.version;
        record('ready');
        patch({phase: installed.canInstall ? 'ready' : 'permission'});
        if (manual && installed.canInstall) {
          await install();
        }
        return 'offer';
      } catch (e) {
        record(downloading ? 'downloadError' : 'checkError', e);
        const text = describeError(e);
        next = RETRY_MS;
        // сервер ещё берёт файл с GitHub - скоро будет готов
        if (text.includes('PREPARING')) {
          next = 2 * 60 * 1000;
        }
        // новая версия уже найдена, не удалась только очередная проверка - продолжаем её предлагать
        patch(offered ? {phase: 'available'} : {phase: 'error', error: `Не удалось обновить: ${text.replace('PREPARING: ', '')}`, ...(manual ? {} : {release: null})});
        return offered ? 'offer' : 'fail';
      } finally {
        going.current = null;
        timer.current = setTimeout(() => again.current(), next);
      }
    },
    [api, install, native, patch],
  );

  const run = useCallback((manual: boolean, look = false) => (going.current ??= go(manual, look)), [go]);
  const again = useRef<() => void>(() => undefined);
  again.current = () => run(false);

  useEffect(() => {
    if (!native) {
      return undefined;
    }
    let alive = true;
    AsyncStorage.getItem(PREFS)
      .then(raw => {
        if (alive && raw) {
          patch({auto: (JSON.parse(raw) as {auto?: boolean}).auto === true});
        }
      })
      .catch(() => undefined);
    // поставили кнопкой и запустились уже новыми
    AsyncStorage.getItem(ASKED)
      .then(async asked => {
        const installed = asked ? (JSON.parse(await native.info()) as InstalledInfo) : null;
        if (alive && asked && installed && !newerVersion(asked, installed.version)) {
          patch({updated: installed.version});
        }
      })
      .catch(() => undefined);
    timer.current = setTimeout(() => run(false), FIRST_CHECK_MS);
    // скачанное ставится, когда приложение свернули: так обновление не обрывает работу на экране
    const sub = AppState.addEventListener('change', app => {
      const s = stateRef.current;
      if (app === 'background' && s.phase === 'ready' && s.auto) {
        install();
      }
      // система спросила «Установить», а человек отказался: предлагаем снова
      if (app === 'active' && s.phase === 'installing') {
        patch({phase: 'ready'});
      }
      if (app === 'active' && s.phase === 'permission') {
        native
          .info()
          .then(raw => {
            const info = JSON.parse(raw) as InstalledInfo;
            if (info.canInstall) {
              patch({installed: info, phase: 'ready'});
              // обновить человек уже попросил, второй раз нажимать не нужно
              if (!s.auto) {
                install();
              }
            }
          })
          .catch(() => undefined);
      }
    });
    return () => {
      alive = false;
      sub.remove();
      if (timer.current) {
        clearTimeout(timer.current);
      }
    };
  }, [install, native, patch, run]);

  const control = useMemo<UpdateControl>(
    () => ({
      ...state,
      look: () => run(false, true),
      check: () => run(true),
      installNow: () => (path.current ? install() : run(true)),
      setAuto: (on: boolean) => {
        patch({auto: on});
        AsyncStorage.setItem(PREFS, JSON.stringify({auto: on})).catch(() => undefined);
      },
      allowInstalls: () => {
        native?.openInstallSettings().catch(() => undefined);
      },
      seen: () => {
        patch({updated: null});
        AsyncStorage.removeItem(ASKED).catch(() => undefined);
      },
    }),
    [install, native, patch, run, state],
  );

  return <UpdateContext.Provider value={control}>{children}</UpdateContext.Provider>;
}
