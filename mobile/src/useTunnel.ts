import {useCallback, useEffect, useRef, useState} from 'react';

import {Platform} from 'react-native';
import {useAuth} from './auth';
import {record} from './diagnostics';
import {routedConfig} from './routes';
import {describeError} from './format';
import {TUNNEL_DOWN, tunnelAvailable, tunnelConnect, tunnelDisconnect, tunnelLog, tunnelStatus, type TunnelStatus} from './tunnel';
import {rememberTunnelKey} from './tunnelSession';

const POLL_MS = 2000;

/** Состояние встроенного туннеля: опрос раз в пару секунд, пока экран открыт, и команды «подключить / отключить». */
export function useTunnel() {
  const {apiUrl, user, api} = useAuth();
  const available = tunnelAvailable();
  const [status, setStatus] = useState<TunnelStatus>(TUNNEL_DOWN);
  const [busy, setBusy] = useState<'' | 'connect' | 'disconnect'>('');
  const [error, setError] = useState('');
  /** Когда впервые увидели «подключено» (мс): по нему понятно, что рукопожатия слишком долго нет. */
  const [upSince, setUpSince] = useState<number | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const [logBusy, setLogBusy] = useState(false);
  const alive = useRef(true);
  const poll = useRef(0);

  const last = useRef<TunnelStatus | null>(null);
  const refresh = useCallback(async () => {
    if (!available) {
      return;
    }
    const request = ++poll.current;
    try {
      const next = await tunnelStatus();
      if (alive.current && request === poll.current) {
        const prev = last.current;
        if (next.state !== prev?.state) {
          if (next.state === 'up') record('connected');
          if (prev && next.state === 'down') record('disconnected');
          if (next.state === 'error') record('statusError');
        }
        last.current = next;
        setStatus(next);
        setUpSince(since => (next.state === 'up' ? since ?? Date.now() : null));
      }
    } catch {
      // опрос не должен ронять экран: следующая попытка через пару секунд
    }
  }, [available]);

  useEffect(() => {
    alive.current = true;
    refresh();
    const timer = available ? setInterval(refresh, POLL_MS) : undefined;
    return () => {
      alive.current = false;
      if (timer) {
        clearInterval(timer);
      }
    };
  }, [available, refresh]);

  const connect = useCallback(
    async (name: string, conf: string): Promise<boolean> => {
      ++poll.current;
      setBusy('connect');
      setError('');
      let ok = false;
      try {
        if (!alive.current) return false;
        record(last.current?.state === 'up' && last.current.name !== name ? 'change' : 'connect');
        await tunnelConnect(name, conf, () => routedConfig(Platform.OS, apiUrl, user, api, name, conf));
        await rememberTunnelKey(name);
        ok = true;
      } catch (e) {
        record('connectError', e);
        setError(describeError(e));
      } finally {
        setBusy('');
        await refresh();
      }
      return ok;
    },
    [refresh, apiUrl, user, api],
  );

  const disconnect = useCallback(async () => {
    ++poll.current;
    setBusy('disconnect');
    setError('');
    try {
      record('disconnect');
      await tunnelDisconnect();
    } catch (e) {
      record('disconnectError', e);
      setError(describeError(e));
    } finally {
      setBusy('');
      await refresh();
    }
  }, [refresh]);

  const loadLog = useCallback(async () => {
    setLogBusy(true);
    try {
      const text = await tunnelLog();
      if (alive.current) {
        setLog(text || 'Журнал пуст: туннель ещё ничего не записал.');
      }
    } catch (e) {
      if (alive.current) {
        setLog(`Не удалось прочитать журнал: ${describeError(e)}`);
      }
    } finally {
      if (alive.current) {
        setLogBusy(false);
      }
    }
  }, []);

  const hideLog = useCallback(() => setLog(null), []);

  return {available, status, busy, error, setError, connect, disconnect, upSince, log, logBusy, loadLog, hideLog};
}
