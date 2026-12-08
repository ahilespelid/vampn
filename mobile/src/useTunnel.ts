import {useCallback, useEffect, useRef, useState} from 'react';

import {describeError} from './format';
import {TUNNEL_DOWN, tunnelAvailable, tunnelConnect, tunnelDisconnect, tunnelStatus, type TunnelStatus} from './tunnel';

const POLL_MS = 2000;

/** Состояние встроенного туннеля: опрос раз в пару секунд, пока экран открыт, и команды «подключить / отключить». */
export function useTunnel() {
  const available = tunnelAvailable();
  const [status, setStatus] = useState<TunnelStatus>(TUNNEL_DOWN);
  const [busy, setBusy] = useState<'' | 'connect' | 'disconnect'>('');
  const [error, setError] = useState('');
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    if (!available) {
      return;
    }
    try {
      const next = await tunnelStatus();
      if (alive.current) {
        setStatus(next);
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
    async (name: string, conf: string) => {
      setBusy('connect');
      setError('');
      try {
        await tunnelConnect(name, conf);
      } catch (e) {
        setError(describeError(e));
      } finally {
        setBusy('');
        await refresh();
      }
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

  return {available, status, busy, error, connect, disconnect};
}
