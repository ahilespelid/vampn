import {ActivityIndicator, Modal, StatusBar, View, useColorScheme} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {UpdateProvider} from './src/appUpdate';
import {AuthProvider, useAuth} from './src/auth';
import {IntroHost} from './src/intro/useIntro';
import {LoginScreen} from './src/screens/LoginScreen';
import {PurchaseScreen} from './src/screens/PurchaseScreen';
import {PhoneColumn} from './src/PhoneColumn';
import {Shell} from './src/Shell';
import {SkyHost} from './src/sky/Sky';
import {resolveTheme, ThemeContext} from './src/theme';

function Root() {
  const auth = useAuth();
  const system = useColorScheme();
  const theme = resolveTheme(auth.themeMode, system === 'dark');

  return (
    <ThemeContext.Provider value={theme}>
      <StatusBar barStyle={theme.dark ? 'light-content' : 'dark-content'} />
      <PhoneColumn>
      <UpdateProvider api={auth.api}>
        {/* заставка при запуске (крылан и vampn) - поверх всего; заканчивается на шаре, который лежит под ней */}
        <SkyHost>
          <IntroHost>
            {!auth.ready ? (
              <View style={{flex: 1, alignItems: 'center', justifyContent: 'center'}}>
                <ActivityIndicator color={theme.muted} />
              </View>
            ) : auth.user ? (
              // вошёл - сразу в приложение, даже если ключа ещё нет: бесплатные дни, оплата и чужой ключ - внутри
              <>
                <Shell />
                <Modal visible={!!auth.paywall} animationType="slide" onRequestClose={auth.closePaywall}>
                  <ThemeContext.Provider value={theme}>
                    {/* окно поверх приложения: у него свой шар, общий остался под ним */}
                    {auth.paywall ? (
                      <PhoneColumn>
                        <SkyHost>
                          <PurchaseScreen account={auth.paywall.account} term={auth.paywall.months} onClose={auth.closePaywall} />
                        </SkyHost>
                      </PhoneColumn>
                    ) : null}
                  </ThemeContext.Provider>
                </Modal>
              </>
            ) : (
              <LoginScreen />
            )}
          </IntroHost>
        </SkyHost>
      </UpdateProvider>
      </PhoneColumn>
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
