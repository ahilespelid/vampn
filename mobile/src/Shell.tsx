import {useState} from 'react';
import {Pressable, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useAuth} from './auth';
import {Icon} from './icons';
import {isGuest} from './keysModel';
import {useIncomingKeys} from './useIncomingKeys';
import {OfflineBar} from './OfflineBar';
import {AdvancedScreen} from './screens/AdvancedScreen';
import {HelpScreen} from './screens/HelpScreen';
import {HomeScreen} from './screens/HomeScreen';
import {KeysScreen} from './screens/KeysScreen';
import {RoutesScreen} from './screens/RoutesScreen';
import {ServerScreen} from './screens/ServerScreen';
import {SettingsScreen} from './screens/SettingsScreen';
import {StatsScreen} from './screens/StatsScreen';
import {UsersScreen} from './screens/UsersScreen';
import {ServerLogBar} from './ServerLogBar';
import {useSky} from './sky/Sky';
import {tabsFor, type SubId, type TabId} from './tabs';
import {fontStyle, useTheme} from './theme';
import {useNotifications} from './useNotifications';

export function Shell() {
  useIncomingKeys();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const sky = useSky();
  const {api, user, link, checkLink} = useAuth();
  const tabs = tabsFor(user?.role ?? 'user', isGuest(user));
  const [active, setActive] = useState<TabId>('service');
  /** Экран внутри «Настроек». */
  const [sub, setSub] = useState<SubId | null>(null);
  const [checking, setChecking] = useState(false);
  const notes = useNotifications(api, true);
  const tab = tabs.some(item => item.id === active) ? active : 'service';

  const open = (id: TabId, inside: SubId | null = null) => {
    sky.act({sound: 'tap'});
    setActive(id);
    setSub(inside);
  };
  const back = () => setSub(null);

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
          {tab === 'service' ? <HomeScreen onHelp={() => open('settings', 'help')} onKeys={() => open('keys')} /> : null}
          {tab === 'keys' ? <KeysScreen notes={notes} /> : null}
          {tab === 'users' ? <UsersScreen /> : null}
          {tab === 'server' ? <ServerScreen /> : null}
          {tab !== 'settings' ? null : sub === 'help' ? <HelpScreen onBack={back} /> : sub === 'stats' ? <StatsScreen onBack={back} /> : sub === 'advanced' ? <AdvancedScreen onBack={back} /> : sub === 'routes' ? <RoutesScreen onBack={back} /> : <SettingsScreen onOpen={setSub} />}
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

        <View
          accessibilityRole="tablist"
          style={{
            flexDirection: 'row',
            backgroundColor: t.bg,
            borderTopColor: t.border,
            borderTopWidth: 1,
            paddingHorizontal: 8,
            paddingBottom: insets.bottom,
          }}>
          {tabs.map(item => {
            const on = item.id === tab;
            const badge = item.id === 'keys' ? user?.offers ?? 0 : 0; // только то, что ждёт ответа: друг предложил ключ
            const color = on ? t.text : t.muted;
            return (
              <Pressable
                key={item.id}
                testID={`tab-${item.id}`}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                accessibilityState={{selected: on}}
                onPress={() => open(item.id)}
                style={{flex: 1, minHeight: 66, alignItems: 'center', justifyContent: 'center', gap: 3}}>
                {on ? (
                  <View
                    style={{position: 'absolute', top: -5, width: 9, height: 9, borderRadius: 5, backgroundColor: t.signal, shadowColor: t.signal, shadowOpacity: 1, shadowRadius: 9, shadowOffset: {width: 0, height: 0}}}
                  />
                ) : null}
                <View
                  style={{
                    width: 48,
                    height: 28,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <Icon name={item.icon} size={21} color={color} knob={t.bg} />
                  {badge > 0 ? (
                    <View
                      style={{
                        position: 'absolute',
                        top: -2,
                        right: 2,
                        minWidth: 16,
                        height: 16,
                        borderRadius: 8,
                        paddingHorizontal: 4,
                        backgroundColor: t.signal,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}>
                      <Text style={{color: t.signalText, fontFamily: t.font.mono, fontSize: 10, lineHeight: 12}}>{badge}</Text>
                    </View>
                  ) : null}
                </View>
                <Text numberOfLines={1} style={{color, fontFamily: t.font.sans, fontSize: 12}}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
  );
}
