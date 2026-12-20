import {ActivityIndicator, Modal, StatusBar, View, useColorScheme} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {UpdateProvider} from './src/appUpdate';
import {AuthProvider, useAuth} from './src/auth';
import {IntroHost} from './src/intro/useIntro';
import {mustPayFirst} from './src/purchase';
import {LoginScreen} from './src/screens/LoginScreen';
import {PurchaseScreen} from './src/screens/PurchaseScreen';
import {Shell} from './src/Shell';
import {resolveTheme, ThemeContext} from './src/theme';

function Root() {
  const auth = useAuth();
  const system = useColorScheme();
  const theme = resolveTheme(auth.themeMode, system === 'dark');

  return (
    <ThemeContext.Provider value={theme}>
      <StatusBar barStyle={theme.dark ? 'light-content' : 'dark-content'} />
      <UpdateProvider api={auth.api}>
        {/* заставка при запуске (крылан, стих, vampn) - поверх всего, как на сайте */}
        <IntroHost api={auth.api} ready={auth.ready}>
          <View style={{flex: 1, backgroundColor: theme.bg}}>
            {!auth.ready ? (
              <View style={{flex: 1, alignItems: 'center', justifyContent: 'center'}}>
                <ActivityIndicator color={theme.muted} />
              </View>
            ) : auth.user ? (
              mustPayFirst(auth.user) ? (
                // почта подтверждена при покупке, ключа ещё нет: приложение откроется после загрузки чека
                <PurchaseScreen mode="forced" />
              ) : (
                <>
                  <Shell />
                  <Modal visible={!!auth.paywall} animationType="slide" onRequestClose={auth.closePaywall}>
                    <ThemeContext.Provider value={theme}>
                      {auth.paywall ? <PurchaseScreen mode="renew" account={auth.paywall.account} onClose={auth.closePaywall} /> : null}
                    </ThemeContext.Provider>
                  </Modal>
                </>
              )
            ) : (
              <LoginScreen />
            )}
          </View>
        </IntroHost>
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
