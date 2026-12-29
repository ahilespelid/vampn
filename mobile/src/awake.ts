import {useEffect, useState} from 'react';
import {AppState} from 'react-native';

/** Приложение на экране. Свёрнутое ничего не рисует и не опрашивает: VPN держит служба, ей экран не нужен. */
export function useAwake(): boolean {
  const [awake, setAwake] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setAwake(s !== 'background' && s !== 'inactive'));
    return () => sub.remove();
  }, []);
  return awake;
}
