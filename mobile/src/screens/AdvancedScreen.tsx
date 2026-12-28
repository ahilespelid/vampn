import {useState} from 'react';
import {View} from 'react-native';

import {getNativeVampnDesktop} from '../../specs/NativeVampnDesktop';
import {useAuth} from '../auth';
import {isGuest} from '../keysModel';
import {OwnCellsCard} from '../OwnCellsCard';
import {UpdateCard} from '../UpdateCard';
import {ServerLogSheet} from '../ServerLogBar';
import {ServerUrlEditor} from '../ServerUrlEditor';
import {Body, Card, Label, Page, Row} from '../ui';

/** Расширенные настройки: то, что нужно редко. Адреса и состояние серверов vampn - только у суперадмина, в разделе «Сервер». */
export function AdvancedScreen({onBack}: {onBack: () => void}) {
  const desktop = getNativeVampnDesktop();
  const {user, refreshUser} = useAuth();
  const [log, setLog] = useState(false);

  return (
    <Page title="Расширенные" back={onBack}>
      {desktop ? <Row title="Запуск и обновления" onPress={() => desktop.openPage('settings')} testID="open-program" /> : null}
      <UpdateCard />

      {isGuest(user) ? null : <OwnCellsCard onChanged={() => refreshUser().catch(() => undefined)} />}

      <Card style={{gap: 12}}>
        <Label>адрес vampn</Label>
        <Body muted>При смене адреса вы выйдете из аккаунта: вход выполняется на выбранном сервере.</Body>
        <ServerUrlEditor />
      </Card>

      <Row title="Журнал обмена с сервером" onPress={() => setLog(true)} testID="open-log" />
      <ServerLogSheet visible={log} onClose={() => setLog(false)} />
    </Page>
  );
}
