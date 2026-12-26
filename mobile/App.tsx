import {useEffect} from 'react';
import {ActivityIndicator, Modal, StatusBar, View, useColorScheme} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {heldCode} from './src/accessCode';
import {UpdateProvider} from './src/appUpdate';
import {AuthProvider, useAuth} from './src/auth';
import {IntroHost} from './src/intro/useIntro';
import {mustPayFirst} from './src/purchase';
import {LoginScreen} from './src/screens/LoginScreen';
import {PurchaseScreen} from './src/screens/PurchaseScreen';
import {Shell} from './src/Shell';
import {SkyHost} from './src/sky/Sky';
import {resolveTheme, ThemeContext} from './src/theme';

function Root() {
  const auth = useAuth();
  const system = useColorScheme();
  const theme = resolveTheme(auth.themeMode, system === 'dark');

  // код доступа ввели до входа, а ключ у человека уже есть: код продлит подписку в окне оплаты
  const {user, openPaywall} = auth;
  useEffect(() => {
    if (user && !mustPayFirst(user) && heldCode()) {
      openPaywall();
    }
  }, [user, openPaywall]);

  return (
    <ThemeContext.Provider value={theme}>
      <StatusBar barStyle={theme.dark ? 'light-content' : 'dark-content'} />
      <UpdateProvider api={auth.api}>
        {/* заставка при запуске (крылан и vampn) - поверх всего; заканчивается на шаре, который лежит под ней */}
        <SkyHost>
          <IntroHost>
            {!auth.ready ? (
              <View style={{flex: 1, alignItems: 'center', justifyContent: 'center'}}>
                <ActivityIndicator color={theme.muted} />
              </View>
            ) : auth.user ? (
              mustPayFirst(auth.user) ? (
                // почта подтверждена, ключа ещё нет: подписка или ключ друга, потом откроется приложение
                <PurchaseScreen mode="forced" />
              ) : (
                <>
                  <Shell />
                  <Modal visible={!!auth.paywall} animationType="slide" onRequestClose={auth.closePaywall}>
                    <ThemeContext.Provider value={theme}>
                      {/* окно поверх приложения: у него свой шар, общий остался под ним */}
                      {auth.paywall ? (
                        <SkyHost>
                          <PurchaseScreen mode="renew" account={auth.paywall.account} term={auth.paywall.months} onClose={auth.closePaywall} />
                        </SkyHost>
                      ) : null}
                    </ThemeContext.Provider>
                  </Modal>
                </>
              )
            ) : (
              <LoginScreen />
            )}
          </IntroHost>
        </SkyHost>
      </UpdateProvider>
    </ThemeContext.Provider>
  );
}

function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <Root />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

export default App;
