import {useMemo, useState} from 'react';
import {Alert, View} from 'react-native';

import type {Vote} from '../api';
import {ServerLogSheet} from '../ServerLogBar';
import {ServersCard} from '../ServersCard';
import {ServerUrlEditor} from '../ServerUrlEditor';
import {useServerControl, voteLine} from '../serverControl';
import {cabinetState, parseCabinets, parseEmergency, type Cabinet} from '../serviceStatus';
import {useTheme} from '../theme';
import {Body, Btn, Card, ErrorNote, KV, Label, Page, Pill, Row, Segmented, Toggle} from '../ui';
import {StatsScreen} from './StatsScreen';

/** Живые просьбы людей по ячейкам и решение в одно нажатие (то же, что в веб-админке). */
function AdminVotesCard({votes, onDecide, busy}: {votes: Vote[]; onDecide: (v: Vote, approve: boolean) => void; busy: string}) {
  if (!votes.length) {
    return null;
  }
  return (
    <Card style={{gap: 14}}>
      <Label>просьбы пользователей</Label>
      {votes.map(v => (
        <View key={v.id} testID={`admin-vote-${v.id}`} style={{gap: 8}}>
          <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
            <Body weight="700">
              {v.title} · ячейка {v.cell}
            </Body>
            <Pill text={v.status === 'alerted' ? 'критическая масса' : `порог ${v.alert_percent}%`} tone={v.status === 'alerted' ? 'signal' : 'muted'} />
          </View>
          <Body muted style={{fontSize: 12, lineHeight: 18}}>
            {voteLine(v)} · нажатий {v.presses}
          </Body>
          <View style={{flexDirection: 'row', gap: 8}}>
            <View style={{flex: 1}}>
              <Btn small kind="signal" title="выполнить" busy={busy === `vote-${v.id}`} disabled={!!busy} onPress={() => onDecide(v, true)} />
            </View>
            <View style={{flex: 1}}>
              <Btn small kind="ghost" title="отклонить" disabled={!!busy} onPress={() => onDecide(v, false)} />
            </View>
          </View>
        </View>
      ))}
    </Card>
  );
}

