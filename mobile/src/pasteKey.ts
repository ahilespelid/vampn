import Clipboard from '@react-native-clipboard/clipboard';
import {useCallback, useEffect, useRef, useState} from 'react';

import type {IncomingKey} from './api';
import {useAuth} from './auth';
import {describeError} from './format';
import {shareCodeFrom} from './keysModel';

/** Приём ключа: его скопировали у того, кто даёт, и вставили здесь. Сервер сразу отдаёт ключ этому человеку. */
export function usePasteKey(active: boolean, onAccepted: (key: IncomingKey) => void) {
  const {api} = useAuth();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const done = useRef(onAccepted);
  done.current = onAccepted;

  useEffect(() => {
    if (!active) {
      setTyped('');
      setError('');
    }
  }, [active]);

  const type = useCallback((value: string) => {
    setTyped(value);
    setError('');
  }, []);

  const redeem = useCallback(
    async (raw: string) => {
      const code = shareCodeFrom(raw);
      if (!code) {
        setError('Это не ключ vampn. Скопируйте его целиком');
        return;
      }
      setBusy(true);
      setError('');
      try {
        done.current(await api.redeemShare(code));
      } catch (e) {
        setError(describeError(e));
      } finally {
        setBusy(false);
      }
    },
    [api],
  );

  /** Взять скопированное; это ключ - принять сразу. */
  const paste = useCallback(async () => {
    const text = (await Clipboard.getString().catch(() => '')) || '';
    if (!text.trim()) {
      setError('Сначала скопируйте ключ');
      return;
    }
    if (!shareCodeFrom(text)) {
      // чужой текст на экран не выводим: в буфере бывает что угодно
      setError('Скопирован не ключ vampn');
      return;
    }
    setTyped(text.trim());
    await redeem(text);
  }, [redeem]);

  return {typed, type, busy, error, redeem, paste};
}
