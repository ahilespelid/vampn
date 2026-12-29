import {useCallback, useEffect, useRef, useState} from 'react';

import type {IncomingKey} from './api';
import {useAuth} from './auth';
import {scanQr} from './files';
import {describeError} from './format';
import {shareCodeFrom} from './keysModel';

/** Что сказать, если в поле не ключ vampn. */
export const NOT_A_KEY = 'Это не ключ vampn. Попросите прислать ключ из приложения vampn: «Ключи», «Скопировать» или QR-код.';

/**
 * Приём ключа: его вставили в поле (как любой текст) или отсканировали QR-код. В поле ключ - появляется «Сохранить»,
 * сервер сразу отдаёт ключ этому человеку.
 */
export function usePasteKey(active: boolean, onAccepted: (key: IncomingKey) => void) {
  const {api} = useAuth();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const done = useRef(onAccepted);
  done.current = onAccepted;

  useEffect(() => {
    if (!active) {
      setTyped('');
      setFailed('');
    }
  }, [active]);

  const type = useCallback((value: string) => {
    setTyped(value);
    setFailed('');
  }, []);

  const code = shareCodeFrom(typed);
  // чужой текст на экран не выводим, только что это не ключ
  const error = failed || (typed.trim() && !code ? NOT_A_KEY : '');

  const save = useCallback(async () => {
    if (!code) {
      return;
    }
    setBusy(true);
    setFailed('');
    try {
      done.current(await api.redeemShare(code));
    } catch (e) {
      setFailed(describeError(e));
    } finally {
      setBusy(false);
    }
  }, [api, code]);

  const scan = useCallback(async () => {
    try {
      const text = await scanQr();
      if (text) {
        type(text.trim());
      }
    } catch {
      setFailed('Сканер на этом телефоне недоступен. Откройте обычную камеру и наведите её на QR-код.');
    }
  }, [type]);

  return {typed, type, ready: !!code, busy, error, save, scan};
}
