import {useState} from 'react';
import {View} from 'react-native';

import {getNativeVampnDesktop} from '../../specs/NativeVampnDesktop';
import {useAuth} from '../auth';
import {OwnCellsCard} from '../OwnCellsCard';
import {UpdateCard} from '../UpdateCard';
import {useIntroControl} from '../intro/useIntro';
import {useServerControl} from '../serverControl';
import {ServerLogSheet} from '../ServerLogBar';
import {ServerUrlEditor} from '../ServerUrlEditor';
import {Body, Card, ErrorNote, KV, Label, Page, Row, Toggle} from '../ui';

/** Расширенные настройки: всё, что обычному человеку не нужно. */
export function AdvancedScreen({onBack}: {onBack: () => void}) {
  const intro = useIntroControl();
  const desktop = getNativeVampnDesktop();
  const {refreshUser} = useAuth();
  const {api, isAdmin, guest, status, info, loading, error, busy, act} = useServerControl();
  const [about, setAbout] = useState('');
  const [log, setLog] = useState(false);

  return (
    <Page title="Расширенные" back={onBack}>
      {error ? <ErrorNote text={error} /> : null}

      <View>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56}}>
          <Body style={{flex: 1, fontSize: 16}}>Заставка при запуске</Body>
          <Toggle testID="intro-toggle" label="заставка при запуске" value={intro.enabled} onValueChange={intro.setEnabled} />
        </View>
        <Row title="Показать заставку" onPress={intro.replay} testID="intro-replay" />
        {desktop ? <Row title="Запуск и обновления" onPress={() => desktop.openPage('settings')} testID="open-program" /> : null}
      </View>

      <UpdateCard />

      {/* у суперадмина состояние сервера - в разделе «Сервер» */}
      {guest || isAdmin ? null : (
        <Card style={{gap: 8}}>
          <Label>сервер</Label>
          <View>
            <KV k="IP-адрес" v={info.ip || '—'} mono />
            <KV k="туннель" v={info.tunnel || '—'} />
            <KV k="без связи" v={info.fails || '—'} />
          </View>
          <Body mono={!!status} muted selectable style={{fontSize: 12, lineHeight: 18}}>
            {status || (loading ? 'Загрузка…' : 'Нет данных')}
          </Body>
          <Row
            title="О сервере"
            onPress={async () => setAbout((await act('server', () => api.server()))?.text.trim() ?? '')}
            busy={busy === 'server'}
            disabled={!!busy}
            testID="about-server"
          />
          {about ? (
            <Body mono muted selectable style={{fontSize: 12, lineHeight: 18}}>
              {about}
            </Body>
          ) : null}
        </Card>
      )}

      {guest ? null : <OwnCellsCard onChanged={() => refreshUser().catch(() => undefined)} />}

      <Card style={{gap: 12}}>
        <Label>адрес vampn</Label>
        <Body muted>При смене адреса вы выйдете из аккаунта: вход выполняется на выбранном сервере.</Body>
        <ServerUrlEditor />
      </Card>

      <View>
        <Row title="Журнал обмена с сервером" onPress={() => setLog(true)} testID="open-log" />
      </View>
      <ServerLogSheet visible={log} onClose={() => setLog(false)} />
    </Page>
  );
}
