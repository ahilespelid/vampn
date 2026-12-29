import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Platform} from 'react-native';

import {ApiClient, normalizeBaseUrl, type LinkState, type LoginResult, type SessionUser} from './api';
import {defaultAppState, loadAppState, saveAppState, type AppState} from './appStore';
import {deviceHeaders} from './deviceId';
import {clearLog, pushTrace} from './serverLog';
import {dropTunnel} from './tunnelSession';
import {forgetTokens} from './keyCache';
import type {ThemeMode} from './theme';

type AuthValue = {
  ready: boolean;
  apiUrl: string;
  themeMode: ThemeMode;
  user: SessionUser | null;
  api: ApiClient;
  /** Связь с сервером по итогам последнего запроса. */
  link: LinkState;
  /** Сколько раз связь возвращалась после обрыва: экраны по этому счётчику загружают данные заново. */
  reconnects: number;
  /** Проверяет связь запросом к серверу; результат попадает в `link`. */
  checkLink: () => Promise<void>;
  /** Почта последнего входа на этом телефоне. */
  lastEmail: string;
  /** Письмо с кодом известной почте; ответ - через сколько секунд можно попросить ещё раз. */
  requestCode: (email: string) => Promise<number>;
  /** Вход по коду; с паролем - ещё и новый пароль этой почты. */
  verifyCode: (email: string, code: string, password?: string) => Promise<void>;
  /** Вход по паролю. null - вошли; число - это суперадмин, код ушёл на почту: повторить с кодом, новое письмо через столько секунд. */
  passwordLogin: (email: string, password: string, code?: string) => Promise<number | null>;
  /** Выйти: встроенный туннель разрывается сразу, затем закрывается сессия на сервере. */
  signOut: () => Promise<void>;
  /** Перечитать пользователя (роль и «мои ключи») с сервера. */
  refreshUser: () => Promise<void>;
  /** Покупка подписки с экрана входа: код на любую почту и вход по нему (новой почте сервер заводит учётку). */
  buyRequest: (email: string) => Promise<number>;
  buyVerify: (email: string, code: string, password?: string) => Promise<void>;
  /** Пользователь, которого вернул сервер (после загрузки чека ключ уже выдан). */
  applyUser: (user: SessionUser) => void;
  /** Окно выбора подписки и оплаты: открывается само при ответе 402 и из личного кабинета. */
  /** months - срок уже выбран: окно сразу выставляет счёт. */
  paywall: {account: string; months?: number} | null;
  openPaywall: (account?: string, months?: number) => void;
  closePaywall: () => void;
  setApiUrl: (raw: string) => Promise<string>;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
};

/** Пауза между письмами, если сервер её не назвал. */
const RESEND_SECONDS = 30;

const AuthContext = createContext<AuthValue | null>(null);

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error('useAuth вне AuthProvider');
  }
  return value;
}

function deviceInfo() {
  return {platform: (Platform.OS === 'ios' ? 'ios' : 'android') as 'ios' | 'android', name: `${Platform.OS} ${Platform.Version}`};
}

