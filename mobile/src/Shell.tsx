import {useEffect, useState} from 'react';
import {Pressable, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useAuth} from './auth';
import {isGuest, receivedKeys} from './keysModel';
import {useIncomingKeys} from './useIncomingKeys';
import {OfflineBar} from './OfflineBar';
import {OwnServerScreen} from './screens/OwnServerScreen';
import {HelpScreen} from './screens/HelpScreen';
import {HomeScreen} from './screens/HomeScreen';
import {KeysScreen} from './screens/KeysScreen';
import {LookScreen} from './screens/LookScreen';
import {getNativeVampnDesktop} from '../specs/NativeVampnDesktop';
import {phoneRoutes} from './phoneRoutes';
import {RoutesScreen} from './screens/RoutesScreen';
import {ServerScreen} from './screens/ServerScreen';
import {SettingsScreen} from './screens/SettingsScreen';
import {SubscriptionScreen} from './screens/SubscriptionScreen';
import {connectAsked} from './tunnelSession';
import {UsersScreen} from './screens/UsersScreen';
import {ServerLogBar} from './ServerLogBar';
import {TabBar} from './TabBar';
import {tabsFor, type SubId, type TabId} from './tabs';
import {fontStyle, useTheme} from './theme';
import {useNotifications} from './useNotifications';

export function Shell() {
  useIncomingKeys();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const {api, user, link, checkLink, paywall} = useAuth();
  /** Гость (только ключ друга) открыл «Мне прислали ключ»: «Ключи» видны, пока он там. */
  const [guestKeys, setGuestKeys] = useState(false);
  // гостю прислали ещё ключ - «Ключи» появляются, чтобы его принять
  const offered = (user?.offers ?? 0) > 0 || receivedKeys(user).some(k => k.status === 'offered');
  const tabs = tabsFor(user?.role ?? 'user', isGuest(user) && !offered && !guestKeys, !!getNativeVampnDesktop() || phoneRoutes());
  const [active, setActive] = useState<TabId>('service');
  /** Экран внутри «Настроек». */
  const [sub, setSub] = useState<SubId | null>(null);
  const [checking, setChecking] = useState(false);
  const notes = useNotifications(api, true);
  const tab = tabs.some(item => item.id === active) ? active : 'service';

  /** «Вставить ключ» на главном: «Ключи» открываются сразу с окном вставки. */
  const [pasting, setPasting] = useState(false);

  const open = (id: TabId, inside: SubId | null = null) => {
    setActive(id);
    setSub(inside);
    if (id !== 'keys') {
      setGuestKeys(false);
      setPasting(false);
    }
  };
  const back = () => setSub(null);

  // первая оплата прошла, человек нажал «Подключиться»: VPN включает главный экран
  useEffect(() => {
    if (!paywall && connectAsked()) {
      setActive('service');
    }
  }, [paywall]);

  // «Повторить»: запрос к серверу; если связь вернулась, экраны сами загрузят данные заново.
  const retry = async () => {
    setChecking(true);
    try {
      await checkLink();
    } finally {
      setChecking(false);
    }
  };

  return (
      <View style={{flex: 1}}>
        <View style={{flex: 1}}>
          {tab === 'service' ? <HomeScreen onHelp={() => open('settings', 'help')} onKeys={paste => {
            setPasting(!!paste);
            open('keys');
          }} /> : null}
          {tab === 'keys' ? <KeysScreen paste={pasting} /> : null}
          {tab === 'routes' ? <RoutesScreen /> : null}
          {tab === 'users' ? <UsersScreen /> : null}
          {tab === 'server' ? <ServerScreen /> : null}
          {tab !== 'settings' ? null : sub === 'help' ? <HelpScreen onBack={back} /> : sub === 'own' ? <OwnServerScreen onBack={back} /> : sub === 'look' ? <LookScreen onBack={back} /> : sub === 'subscription' ? <SubscriptionScreen onBack={back} /> : <SettingsScreen onOpen={setSub} onPaste={() => {
            setGuestKeys(true);
            setPasting(true);
            open('keys');
          }} />}
        </View>

        {link !== 'ok' ? <OfflineBar link={link} busy={checking} onRetry={retry} /> : null}

        <ServerLogBar />

        {notes.banner ? (
          <Pressable
            testID="banner"
            accessibilityRole="button"
            onPress={() => {
              notes.dismissBanner();
              open('keys');
            }}
            style={{
              position: 'absolute',
              left: 16,
              right: 16,
              top: insets.top + 8,
              backgroundColor: t.button,
              borderRadius: t.radius.m,
              padding: 14,
              flexDirection: 'row',
              gap: 10,
              alignItems: 'center',
            }}>
            <View style={{width: 10, height: 10, borderRadius: 5, backgroundColor: t.gold}} />
            <View style={{flex: 1}}>
              <Text style={{color: t.buttonText, ...fontStyle(t, 'sans', '600'), fontSize: 15}}>{notes.banner.title}</Text>
              <Text style={{color: t.buttonText, opacity: 0.7, fontFamily: t.font.sans, fontSize: 14}}>Нажмите, чтобы открыть</Text>
            </View>
          </Pressable>
        ) : null}

        {/* число - только то, что ждёт ответа: друг предложил ключ */}
        <TabBar tabs={tabs} active={tab} badges={{keys: user?.offers ?? 0}} onOpen={id => {
          setPasting(false);
          open(id);
        }} />
      </View>
  );
}
