import {createContext, useCallback, useContext, useEffect, useState, type ReactNode} from 'react';
import {StyleSheet, View} from 'react-native';

import {IntroOverlay} from './IntroOverlay';
import {useSky} from '../sky/Sky';
import {loadIntroPrefs, saveIntroPrefs, type IntroPrefs} from './introPrefs';

type IntroControl = {
  /** Показывать ли заставку при запуске (настройка). */
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  /** Заставка сейчас на экране. */
  showing: boolean;
  /** Показать заставку ещё раз сейчас. */
  replay: () => void;
};

const IntroContext = createContext<IntroControl>({enabled: true, showing: false, setEnabled: () => undefined, replay: () => undefined});

export function useIntroControl(): IntroControl {
  return useContext(IntroContext);
}

/**
 * Заставка поверх всего приложения: при каждом запуске (если не выключена в настройках) и по кнопке «ещё раз».
 * Стиха в ней нет (решение владельца 26.12.2026): крылан прилетает, встаёт vampn, и сразу приложение.
 */
export function IntroHost({children}: {children: ReactNode}) {
  const [prefs, setPrefs] = useState<IntroPrefs | null>(null);
  const [showing, setShowing] = useState(true);
  const [round, setRound] = useState(0);
  // кто на шаре, читается из памяти телефона: заставка ждёт, чтобы прилетел тот, кого выбрали
  const {bat, working, setWorking, rest} = useSky();

  useEffect(() => {
    loadIntroPrefs().then(p => {
      setPrefs(p);
      if (!p.enabled) {
        setShowing(false);
      }
    });
  }, []);

  // заставка вот-вот появится: шар под ней не начинает жить заранее, иначе телефон рисует сразу двоих
  const waiting = showing && !(prefs && bat);
  useEffect(() => (waiting ? rest(() => undefined) : undefined), [waiting, rest]);

  const setEnabled = useCallback(
    (on: boolean) => {
      setPrefs(p => {
        const next = {...p, enabled: on, epigraph: null};
        saveIntroPrefs(next);
        return next;
      });
    },
    [],
  );
  const replay = useCallback(() => {
    // в заставке прилетает он сам: с работы возвращается
    if (working) {
      setWorking(false);
    }
    setRound(r => r + 1);
    setShowing(true);
  }, [working, setWorking]);
  const onDone = useCallback(() => setShowing(false), []);

  return (
    <IntroContext.Provider value={{enabled: prefs?.enabled !== false, showing, setEnabled, replay}}>
      {children}
      {showing ? (
        prefs && bat ? (
          <IntroOverlay key={round} epigraph={null} onDone={onDone} />
        ) : (
          <View testID="intro-wait" style={[StyleSheet.absoluteFill, styles.wait]} />
        )
      ) : null}
    </IntroContext.Provider>
  );
}

const styles = StyleSheet.create({wait: {backgroundColor: '#040205', zIndex: 100, elevation: 100}});
