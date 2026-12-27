import {useState} from 'react';
import {Alert, View} from 'react-native';

import type {Vote} from '../api';
import {receivedKeys} from '../keysModel';
import {useServerControl, voteLine} from '../serverControl';
import {useAuth} from '../auth';
import {DiagnosticsButton} from '../DiagnosticsButton';
import {useTheme} from '../theme';
import {Body, Card, ErrorNote, Label, Notice, Page, Pill, Row} from '../ui';
import {useTunnel} from '../useTunnel';
import {VpnTestSheet} from '../VpnTestSheet';

const VOTE_STATE: Record<Vote['status'], string> = {
  open: 'собираем',
  alerted: 'у администратора',
  approved: 'выполнено',
  rejected: 'отклонено',
  expired: 'устарело',
};

/** Просьбы на сервере человека: сколько людей просят то же самое; решает суперадмин. */
function VotesCard({votes}: {votes: Vote[]}) {
  const t = useTheme();
  if (!votes.length) {
    return null;
  }
  return (
    <Card style={{gap: 14}}>
      <Label>просьбы на вашем сервере</Label>
      {votes.map(v => (
        <View key={v.id} testID={`vote-${v.action}`} style={{gap: 6}}>
          <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
            <Body weight="600">{v.title.charAt(0).toUpperCase() + v.title.slice(1)}</Body>
            <Pill text={VOTE_STATE[v.status]} tone={v.status === 'alerted' ? 'signal' : 'muted'} />
          </View>
          <View style={{height: 4, borderRadius: 2, backgroundColor: t.border, overflow: 'hidden'}}>
            <View style={{width: `${Math.min(100, v.percent)}%`, height: 4, backgroundColor: t.signal}} />
          </View>
          <Body muted style={{fontSize: 13, lineHeight: 19}}>
            {voteLine(v)}
            {v.my_presses ? ' · вы тоже' : ''}
          </Body>
        </View>
      ))}
    </Card>
  );
}

/** «Не работает VPN?»: что сделать самому, проверка и просьбы администратору простыми словами. */
export function HelpScreen({onBack}: {onBack: () => void}) {
  const {user} = useAuth();
  const {api, isAdmin, guest, votes, error, busy, note, act} = useServerControl();
  const {status: tunnel} = useTunnel();
  const [testOpen, setTestOpen] = useState(false);
  const up = tunnel.state === 'up' && !!tunnel.handshakeAt;
  const owner = receivedKeys(user).find(k => k.status === 'accepted')?.owner_email;

  const reboot = () =>
    Alert.alert('Попросить перезагрузить сервер?', 'Просьба уйдёт администратору: он видит, сколько человек на вашем сервере просят то же самое, и решает.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Попросить', onPress: () => act('reboot', () => api.reboot(false))},
    ]);

  const askEmergency = () =>
    Alert.alert('Попросить запасной сервер?', 'Если VPN совсем не работает, администратор может включить запасной сервер. Просьба уйдёт ему вместе с просьбами других людей.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Попросить', onPress: () => act('emergency', () => api.emergency('on'))},
    ]);

  return (
    <Page title="Не работает VPN?" back={onBack}>
      {error ? <ErrorNote text={error} /> : null}
      {note ? <Notice kind="info" text={note} /> : null}

      <Body style={{fontSize: 16, lineHeight: 24}}>
        Выключите VPN, подождите минуту и включите снова. Чаще всего этого хватает.
        {guest && owner ? ` Если не помогло, напишите владельцу ключа: ${owner}.` : ''}
      </Body>

      {guest ? null : (
        <View>
          <Row title="Проверить VPN" note="Найдём, что именно открывается плохо" onPress={() => setTestOpen(true)} testID="vpn-test" />
        </View>
      )}
      <VpnTestSheet visible={testOpen} onClose={() => setTestOpen(false)} keyName={tunnel.name || null} tunnelUp={up} />

      <View>
        <DiagnosticsButton />
      </View>

      {guest || isAdmin ? null : (
        <View>
          <Label style={{marginBottom: 4}}>попросить администратора</Label>
          <Row
            title={busy === 'rotate' ? 'Передаю просьбу…' : 'Сменить адрес сервера'}
            note="VPN включён, а сайты не открываются"
            onPress={() => act('rotate', () => api.rotate(false))}
            busy={busy === 'rotate'}
            disabled={!!busy}
            testID="rotate"
          />
          <Row title="Перезагрузить сервер" note="Всё открывается, но очень медленно" onPress={reboot} busy={busy === 'reboot'} disabled={!!busy} testID="ask-reboot" />
          <Row title="Включить запасной сервер" note="VPN не включается совсем" onPress={askEmergency} busy={busy === 'emergency'} disabled={!!busy} testID="ask-emergency" />
        </View>
      )}
      {isAdmin ? null : <VotesCard votes={votes} />}
    </Page>
  );
}