/** Управление сервером: раздел только у суперадмина. */
export function ServerScreen() {
  const t = useTheme();
  const {api, status, info, emergency, votes, loading, error, busy, load, act} = useServerControl();
  const [mode, setMode] = useState<'rotate' | 'force'>('rotate');
  const [stats, setStats] = useState(false);
  const [log, setLog] = useState(false);
  // На каком кабинете хостинга действовать: на активном (как раньше), на основном или на запасном.
  const [target, setTarget] = useState<'auto' | '1' | '2'>('auto');

  const cabinets = useMemo(() => parseCabinets(status), [status]);
  const multi = cabinets.length > 1;
  const chosen = multi && target !== 'auto' ? cabinets.find(c => String(c.server) === target) : undefined;
  const emergencyState = useMemo(() => parseEmergency(emergency), [emergency]);
  const emergencyLabel = emergencyState === 'on' ? 'включён' : emergencyState === 'off' ? 'выключен' : loading ? 'загрузка…' : 'нет данных';

  const rotate = () => {
    const force = mode === 'force';
    const other = chosen && !chosen.active ? chosen : undefined; // выбран не тот кабинет, на котором сейчас туннель
    const go = () => act('rotate', () => api.rotate(force, chosen?.server));
    if (other) {
      Alert.alert(
        `Сменить IP на кабинете «${other.label}»?`,
        `Если туннель поднимется, этот кабинет станет активным, и все подключённые получат новые ключи.${force ? ' Смена пойдёт принудительно, даже если адрес не заблокирован.' : ''}`,
        [
          {text: 'Отмена', style: 'cancel'},
          {text: 'Сменить', style: 'destructive', onPress: go},
        ],
      );
    } else if (force) {
      Alert.alert('Сменить IP принудительно?', 'Адрес сервера сменится сразу, даже если он не заблокирован. Все подключённые получат новые ключи.', [
        {text: 'Отмена', style: 'cancel'},
        {text: 'Сменить', style: 'destructive', onPress: go},
      ]);
    } else {
      go();
    }
  };

  const switchCabinet = (cabinet: Cabinet) =>
    Alert.alert(
      `Перейти на кабинет «${cabinet.label}»?`,
      'Туннель переключится на адрес этого кабинета, IP не меняется. Ключи не рассылаются: у кого в ключе прежний адрес, подключение заработает, только пока тот адрес доступен.',
      [
        {text: 'Отмена', style: 'cancel'},
        {text: 'Перейти', style: 'destructive', onPress: () => act('use', () => api.useServer(cabinet.server))},
      ],
    );

  const reboot = () => {
    const go = (hard: boolean) => act('reboot', () => api.reboot(hard));
    Alert.alert('Перезагрузить VPN-сервер?', 'Подключение пропадёт на пару минут.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Перезагрузить', style: 'destructive', onPress: () => go(false)},
      {text: 'Жёстко', style: 'destructive' as const, onPress: () => go(true)},
    ]);
  };

  const decide = (v: Vote, approve: boolean) => {
    const go = () => act(`vote-${v.id}`, () => api.decideVote(v.id, approve));
    Alert.alert(approve ? `Выполнить: ${v.title}?` : 'Отклонить просьбу?', `Ячейка ${v.cell}: ${voteLine(v)}.`, [
      {text: 'Отмена', style: 'cancel'},
      {text: approve ? 'Выполнить' : 'Отклонить', style: approve ? 'destructive' : 'default', onPress: go},
    ]);
  };

  const setEmergencyMode = (value: 'on' | 'off') =>
    Alert.alert(value === 'on' ? 'Включить аварийный канал?' : 'Выключить аварийный канал?', '', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Да', onPress: () => act('emergency', () => api.emergency(value))},
    ]);

  if (stats) {
    return <StatsScreen onBack={() => setStats(false)} />;
  }

  return (
    <Page title="Сервер" refreshing={loading && !!status} onRefresh={load}>
      {error ? <ErrorNote text={error} /> : null}
      <AdminVotesCard votes={votes} onDecide={decide} busy={busy} />

      {multi ? (
        <Card style={{gap: 14}}>
          <Label>кабинеты хостинга</Label>
          {cabinets.map((c, index) => {
            const st = cabinetState(c.state);
            return (
              <View
                key={c.server}
                testID={`cabinet-${c.server}`}
                style={{gap: 4, paddingTop: index ? 14 : 0, borderTopWidth: index ? 1 : 0, borderTopColor: t.border}}>
                <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
                  <Body weight="700">{c.label}</Body>
                  <View style={{flexDirection: 'row', gap: 6}}>
                    {c.active ? <Pill text="активный" tone="signal" /> : null}
                    <Pill text={st.text} tone={st.tone} />
                    <Pill text={c.provider} tone="muted" />
                  </View>
                </View>
                <Body mono muted style={{fontSize: 13, lineHeight: 19}}>
                  {c.ips.join(' · ') || 'IPv4 нет'}
                </Body>
                <Body muted style={{fontSize: 12, lineHeight: 18}}>
                  новых IP за сутки {c.used} из {c.limit}
                  {c.note ? ` · ${c.note}` : ''}
                </Body>
              </View>
            );
          })}
          <Body muted>Где действовать: смена IP ниже и переход туннеля идут на выбранный кабинет. «Активный» - как обычно.</Body>
          <Segmented
            value={target}
            onChange={setTarget}
            options={[
              {value: 'auto', label: 'активный'},
              {value: '1', label: 'основной'},
              {value: '2', label: 'запасной'},
            ]}
          />
          {chosen && !chosen.active ? (
            <Btn
              testID="use-cabinet"
              kind="ghost"
              title={busy === 'use' ? 'Переключаю…' : `Перейти на «${chosen.label}»`}
              onPress={() => switchCabinet(chosen)}
              busy={busy === 'use'}
              disabled={!!busy}
            />
          ) : null}
        </Card>
      ) : null}

      <Card style={{gap: 16}}>
        <Label>смена IP-адреса</Label>
        <Body muted>Обычно сторож сервера меняет адрес сам. Здесь это можно сделать вручную.</Body>
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            {value: 'rotate', label: 'если заблокирован'},
            {value: 'force', label: 'принудительно'},
          ]}
        />
        <Btn
          testID="rotate"
          kind="signal"
          icon="refresh"
          title={busy === 'rotate' ? 'Меняю IP, ждём сервер…' : chosen ? `Сменить IP: ${chosen.label}` : 'Сменить IP-адрес'}
          onPress={rotate}
          busy={busy === 'rotate'}
          disabled={!!busy}
        />
        <View style={{flexDirection: 'row', gap: 8}}>
          <View style={{flex: 1}}>
            <Btn small kind="ghost" title="Перезагрузить" onPress={reboot} busy={busy === 'reboot'} disabled={!!busy} />
          </View>
          <View style={{flex: 1}}>
            <Btn small kind="ghost" title="О сервере" onPress={() => act('server', () => api.server())} busy={busy === 'server'} disabled={!!busy} />
          </View>
        </View>
      </Card>

      <Card style={{gap: 12}}>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
          <View style={{flex: 1}}>
            <Body weight="600">Аварийный канал</Body>
            <Body muted>Запасное соединение, когда основное недоступно. Сейчас {emergencyLabel}.</Body>
          </View>
          <Toggle
            testID="emergency-toggle"
            label="Аварийный канал"
            value={emergencyState === 'on'}
            disabled={!!busy}
            onValueChange={next => setEmergencyMode(next ? 'on' : 'off')}
          />
        </View>
        {emergency ? (
          <Body mono muted selectable>
            {emergency}
          </Body>
        ) : null}
      </Card>

      <ServersCard />

      <Row title="Статистика" note="Трафик всех ключей и сколько людей на сервере" onPress={() => setStats(true)} testID="open-stats" />

      <Card style={{gap: 8}}>
        <Label>состояние</Label>
        <View>
          <KV k="IP-адрес" v={info.ip || '—'} mono />
          <KV k="туннель" v={info.tunnel || '—'} />
          <KV k="без связи" v={info.fails || '—'} />
        </View>
        {status ? (
          <Body mono muted selectable style={{fontSize: 12, lineHeight: 18}}>
            {status}
          </Body>
        ) : (
          <Body muted>{loading ? 'Загрузка…' : 'Нет данных'}</Body>
        )}
      </Card>

      <Card style={{gap: 12}}>
        <Label>адрес vampn</Label>
        <Body muted>Куда приложение ходит за аккаунтом. При смене вы выйдете из аккаунта.</Body>
        <ServerUrlEditor />
      </Card>

      <Row title="Журнал обмена с сервером" onPress={() => setLog(true)} testID="open-log" />
      <ServerLogSheet visible={log} onClose={() => setLog(false)} />
    </Page>
  );
}
