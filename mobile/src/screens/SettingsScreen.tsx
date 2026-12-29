import {useState} from 'react';
import {Alert, Pressable, View} from 'react-native';

import {getNativeVampnDesktop} from '../../specs/NativeVampnDesktop';
import type {IncomingKey} from '../api';
import {useAuth} from '../auth';
import {PhaseBtn} from '../PhaseBtn';
import {describeError} from '../format';
import {Icon} from '../icons';
import {Frame} from '../keys/Frame';
import {isGuest, keyTitle, pinnedFirst, receivedKeys} from '../keysModel';
import {phoneRoutes} from '../phoneRoutes';
import {DEFAULT_PLANS, rub, subscriptionInfo} from '../purchase';
import type {SubId} from '../tabs';
import {useTheme} from '../theme';
import {Body, Heading, Label, Notice, Page, Row, TextBtn} from '../ui';
import {UpdateCard} from '../UpdateCard';
import {VersionLine} from '../VersionLine';

const CHEAPEST = Math.min(...DEFAULT_PLANS.map(p => p.per_month));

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

/** Подписка на первом экране «Настроек»: до какого числа и сколько осталось. Нажатие - вся страница оплаты. */
function SubscriptionCard({title, note, onPress}: {title: string; note: string; onPress: () => void}) {
  const t = useTheme();
  return (
    <Pressable testID="open-subscription" accessibilityRole="button" accessibilityLabel={`Подписка и оплата. ${title}. ${note}`} onPress={onPress} style={({pressed}) => ({opacity: pressed ? 0.7 : 1})}>
      <Frame>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingLeft: 4}}>
          <View style={{flex: 1, gap: 4}}>
            <Label>подписка и оплата</Label>
            <Heading size={21}>{title}</Heading>
            {note ? <Body muted>{note}</Body> : null}
          </View>
          <Icon name="next" size={20} color={t.muted} />
        </View>
      </Frame>
    </Pressable>
  );
}

/** Личный кабинет: кто вошёл, подписка и короткий список остального. Всё, что настраивают редко, - внутри своих страниц. */
export function SettingsScreen({onOpen}: {onOpen: (sub: SubId) => void}) {
  const auth = useAuth();
  const user = auth.user;
  const guest = isGuest(user);
  const sub = guest ? null : subscriptionInfo(user);
  const desktop = getNativeVampnDesktop();

  const logout = () =>
    Alert.alert('Выйти из аккаунта?', 'Чтобы войти снова, понадобятся почта и пароль.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Выйти', style: 'destructive', onPress: () => auth.signOut()},
    ]);

  return (
    <Page>
      <View style={{gap: 2}}>
        <Heading>Настройки</Heading>
        <Body muted selectable testID="account-email">{user?.email ?? ''}</Body>
      </View>

      <UpdateCard onlyReady />

      {sub ? (
        <View style={{gap: 18}}>
          <SubscriptionCard title={sub.title} note={sub.note} onPress={() => onOpen('subscription')} />
          {/* платить пора - кнопка сразу здесь; оплачено - она внутри страницы */}
          {sub.pay && sub.due ? <PhaseBtn loose title={sub.state === 'active' ? 'Продлить' : 'Оплатить'} note={`от ${rub(CHEAPEST)} в месяц`} onPress={() => auth.openPaywall(sub.pay)} testID={`pay-${sub.pay}`} /> : null}
        </View>
      ) : null}
      {guest ? (
        <View style={{gap: 14}}>
          <Label>ключ от друга</Label>
          {pinnedFirst(receivedKeys(user).filter(k => k.status === 'accepted')).map(held => (
            <FriendKey key={held.id} held={held} />
          ))}
          <PhaseBtn title="Своя подписка" onPress={() => auth.openPaywall()} testID="guest-subscribe" />
        </View>
      ) : null}

      <View>
        {desktop ? (
          <>
            <Row title="Программы и сайты" onPress={() => onOpen('routes')} testID="open-routes" />
            <Row title="Ключи других VPN" onPress={() => desktop.openPage('keys')} testID="open-other-keys" />
          </>
        ) : phoneRoutes() ? (
          <Row title="Приложения через VPN" onPress={() => onOpen('routes')} testID="open-routes" />
        ) : null}
        <Row title="Статистика" onPress={() => onOpen('stats')} testID="open-stats" />
        <Row title="Оформление и звук" onPress={() => onOpen('look')} testID="open-look" />
        <Row title="Не работает VPN?" onPress={() => onOpen('help')} testID="open-help" />
        <Row title="Расширенные" onPress={() => onOpen('advanced')} testID="open-advanced" />
      </View>

      <View style={{alignItems: 'center'}}>
        <TextBtn title="Выйти" onPress={logout} testID="logout" />
        <VersionLine />
      </View>
    </Page>
  );
}
