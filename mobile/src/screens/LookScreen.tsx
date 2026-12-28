import {View} from 'react-native';

import {useAuth} from '../auth';
import {useIntroControl} from '../intro/useIntro';
import {BATS} from '../sky/batPrefs';
import {useSky} from '../sky/Sky';
import type {ThemeMode} from '../theme';
import {Body, Label, Page, Row, Segmented, Toggle} from '../ui';

/** Как vampn выглядит и звучит: тема, персонаж, звуки, заставка. */
export function LookScreen({onBack}: {onBack: () => void}) {
  const auth = useAuth();
  const sky = useSky();
  const intro = useIntroControl();
  return (
    <Page title="Оформление и звук" back={onBack}>
      <View>
        <Label>тема</Label>
        <Segmented<ThemeMode>
          value={auth.themeMode === 'light' ? 'light' : 'dark'}
          onChange={auth.setThemeMode}
          options={[
            {value: 'dark', label: 'ночь'},
            {value: 'light', label: 'светлая'},
          ]}
        />
      </View>
      <View testID="bat-choice">
        <Label>персонаж</Label>
        <Segmented value={sky.bat ?? 'he'} onChange={sky.setBat} options={BATS} />
      </View>
      <View>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58}}>
          <Body style={{flex: 1, fontSize: 17}}>Звуки</Body>
          <Toggle testID="sound-toggle" label="звуки" value={sky.sound !== false} onValueChange={sky.setSound} />
        </View>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58}}>
          <Body style={{flex: 1, fontSize: 17}}>Заставка при запуске</Body>
          <Toggle testID="intro-toggle" label="заставка при запуске" value={intro.enabled} onValueChange={intro.setEnabled} />
        </View>
        <Row title="Показать заставку" onPress={intro.replay} testID="intro-replay" />
      </View>
    </Page>
  );
}
