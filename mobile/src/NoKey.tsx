import {useState} from 'react';
import {View} from 'react-native';

import {ApiError} from './api';
import {useAuth} from './auth';
import {describeError} from './format';
import {PhaseBtn} from './PhaseBtn';
import {daysLabel, type WithoutKey} from './purchase';
import {useSky} from './sky/Sky';
import {Notice, TextBtn} from './ui';

/** Ключа ещё нет: включить бесплатные дни или оплатить. onPaste - вставить готовый ключ, который кто-то передал. */
export function NoKey({state, onPaste, loose}: {state: WithoutKey; onPaste?: () => void; loose?: boolean}) {
  const {api, applyUser, refreshUser, openPaywall} = useAuth();
  const sky = useSky();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      const {user} = await api.startTrial();
      sky.act({flash: true, fly: 'swoop'});
      applyUser(user);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // дни уже включили на другом устройстве
        refreshUser().catch(() => undefined);
      }
      setError(describeError(e));
      setBusy(false);
    }
  };

  return (
    <View style={{alignSelf: 'stretch', gap: 6}}>
      {state.trial ? (
        <PhaseBtn loose={loose} title={busy ? 'Включаем' : `${daysLabel(state.trial)} бесплатно`} onPress={start} busy={busy} testID="trial-start" />
      ) : (
        <PhaseBtn loose={loose} title="Оплатить" onPress={() => openPaywall(state.pay)} testID="nokey-pay" />
      )}
      {error ? <Notice kind="error" text={error} /> : null}
      {onPaste ? <TextBtn title="Вставить ключ" onPress={onPaste} disabled={busy} testID="nokey-paste" /> : null}
    </View>
  );
}
