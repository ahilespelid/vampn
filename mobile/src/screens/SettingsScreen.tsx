import {useState} from 'react';
import {Alert, Pressable, Text, View} from 'react-native';

import {getNativeVampnDesktop} from '../../specs/NativeVampnDesktop';
import type {IncomingKey} from '../api';
import {useAuth} from '../auth';
import {PhaseBtn} from '../PhaseBtn';
import {describeError} from '../format';
import {Icon} from '../icons';
import {Frame} from '../keys/Frame';
import {BatFace} from '../BatFace';
import {useSky} from '../sky/Sky';
import {isGuest, keyTitle, pinnedFirst, receivedKeys} from '../keysModel';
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

/** Кто вошёл: свой крылан в кружке (девочка или мальчик, как выбрано), почта и выход - одной строкой вместо заголовка. */
function Me({email, onLogout}: {email: string; onLogout: () => void}) {
  const t = useTheme();
  const {bat} = useSky();
  const she = bat === 'she';
  return (
    <View testID="account" style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
      {/* тот же крылан, что живёт на шаре: мордочка крупно; мальчик - серый, как на шаре */}
      <View accessibilityLabel={she ? 'Девочка' : 'Мальчик'} style={{width: 52, height: 52, borderRadius: 26, overflow: 'hidden', backgroundColor: t.surface, borderWidth: 1, borderColor: t.border}}>
        <BatFace size={50} />
      </View>
      <Text selectable numberOfLines={1} testID="account-email" style={{flex: 1, color: t.text, fontFamily: t.font.sans, fontSize: 16}}>{email}</Text>
      <TextBtn title="Выйти" onPress={onLogout} testID="logout" />
    </View>
  );
}

/** Личный кабинет: кто вошёл, подписка и короткий список остального. Всё, что настраивают редко, - внутри своих страниц. */
export function SettingsScreen({onOpen, onPaste}: {onOpen: (sub: SubId) => void; /** Гость: «Мне прислали ключ». */ onPaste?: () => void}) {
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
      <Me email={user?.email ?? ''} onLogout={logout} />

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
          {onPaste ? <Row title="Мне прислали ключ" onPress={onPaste} testID="guest-paste" /> : null}
        </View>
      ) : null}

      <View>
        <Row title="Оформление и звук" onPress={() => onOpen('look')} testID="open-look" />
        <Row title="Не работает VPN?" onPress={() => onOpen('help')} testID="open-help" />
        {guest ? null : <Row title="Свой сервер" onPress={() => onOpen('own')} testID="open-own" />}
        {desktop ? (
          <>
            <Row title="Запуск и обновления" onPress={() => desktop.openPage('settings')} testID="open-program" />
            <Row title="Ключи других VPN" onPress={() => desktop.openPage('keys')} testID="open-other-keys" />
          </>
        ) : null}
      </View>

      <View style={{alignItems: 'center'}}>
        <VersionLine />
      </View>
    </Page>
  );
}
