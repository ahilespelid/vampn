import {useEffect, useRef} from 'react';
import {Alert, AppState, Linking, Platform} from 'react-native';

import {useAuth} from './auth';
import {takeIncoming} from './files';
import {describeError} from './format';
import {keyTitle, shareCodeFrom} from './keysModel';
import {switchToNewKey} from './tunnelSession';

/**
 * Ключ от друга, с которым открыли vampn: ссылка https://…/share/КОД или vampn://share/КОД, файл .vampn
 * («открыть с помощью»), текст из «Поделиться». Ключ сразу принимается. Работает только у вошедшего:
 * открыли без входа - ключ примется сразу после входа (Android хранит, с чем открыли приложение).
 */
export function useIncomingKeys() {
  const {api, refreshUser} = useAuth();
  const seen = useRef(new Set<string>());

  useEffect(() => {
    let alive = true;
    const handle = async (text: string | null | undefined) => {
      const code = text ? shareCodeFrom(text) : null;
      if (!alive || !code || seen.current.has(code)) {
        return;
      }
      seen.current.add(code);
      try {
        const key = await api.redeemShare(code);
        await switchToNewKey(key.name);
        await refreshUser().catch(() => undefined);
        Alert.alert('Ключ добавлен', `«${keyTitle(key)}» включается большой кнопкой на главном экране.`);
      } catch (e) {
        seen.current.delete(code);   // не было связи: ту же ссылку можно открыть ещё раз
        Alert.alert('Ключ не принят', describeError(e));
      }
    };
    // Android: всё, с чем открыли (ссылка, файл, «Поделиться»), отдаёт свой модуль; iPhone - ссылки через Linking
    const check = () => (Platform.OS === 'android' ? takeIncoming().then(handle) : Linking.getInitialURL().then(handle).catch(() => undefined));
    check();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && Platform.OS === 'android') {
        check();
      }
    });
    const links = Platform.OS === 'ios' ? Linking.addEventListener('url', e => handle(e.url)) : null;
    return () => {
      alive = false;
      sub.remove();
      links?.remove();
    };
  }, [api, refreshUser]);
}
