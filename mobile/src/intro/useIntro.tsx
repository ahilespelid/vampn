import {createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode} from 'react';
import {StyleSheet, View} from 'react-native';

import type {ApiClient, Epigraph} from '../api';
import {IntroOverlay, LaunchCover} from './IntroOverlay';
import {startupIntro, saveIntroPrefs, sameEpigraph, validEpigraph, type IntroPrefs} from './introPrefs';

type IntroControl = {
  /** Показывать ли заставку при запуске (настройка). */
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  /** Показать заставку ещё раз сейчас. */
  replay: () => void;
};

const IntroContext = createContext<IntroControl>({enabled: true, setEnabled: () => undefined, replay: () => undefined});

export function useIntroControl(): IntroControl {
  return useContext(IntroContext);
}

/**
 * Android показывает заставку при первом запуске, iOS по настройке. Повтор доступен вручную.
 * Стих берётся из памяти телефона сразу, свежий с сервера подставляется, пока крылан летит, и запоминается на следующий раз.
 */
export function IntroHost({api, ready, children}: {api: ApiClient; ready: boolean; children: ReactNode}) {
  const [prefs, setPrefs] = useState<IntroPrefs | null>(null);
  const [showing, setShowing] = useState(true);
  const [round, setRound] = useState(0);
  /** Стих этого показа: страница заставки строится с ним один раз (свежий потом подставляется, без перезагрузки страницы). */
  const [shown, setShown] = useState<Epigraph | null>(null);
  const [fresh, setFresh] = useState<Epigraph | null | undefined>(undefined);
  const prefsRef = useRef<IntroPrefs | null>(null);
  prefsRef.current = prefs;
  const fetched = useRef(false);

  useEffect(() => {
    startupIntro().then(({prefs: p, show}) => {
      setShown(p.epigraph);
      setPrefs(p);
      if (!show) {
        setShowing(false);
      }
    });
  }, []);

  useEffect(() => {
    if (!ready || !prefs || fetched.current) {
      return;
    }
    fetched.current = true;
    api
      .epigraph()
      .then(e => {
        const value = validEpigraph(e) ? e : null;
        if (!sameEpigraph(value, prefs.epigraph)) {
          setFresh(value);
          const next = {...prefs, epigraph: value};
          setPrefs(next);
          saveIntroPrefs(next);
        }
      })
      .catch(() => undefined);   // нет связи или старый сервер: остаётся стих из памяти
  }, [api, ready, prefs]);

  const setEnabled = useCallback(
    (on: boolean) => {
      setPrefs(p => {
        const next = {...(p ?? {enabled: true, epigraph: null}), enabled: on};
        saveIntroPrefs(next);
        return next;
      });
    },
    [],
  );
  const replay = useCallback(() => {
    setFresh(undefined);
    setShown(prefsRef.current?.epigraph ?? null);
    setRound(r => r + 1);
    setShowing(true);
  }, []);
  const onDone = useCallback(() => setShowing(false), []);

  return (
    <IntroContext.Provider value={{enabled: prefs?.enabled !== false, setEnabled, replay}}>
      {children}
      {showing ? (
        prefs ? (
          <IntroOverlay key={round} epigraph={shown} fresh={round === 0 ? fresh : undefined} onDone={onDone} />
        ) : (
          <View testID="intro-wait" style={[StyleSheet.absoluteFill, styles.wait]}><LaunchCover /></View>
        )
      ) : null}
    </IntroContext.Provider>
  );
}

const styles = StyleSheet.create({wait: {backgroundColor: '#040205', zIndex: 100, elevation: 100}});
