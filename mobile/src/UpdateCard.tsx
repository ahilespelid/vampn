import {View} from 'react-native';

import {updateLabel, useAppUpdate} from './appUpdate';
import {Body, Btn, Card, Label, Toggle} from './ui';

/** Обновление приложения. onlyReady - показать, только когда новая версия ждёт человека. */
export function UpdateCard({onlyReady = false}: {onlyReady?: boolean}) {
  const update = useAppUpdate();
  if (!update || update.phase === 'off') {
    return null;
  }
  const waits = update.phase === 'ready' || update.phase === 'permission';
  if (onlyReady && !waits) {
    return null;
  }
  return (
    <Card style={{gap: 12}}>
      <Label>обновления{update.installed ? ` · версия ${update.installed.version}` : ''}</Label>
      {updateLabel(update) ? <Body muted>{updateLabel(update)}</Body> : null}
      {update.release?.notes && waits ? (
        <Body muted style={{fontSize: 12, lineHeight: 17}}>
          {update.release.notes}
        </Body>
      ) : null}
      {onlyReady ? null : (
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
          <View style={{flex: 1}}>
            <Body>Обновлять автоматически</Body>
            <Body muted style={{fontSize: 12, lineHeight: 17}}>
              Новая версия скачается сама и встанет, когда вы свернёте vampn. Переустанавливать ничего не нужно.
            </Body>
          </View>
          <Toggle testID="update-auto" label="обновлять автоматически" value={update.auto} onValueChange={update.setAuto} />
        </View>
      )}
      {update.phase === 'permission' ? (
        <Btn title="разрешить обновления" onPress={update.allowInstalls} testID="update-allow" />
      ) : update.phase === 'ready' || update.phase === 'available' ? (
        <Btn title={`обновить до ${update.release?.version ?? ''}`} onPress={update.installNow} testID="update-now" />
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
  );
}
