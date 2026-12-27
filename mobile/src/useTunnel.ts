import {useCallback, useEffect, useRef, useState} from 'react';

import {describeError} from './format';
import {TUNNEL_DOWN, tunnelAvailable, tunnelConnect, tunnelDisconnect, tunnelLog, tunnelStatus, type TunnelStatus} from './tunnel';
import {rememberTunnelKey} from './tunnelSession';

const POLL_MS = 2000;

/** Состояние встроенного туннеля: опрос раз в пару секунд, пока экран открыт, и команды «подключить / отключить». */
export function useTunnel() {
  const available = tunnelAvailable();
  const [status, setStatus] = useState<TunnelStatus>(TUNNEL_DOWN);
  const [busy, setBusy] = useState<'' | 'connect' | 'disconnect'>('');
  const [error, setError] = useState('');
  /** Когда впервые увидели «подключено» (мс): по нему понятно, что рукопожатия слишком долго нет. */
  const [upSince, setUpSince] = useState<number | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const [logBusy, setLogBusy] = useState(false);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    if (!available) {
      return;
    }
    try {
      const next = await tunnelStatus();
      if (alive.current) {
        setStatus(next);
        setUpSince(prev => (next.state === 'up' ? prev ?? Date.now() : null));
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
    async (name: string, conf: string, servers?: Parameters<typeof tunnelConnect>[2]): Promise<boolean> => {
      setBusy('connect');
      setError('');
      let ok = false;
      try {
        await tunnelConnect(name, conf, servers);
        await rememberTunnelKey(name);
        ok = true;
      } catch (e) {
        setError(describeError(e));
      } finally {
        setBusy('');
        await refresh();
      }
      return ok;
    },
    [refresh],
  );

  const disconnect = useCallback(async () => {
    setBusy('disconnect');
    setError('');
    try {
      await tunnelDisconnect();
    } catch (e) {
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
