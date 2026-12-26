import {Alert, Platform, View} from 'react-native';
import {DiagnosticsButton} from '../DiagnosticsButton';

import {updateLabel, useAppUpdate} from '../appUpdate';
import {useAuth} from '../auth';
import {useIntroControl} from '../intro/useIntro';
import {keyTitle} from '../keysModel';
import {roleLabel} from '../format';
import {canPay, subscriptionLabel} from '../purchase';
import {ServerUrlEditor} from '../ServerUrlEditor';
import type {ThemeMode} from '../theme';
import {Body, Btn, Card, KV, Label, Page, Pill, Segmented, Toggle} from '../ui';

export function SettingsScreen() {
  const auth = useAuth();
  const user = auth.user;
  const intro = useIntroControl();
  const update = useAppUpdate();

  const logout = () =>
    Alert.alert('Выйти из аккаунта?', 'Чтобы войти снова, понадобится новый код на почту.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Выйти', style: 'destructive', onPress: () => auth.signOut()},
    ]);

  return (
    <Page title="Настройки">
      <Card style={{gap: 10}}>
        <Label>аккаунт</Label>
        <Body mono>{user?.email}</Body>
        <View style={{flexDirection: 'row'}}>
          <Pill text={roleLabel(user?.role ?? 'user')} tone={user?.role === 'admin' ? 'signal' : 'muted'} />
        </View>
        {user && user.accounts.length > 0 ? (
          <View style={{marginTop: 4, gap: 12}}>
            {user.accounts.map(a => (
              <View key={a.name} style={{gap: 6}} testID={`sub-${a.name}`}>
                <KV k="ключ" v={keyTitle(a)} mono />
                {a.subscription ? <Body muted>{subscriptionLabel(a.subscription)}</Body> : null}
                {canPay(a) ? (
                  <Btn
                    small
                    kind={a.subscription?.state === 'active' ? 'ghost' : 'signal'}
                    title={a.subscription?.state === 'active' ? 'продлить подписку' : 'оплатить подписку'}
                    onPress={() => auth.openPaywall(a.name)}
                    testID={`pay-${a.name}`}
                  />
                ) : null}
              </View>
            ))}
          </View>
        ) : null}
      </Card>

      <Card style={{gap: 12}}>
        <Label>оформление</Label>
        <Segmented<ThemeMode>
          value={auth.themeMode === 'light' ? 'light' : 'dark'}
          onChange={auth.setThemeMode}
          options={[
            {value: 'dark', label: 'ночь, как сайт'},
            {value: 'light', label: 'светлая'},
          ]}
        />
        {Platform.OS === 'android' ? (
          <Body muted>Заставка показывается один раз при первом запуске.</Body>
        ) : <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
          <View style={{flex: 1}}>
            <Body>Заставка при запуске</Body>
            <Body muted style={{fontSize: 12, lineHeight: 17}}>
              Крылан, стих и надпись vampn, как на сайте. Нажатие пропускает.
            </Body>
          </View>
          <Toggle testID="intro-toggle" label="заставка при запуске" value={intro.enabled} onValueChange={intro.setEnabled} />
        </View>}
        <Btn small kind="ghost" title="показать заставку" onPress={intro.replay} testID="intro-replay" />
      </Card>

      {update && update.phase !== 'off' ? (
        <Card style={{gap: 12}}>
          <Label>обновления{update.installed ? ` · версия ${update.installed.version}` : ''}</Label>
          {updateLabel(update) ? <Body muted>{updateLabel(update)}</Body> : null}
          {update.release?.notes && (update.phase === 'ready' || update.phase === 'permission') ? (
            <Body muted style={{fontSize: 12, lineHeight: 17}}>
              {update.release.notes}
            </Body>
          ) : null}
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
            <View style={{flex: 1}}>
              <Body>Обновлять автоматически</Body>
              <Body muted style={{fontSize: 12, lineHeight: 17}}>
                Новая версия скачается сама и встанет, когда вы свернёте vampn. Переустанавливать ничего не нужно.
              </Body>
            </View>
            <Toggle testID="update-auto" label="обновлять автоматически" value={update.auto} onValueChange={update.setAuto} />
          </View>
          {update.phase === 'permission' ? (
            <Btn title="разрешить обновления" onPress={update.allowInstalls} testID="update-allow" />
          ) : update.phase === 'ready' ? (
            <Btn title={`обновить до ${update.release?.version ?? ''} сейчас`} onPress={update.installNow} testID="update-now" />
          ) : (
            <Btn
              small
              kind="ghost"
              title="проверить обновление"
              onPress={update.check}
              busy={update.phase === 'checking' || update.phase === 'downloading'}
              disabled={update.phase === 'checking' || update.phase === 'downloading' || update.phase === 'installing'}
              testID="update-check"
            />
          )}
        </Card>
      ) : null}

      <Card style={{gap: 12}}>
        <Label>сервер</Label>
        <Body muted>При смене адреса вы выйдете из аккаунта: вход выполняется на выбранном сервере.</Body>
        <ServerUrlEditor />
      </Card>

      <DiagnosticsButton />
      <Btn testID="logout" kind="ghost" title="выйти" onPress={logout} />
    </Page>
  );
}
