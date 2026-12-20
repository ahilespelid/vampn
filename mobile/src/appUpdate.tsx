import AsyncStorage from '@react-native-async-storage/async-storage';
import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {AppState, Platform} from 'react-native';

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
};

/** Первая проверка - через минуту после запуска, дальше раз в 6 часов (после ошибки - через час). */
export const FIRST_CHECK_MS = 60 * 1000;
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
export const RETRY_MS = 60 * 60 * 1000;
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

type UpdateControl = UpdateState & {
  check: () => void;
  installNow: () => void;
  setAuto: (on: boolean) => void;
  allowInstalls: () => void;
};

const UpdateContext = createContext<UpdateControl | null>(null);

export function useAppUpdate(): UpdateControl | null {
  return useContext(UpdateContext);
}

/**
 * Автообновление Android: проверяет сервер vampn (/v1/app/latest), сам качает новую версию, сверяет SHA-256 и подпись
 * и ставит её, когда приложение уходит в фон (на Android 12+ без вопросов). Выключатель «обновлять автоматически» в настройках.
 */
export function UpdateProvider({api, children}: {api: ApiClient; children: ReactNode}) {
  const native = getNativeVampnUpdate();
  const [state, setState] = useState<UpdateState>({phase: native ? 'idle' : 'off', installed: null, release: null, error: '', auto: true});
  const stateRef = useRef(state);
  stateRef.current = state;
  const path = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);

  const patch = useCallback((p: Partial<UpdateState>) => setState(s => ({...s, ...p})), []);

  const install = useCallback(async () => {
    if (!native || !path.current) {
      return;
    }
    try {
      patch({phase: 'installing', error: ''});
      const out = await native.install(path.current);
      if (out === 'permission') {
        patch({phase: 'permission'});
      }
    } catch (e) {
      patch({phase: 'error', error: `Обновление не поставилось: ${describeError(e)}`});
    }
  }, [native, patch]);

  const run = useCallback(
    async (manual: boolean) => {
      if (!native || busy.current) {
        return;
      }
      busy.current = true;
      if (timer.current) {
        clearTimeout(timer.current);
      }
      let next = CHECK_EVERY_MS;
      try {
        if (manual) {
          patch({phase: 'checking', error: ''});
        }
        const installed = JSON.parse(await native.info()) as InstalledInfo;
        patch({installed});
        const release = await api.appLatest('android');
        if (!release.version || !release.url || !release.sha256 || !newerVersion(release.version, installed.version)) {
          patch({phase: 'latest', release: release.version ? release : null});
          return;
        }
        patch({release});
        if (!stateRef.current.auto && !manual) {
          patch({phase: 'idle'});
          return;
        }
        patch({phase: 'downloading', error: ''});
        path.current = await native.download(release.url, release.sha256, release.size ?? 0);
        patch({phase: installed.canInstall ? 'ready' : 'permission'});
        if (manual && installed.canInstall) {
          await install();
        }
      } catch (e) {
        const text = describeError(e);
        next = RETRY_MS;
        // сервер ещё берёт файл с GitHub - скоро будет готов
        if (text.includes('PREPARING')) {
          next = 2 * 60 * 1000;
        }
        patch({phase: 'error', error: `Не удалось проверить обновление: ${text.replace('PREPARING: ', '')}`});
      } finally {
        busy.current = false;
        timer.current = setTimeout(() => run(false), next);
      }
    },
    [api, install, native, patch],
  );

  useEffect(() => {
    if (!native) {
      return undefined;
    }
    let alive = true;
    AsyncStorage.getItem(PREFS)
      .then(raw => {
        if (alive && raw) {
          patch({auto: (JSON.parse(raw) as {auto?: boolean}).auto !== false});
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
      if (app === 'active' && s.phase === 'permission') {
        native
          .info()
          .then(raw => {
            const info = JSON.parse(raw) as InstalledInfo;
            if (info.canInstall) {
              patch({installed: info, phase: 'ready'});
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
      check: () => run(true),
      installNow: () => (path.current ? install() : run(true)),
      setAuto: (on: boolean) => {
        patch({auto: on});
        AsyncStorage.setItem(PREFS, JSON.stringify({auto: on})).catch(() => undefined);
      },
      allowInstalls: () => {
        native?.openInstallSettings().catch(() => undefined);
      },
    }),
    [install, native, patch, run, state],
  );

  return <UpdateContext.Provider value={control}>{children}</UpdateContext.Provider>;
}