export function AuthProvider({children}: {children: ReactNode}) {
  const [state, setState] = useState<AppState>(defaultAppState);
  const [ready, setReady] = useState(false);
  const [link, setLink] = useState<LinkState>('ok');
  const [reconnects, setReconnects] = useState(0);
  const [paywall, setPaywall] = useState<AuthValue['paywall']>(null);
  const linkRef = useRef<LinkState>('ok');
  const stateRef = useRef<AppState>(defaultAppState);

  // Итог каждого запроса к серверу. Возврат связи после обрыва считается, чтобы экраны перезагрузились сами.
  const handleLink = useCallback((next: LinkState) => {
    if (linkRef.current !== 'ok' && next === 'ok') {
      setReconnects(count => count + 1);
    }
    linkRef.current = next;
    setLink(next);
  }, []);

  // Сброс без отсчёта возврата: при выходе и смене сервера прежнее состояние связи не нужно.
  const resetLink = useCallback(() => {
    linkRef.current = 'ok';
    setLink('ok');
    clearLog(); // журнал обмена относится к прежнему входу и серверу
  }, []);

  // Журнал живёт, пока открыто приложение; при размонтировании чистится, чтобы не тянуть записи в новый сеанс.
  useEffect(() => clearLog, []);

  const commit = useCallback((state0: AppState) => {
    const was = stateRef.current;
    const next = {...state0, lastEmail: state0.user?.email ?? was.user?.email ?? was.lastEmail};
    stateRef.current = next;
    setState(next);
    saveAppState(next).catch(() => undefined);
  }, []);

  const clearSession = useCallback(() => {
    // без входа ключ не должен работать: встроенный туннель разрывается и при выходе, и при отзыве сессии сервером
    dropTunnel();
    forgetTokens().catch(() => undefined);
    setPaywall(null);
    resetLink();
    commit({...stateRef.current, token: null, expiresAt: null, user: null});
  }, [commit, resetLink]);

  const api = useMemo(
    () =>
      new ApiClient({
        baseUrl: state.apiUrl,
        getToken: () => stateRef.current.token,
        onUnauthorized: clearSession,
        onPaymentRequired: (account: string) => setPaywall({account}),
        onLink: handleLink,
        onTrace: pushTrace,
        device: deviceHeaders,
      }),
    [state.apiUrl, clearSession, handleLink],
  );

  const checkLink = useCallback(async () => {
    try {
      await api.health();
    } catch {
      // состояние связи обновит сам клиент
    }
  }, [api]);

  useEffect(() => {
    let active = true;
    loadAppState().then(async loaded => {
      if (!active) {
        return;
      }
      stateRef.current = loaded;
      setState(loaded);
      setReady(true);
      if (!loaded.token) {
        return;
      }
      const expired = loaded.expiresAt ? new Date(loaded.expiresAt).getTime() < Date.now() : false;
      if (expired) {
        clearSession();
        return;
      }
      // Сессия проверяется в фоне: без связи вход остаётся, при отказе сервера (401) он сбрасывается.
      const client = new ApiClient({
        baseUrl: loaded.apiUrl,
        getToken: () => stateRef.current.token,
        onUnauthorized: clearSession,
        onLink: handleLink,
        device: deviceHeaders,
      });
      try {
        const {expires_at, ...me} = await client.me();
        if (active && stateRef.current.token) {
          commit({...stateRef.current, user: me, expiresAt: expires_at ?? stateRef.current.expiresAt});
        }
      } catch {
        // нет связи: остаёмся с сохранённой сессией
      }
    });
    return () => {
      active = false;
    };
  }, [clearSession, commit, handleLink]);

  const requestCode = useCallback(
    async (email: string) => {
      return (await api.requestCode(email.trim())).resend_in ?? RESEND_SECONDS;
    },
    [api],
  );

  const enter = useCallback(
    (result: LoginResult) => commit({...stateRef.current, token: result.token, expiresAt: result.expires_at, user: result.user}),
    [commit],
  );

  const verifyCode = useCallback(
    async (email: string, code: string, password?: string) => enter(await api.verify(email.trim(), code, deviceInfo(), password)),
    [api, enter],
  );

  const passwordLogin = useCallback(
    async (email: string, password: string, code?: string) => {
      const result = await api.login(email.trim(), password, deviceInfo(), code);
      if ('code_required' in result) {
        return result.resend_in;
      }
      enter(result);
      return null;
    },
    [api, enter],
  );

  const signOut = useCallback(async () => {
    // Выход не ждёт сервер: туннель рвётся сразу, сессия в телефоне закрывается, и открывается экран входа
    // даже без интернета. Сервер узнаёт о выходе в фоне, если доступен (сессия на нём и так истечёт сама).
    const token = stateRef.current.token;
    clearSession();
    if (token) {
      api.logout(token).catch(() => undefined);
    }
  }, [api, clearSession]);

  const buyRequest = useCallback(
    async (email: string) => {
      return (await api.buyRequest(email.trim())).resend_in ?? RESEND_SECONDS;
    },
    [api],
  );

  const buyVerify = useCallback(
    async (email: string, code: string, password?: string) => enter(await api.buyVerify(email.trim(), code, deviceInfo(), password)),
    [api, enter],
  );

  const applyUser = useCallback(
    (user: SessionUser) => {
      if (stateRef.current.token) {
        commit({...stateRef.current, user});
      }
    },
    [commit],
  );

  const openPaywall = useCallback((account?: string, months?: number) => setPaywall({account: account ?? '', months}), []);
  const closePaywall = useCallback(() => setPaywall(null), []);

  const refreshUser = useCallback(async () => {
    if (!stateRef.current.token) {
      return;
    }
    const {expires_at, ...me} = await api.me();
    if (stateRef.current.token) {
      commit({...stateRef.current, user: me, expiresAt: expires_at ?? stateRef.current.expiresAt});
    }
  }, [api, commit]);

  const setApiUrl = useCallback(
    async (raw: string) => {
      const normalized = normalizeBaseUrl(raw);
      if (!normalized) {
        throw new Error('Неверный адрес сервера');
      }
      if (normalized !== stateRef.current.apiUrl) {
        if (stateRef.current.token) {
          await dropTunnel();
          try {
            await api.logout();
          } catch {
            // старый сервер может быть недоступен
          }
        }
        resetLink();
        commit({...stateRef.current, apiUrl: normalized, token: null, expiresAt: null, user: null});
      }
      return normalized;
    },
    [api, commit, resetLink],
  );

  const setThemeMode = useCallback(
    async (mode: ThemeMode) => {
      commit({...stateRef.current, themeMode: mode});
    },
    [commit],
  );

  const value = useMemo<AuthValue>(
    () => ({
      ready,
      apiUrl: state.apiUrl,
      themeMode: state.themeMode,
      user: state.user,
      api,
      link,
      reconnects,
      checkLink,
      lastEmail: state.lastEmail,
      requestCode,
      verifyCode,
      passwordLogin,
      signOut,
      refreshUser,
      buyRequest,
      buyVerify,
      applyUser,
      paywall,
      openPaywall,
      closePaywall,
      setApiUrl,
      setThemeMode,
    }),
    [
      ready,
      state.apiUrl,
      state.themeMode,
      state.user,
      api,
      link,
      reconnects,
      checkLink,
      state.lastEmail,
      requestCode,
      verifyCode,
      passwordLogin,
      signOut,
      refreshUser,
      buyRequest,
      buyVerify,
      applyUser,
      paywall,
      openPaywall,
      closePaywall,
      setApiUrl,
      setThemeMode,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
