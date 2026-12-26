import {useState} from 'react';
import {Alert, View} from 'react-native';

import {getNativeVampnDesktop} from '../../specs/NativeVampnDesktop';
import type {IncomingKey} from '../api';
import {useAuth} from '../auth';
import {FangBtn} from '../FangBtn';
import {describeError} from '../format';
import {isGuest, keyTitle, pinnedFirst, receivedKeys} from '../keysModel';
import {phoneRoutes} from '../phoneRoutes';
import {canPay, subscriptionLabel} from '../purchase';
import {BATS} from '../sky/batPrefs';
import {useSky} from '../sky/Sky';
import type {SubId} from '../tabs';
import type {ThemeMode} from '../theme';
import {Body, Label, Notice, Page, Row, Segmented, TextBtn, Toggle} from '../ui';
import {UpdateCard} from '../UpdateCard';
import {VersionLine} from '../VersionLine';

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Ключ друга у человека без своей подписки: чей он и как его вернуть. */
function FriendKey({held}: {held: IncomingKey}) {
  const {api, refreshUser} = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const giveBack = () =>
    Alert.alert('Вернуть ключ владельцу?', `Ключ «${keyTitle(held)}» перестанет работать у вас.`, [
      {text: 'Отмена', style: 'cancel'},
      {
        text: 'Вернуть',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          setError('');
          try {
            await api.returnShare(held.id);
            await refreshUser();
          } catch (e) {
            setError(describeError(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  return (
    <View>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
        <View style={{flex: 1}}>
          <Body style={{fontSize: 16}}>{keyTitle(held)}</Body>
          <Body muted>
            Владелец {held.owner_email}
          </Body>
        </View>
        <TextBtn title="Вернуть" onPress={giveBack} disabled={busy} testID={`foreign-return-${held.id}`} />
      </View>
      {!held.active ? <Notice kind="error" text="Ключ отключён: он заработает, когда владелец продлит подписку." /> : null}
      {error ? <Notice kind="error" text={error} /> : null}
    </View>
  );
}

export function SettingsScreen({onOpen}: {onOpen: (sub: SubId) => void}) {
  const auth = useAuth();
  const user = auth.user;
  const guest = isGuest(user);
  const sky = useSky();
  const desktop = getNativeVampnDesktop();

  const logout = () =>
    Alert.alert('Выйти из аккаунта?', 'Чтобы войти снова, понадобятся почта и пароль.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Выйти', style: 'destructive', onPress: () => auth.signOut()},
    ]);

  return (
    <Page title="Настройки">
      <UpdateCard onlyReady />

      <View style={{gap: 14}}>
        <Label>{user?.role === 'admin' ? 'подписка · вы суперадмин' : 'подписка'}</Label>
        {(user?.accounts ?? []).map(a => (
          <View key={a.name} testID={`sub-${a.name}`} style={{flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48}}>
            <View style={{flex: 1}}>
              <Body style={{fontSize: 16}}>{keyTitle(a)}</Body>
              {a.subscription ? <Body muted>{upper(subscriptionLabel(a.subscription))}</Body> : null}
            </View>
            {canPay(a) ? (
              <TextBtn title={a.subscription?.state === 'active' ? 'Продлить' : 'Оплатить'} onPress={() => auth.openPaywall(a.name)} testID={`pay-${a.name}`} />
            ) : null}
          </View>
        ))}
        {guest ? (
          <>
            {pinnedFirst(receivedKeys(user).filter(k => k.status === 'accepted')).map(held => (
              <FriendKey key={held.id} held={held} />
            ))}
            <FangBtn title="Своя подписка" onPress={() => auth.openPaywall()} testID="guest-subscribe" />
          </>
        ) : null}
      </View>

      <View>
        {desktop ? (
          <>
            <Row title="Программы и сайты" note="Что открывать через VPN, а что напрямую" onPress={() => onOpen('routes')} testID="open-routes" />
            <Row title="Ключи других VPN" onPress={() => desktop.openPage('keys')} testID="open-other-keys" />
          </>
        ) : phoneRoutes() ? (
          <Row title="Приложения" note="Что открывать через VPN, а что напрямую" onPress={() => onOpen('routes')} testID="open-routes" />
        ) : null}
        <Row title="Не работает VPN?" onPress={() => onOpen('help')} testID="open-help" />
        <Row title="Статистика" onPress={() => onOpen('stats')} testID="open-stats" />
        <Row title="Расширенные настройки" onPress={() => onOpen('advanced')} testID="open-advanced" />
      </View>

      <View style={{gap: 4}}>
        <Label>оформление</Label>
        <Segmented<ThemeMode>
          value={auth.themeMode === 'light' ? 'light' : 'dark'}
          onChange={auth.setThemeMode}
          options={[
            {value: 'dark', label: 'ночь'},
            {value: 'light', label: 'светлая'},
          ]}
        />
        <View testID="bat-choice" style={{marginTop: 18}}>
          <Label>персонаж</Label>
          <Segmented value={sky.bat ?? 'she'} onChange={sky.setBat} options={BATS} />
        </View>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, marginTop: 8}}>
          <Body style={{flex: 1, fontSize: 16}}>Звуки</Body>
          <Toggle testID="sound-toggle" label="звуки" value={sky.sound !== false} onValueChange={sky.setSound} />
        </View>
      </View>

      <View>
        <Row title="Выйти" value={user?.email} onPress={logout} testID="logout" />
      </View>

      <VersionLine />
    </Page>
  );
}
