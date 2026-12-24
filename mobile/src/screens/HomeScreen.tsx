import {useCallback, useEffect, useMemo, useState} from 'react';
import {Alert, Text, View} from 'react-native';
import Svg, {Circle, Path} from 'react-native-svg';

import type {ControlResult, IncomingKey, Vote} from '../api';
import {useAuth} from '../auth';
import {ConnectionPanel} from '../ConnectionPanel';
import {useNav} from '../nav';
import {describeError} from '../format';
import {isGuest, keyTitle, pinnedFirst, receivedKeys} from '../keysModel';
import {cabinetState, parseCabinets, parseEmergency, parseStatus, type Cabinet, type ServiceState} from '../serviceStatus';
import {fontStyle, useTheme} from '../theme';
import {ServersCard} from '../ServersCard';
import {PowerButton, type useTunnelPower} from '../TunnelPower';
import {useReconnect} from '../useReconnect';
import {Body, Btn, Card, ErrorNote, IconBadge, Label, Notice, Page, Pill, Segmented, Toggle} from '../ui';
import {VpnTestSheet} from '../VpnTestSheet';

const RADAR_RINGS = [45, 70, 95, 120, 145];

/** Круги-«радар» в углу главной карточки. */
function Radar({color}: {color: string}) {
  return (
    <Svg width={288} height={288} viewBox="0 0 430 240" pointerEvents="none" style={{position: 'absolute', right: -70, top: -40}}>
      {RADAR_RINGS.map(r => (
        <Circle key={r} cx={215} cy={120} r={r} fill="none" stroke={color} strokeWidth={1} />
      ))}
      <Path d="M215 0v240M0 120h430" stroke={color} strokeWidth={1} fill="none" />
    </Svg>
  );
}

function StatusPill({state, loaded}: {state: ServiceState; loaded: boolean}) {
  const t = useTheme();
  const tone = state === 'ok' ? t.ok : state === 'down' ? t.signalSoft : t.muted;
  const text = !loaded ? 'Загрузка…' : state === 'ok' ? 'Сервер работает' : state === 'down' ? 'Сервер не отвечает' : 'Статус получен';
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: tone === t.muted ? t.border : `${tone}66`,
        backgroundColor: tone === t.muted ? t.surfaceAlt : `${tone}14`,
        paddingHorizontal: 12,
        paddingVertical: 6,
      }}>
      <View style={{width: 6, height: 6, borderRadius: 3, backgroundColor: tone}} />
      <Text style={{color: tone, fontFamily: t.font.sans, fontSize: 12}}>{text}</Text>
    </View>
  );
}

/** Чужой ключ (переданный другом): кто дал, работает ли, и вернуть его владельцу. Таких ключей сколько угодно. */
function ForeignKeyCard({held, guest, onConnect, connected}: {
  held: IncomingKey;
  guest: boolean;
  onConnect: (name: string) => void;
  connected: boolean;
}) {
  const {api, refreshUser} = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const giveBack = () =>
    Alert.alert('Вернуть ключ владельцу?', `Ключ «${held.name}» перестанет работать у вас.`, [
      {text: 'Отмена', style: 'cancel'},
      {
        text: 'Вернуть',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          setError('');
          try {
            await api.returnShare(held.id);
            await refreshUser();
          } catch (e) {
            setError(describeError(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  return (
    <Card style={{gap: 12}}>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
        <IconBadge name="key" />
        <View style={{flex: 1}}>
          <Body weight="700" mono>
            {keyTitle(held)}
          </Body>
          <Label style={{marginTop: 2}}>ключ друга · {held.owner_email}</Label>
        </View>
      </View>
      {!held.active ? <Notice kind="error" text="Ключ сейчас отключён у владельца: подключиться не получится, пока он не продлит подписку." /> : null}
      <Body muted>
        {guest
          ? 'Вы пользуетесь ключом друга: доступны кнопка VPN и статистика этого ключа. Управление сервером и свои ключи - с собственной подпиской.'
          : 'Ключ друга работает рядом с вашими: большая кнопка включает тот ключ, которым вы подключались последним.'}
      </Body>
      {error ? <Notice kind="error" text={error} /> : null}
      {held.active && !connected && held.name ? (
        <Btn small title="подключиться этим ключом" onPress={() => onConnect(held.name as string)} disabled={busy} testID={`foreign-connect-${held.id}`} />
      ) : null}
      <Btn kind="ghost" small title="вернуть ключ владельцу" onPress={giveBack} busy={busy} disabled={busy} testID={`foreign-return-${held.id}`} />
    </Card>
  );
}

/** «4 из 9 активных (44%)». */
export function voteLine(v: Vote): string {
  const pct = Math.round(v.percent * 10) / 10;
  return `просят ${v.voters} из ${v.active} активных (${String(pct).replace('.', ',')}%)`;
}

const VOTE_STATE: Record<Vote['status'], string> = {
  open: 'собираем',
  alerted: 'у администратора',
  approved: 'выполнено',
  rejected: 'отклонено',
  expired: 'устарело',
};

/** Просьбы на ячейках пользователя: сколько людей просят то же самое; решает суперадмин. */
function VotesCard({votes}: {votes: Vote[]}) {
  const t = useTheme();
  if (!votes.length) {
    return null;
  }
  return (
    <Card style={{gap: 12}}>
      <Label>просьбы на вашем сервере</Label>
      {votes.map(v => (
        <View key={v.id} testID={`vote-${v.action}`} style={{gap: 6}}>
          <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
            <Body weight="600">{v.title}</Body>
            <Pill text={VOTE_STATE[v.status]} tone={v.status === 'alerted' ? 'signal' : 'muted'} />
          </View>
          <View style={{height: 6, borderRadius: 3, backgroundColor: t.border, overflow: 'hidden'}}>
            <View style={{width: `${Math.min(100, v.percent)}%`, height: 6, backgroundColor: t.signal}} />
          </View>
          <Body muted style={{fontSize: 12, lineHeight: 18}}>
            ячейка {v.cell} · {voteLine(v)}
            {v.my_presses ? ` · вы просили${v.my_presses > 1 ? ` ${v.my_presses} раза` : ''}` : ''}
          </Body>
        </View>
      ))}
      <Body muted style={{fontSize: 12, lineHeight: 18}}>
        Сервер меняет только администратор: он видит, сколько человек просят, и решает.
      </Body>
    </Card>
  );
}

/** Суперадмин: живые просьбы пользователей по ячейкам и решение в одно нажатие (то же, что в веб-админке). */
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

export function HomeScreen({pending, power, onApplied}: {
  pending: boolean;
  power: ReturnType<typeof useTunnelPower>;
  onApplied: () => void;
}) {
  const {openRoutes} = useNav();
  const t = useTheme();
  const {api, user, refreshUser, openPaywall} = useAuth();
  const isAdmin = user?.role === 'admin';
  const guest = isGuest(user);
  const activeKey = (power.phase === 'on' && power.status.name) || power.keyName;
  const [status, setStatus] = useState('');
  const [emergency, setEmergency] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [mode, setMode] = useState<'rotate' | 'force'>('rotate');
  // На каком кабинете хостинга действовать: на активном (как раньше), на основном или на запасном. Выбор только у суперадмина.
  const [target, setTarget] = useState<'auto' | '1' | '2'>('auto');
  const [votes, setVotes] = useState<Vote[]>([]);
  const [voteNote, setVoteNote] = useState('');
  const [testOpen, setTestOpen] = useState(false);
  const [panelRefresh, setPanelRefresh] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // заодно перечитываем «мои ключи»: без ключей большая кнопка VPN пропадает
      refreshUser().catch(() => undefined);
      const [s, e] = await Promise.all([api.status(), isAdmin ? api.emergency('status') : Promise.resolve(null)]);
      setStatus(s.text.trim());
      setEmergency(e ? e.text.trim() : '');
      if (!guest) {
        // просьбы пользователей: у суперадмина - все живые, у остальных - на ячейках их ключей
        (isAdmin ? api.adminVotes('live').then(r => r.votes) : api.votes())
          .then(items => {
            if (Array.isArray(items)) setVotes(items);
          })
          .catch(() => undefined);
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [api, isAdmin, guest, refreshUser]);

  useEffect(() => {
    load();
  }, [load]);

  useReconnect(load);

  const info = useMemo(() => parseStatus(status), [status]);
  const cabinets = useMemo(() => parseCabinets(status), [status]);
  const multi = isAdmin && cabinets.length > 1;
  const chosen = multi && target !== 'auto' ? cabinets.find(c => String(c.server) === target) : undefined;
  const emergencyState = useMemo(() => parseEmergency(emergency), [emergency]);

  // Что ушло на сервер и что он ответил, показывает строка журнала внизу экрана (ServerLogBar).
  const act = async (id: string, job: () => Promise<unknown>) => {
    setBusy(id);
    setError('');
    setVoteNote('');
    try {
      const out = (await job()) as ControlResult | undefined;
      // обычный пользователь сервер не трогает: его нажатие - просьба, она ушла администратору
      if (out && typeof out === 'object' && out.vote) {
        setVoteNote(`Просьба «${out.vote.title}» передана администратору: ${voteLine(out.vote)}.`);
      }
      load();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy('');
    }
  };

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

  const switchCabinet = (cabinet: Cabinet) => {
    Alert.alert(
      `Перейти на кабинет «${cabinet.label}»?`,
      'Туннель переключится на адрес этого кабинета, IP не меняется. Ключи не рассылаются: у кого в ключе прежний адрес, подключение заработает, только пока тот адрес доступен.',
      [
        {text: 'Отмена', style: 'cancel'},
        {text: 'Перейти', style: 'destructive', onPress: () => act('use', () => api.useServer(cabinet.server))},
      ],
    );
  };

  const reboot = () => {
    const go = (hard: boolean) => act('reboot', () => api.reboot(hard));
    if (!isAdmin) {
      Alert.alert('Попросить перезагрузить сервер?', 'Просьба уйдёт администратору: он видит, сколько человек на вашем сервере просят то же самое, и решает.', [
        {text: 'Отмена', style: 'cancel'},
        {text: 'Попросить', onPress: () => go(false)},
      ]);
      return;
    }
    Alert.alert('Перезагрузить VPN-сервер?', 'Подключение пропадёт на пару минут.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Перезагрузить', style: 'destructive', onPress: () => go(false)},
      {text: 'Жёстко', style: 'destructive' as const, onPress: () => go(true)},
    ]);
  };

  /** Обычный пользователь: попросить аварийный сервер (решает суперадмин). */
  const askEmergency = () => {
    Alert.alert('Попросить аварийный сервер?', 'Если VPN совсем не работает, администратор может включить запасной канал. Просьба уйдёт ему вместе с просьбами других людей на вашем сервере.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Попросить', onPress: () => act('emergency', () => api.emergency('on'))},
    ]);
  };

  const decide = (v: Vote, approve: boolean) => {
    const go = () => act(`vote-${v.id}`, () => api.decideVote(v.id, approve));
    Alert.alert(approve ? `Выполнить: ${v.title}?` : 'Отклонить просьбу?', `Ячейка ${v.cell}: ${voteLine(v)}.`, [
      {text: 'Отмена', style: 'cancel'},
      {text: approve ? 'Выполнить' : 'Отклонить', style: approve ? 'destructive' : 'default', onPress: go},
    ]);
  };

  const showServer = () => act('server', () => api.server());

  const setEmergencyMode = (value: 'on' | 'off') => {
    Alert.alert(value === 'on' ? 'Включить аварийный канал?' : 'Выключить аварийный канал?', '', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Да', onPress: () => act('emergency', () => api.emergency(value))},
    ]);
  };

  const emergencyLabel = emergencyState === 'on' ? 'включён' : emergencyState === 'off' ? 'выключен' : loading ? 'загрузка…' : 'нет данных';

  return (
    <Page compact={power.visible} title={power.visible ? '' : 'Управление сервером'} refreshing={loading} onRefresh={() => {
      setPanelRefresh(n => n + 1);
      return load();
    }}>
      {error ? <ErrorNote text={error} /> : null}
      {power.visible ? (
        <ConnectionPanel
          status={power.status}
          phase={power.changing && power.phase === 'on' ? 'starting' : power.phase}
          label={power.changing && power.phase === 'on' ? 'Переключение…' : power.label}
          now={power.now}
          upSince={power.upSince}
          refresh={panelRefresh}
          controls={
            <View style={{gap: 12, alignItems: 'center'}}>
              <PowerButton phase={power.phase} onPress={async () => {
                if (await power.press()) onApplied();
              }} />
              <Btn kind="ghost" icon="key" arrow testID="home-key"
                title={`Основной ключ: ${activeKey}`}
                onPress={() => openRoutes(true)} />
            </View>
          }
        />
      ) : null}
      {power.visible && power.error ? <Notice kind="error" text={power.error} /> : null}
      {power.visible && !power.error && power.notice ? <Notice kind="info" text={power.notice} /> : null}
      {power.visible && power.stalled ? (
        <Notice kind="error" text="VPN-сервер не отвечает. Нажмите кнопку VPN, чтобы отключиться." />
      ) : null}
      {pending && power.visible && power.phase === 'on' && power.keyName ? (
        <Btn title={`Применить маршруты · ${power.keyName}`} testID="route-apply" disabled={power.changing}
          onPress={() => {
            const name = power.keyName;
            if (!name) return;
            Alert.alert('Переподключить VPN?', 'Текущий сеанс завершится. Во время переключения трафик может идти напрямую.', [
              {text: 'Отмена', style: 'cancel'},
              {text: 'Переподключить', onPress: async () => {
                if (await power.connectWith(name)) onApplied();
              }},
            ]);
          }} />
      ) : null}
      <Btn kind="ghost" icon="routes" arrow title="Маршруты" testID="home-routes" onPress={() => openRoutes()} />
      {power.visible && !guest ? (
        <Btn kind="ghost" icon="zap" arrow title="тестировать VPN" onPress={() => setTestOpen(true)} testID="vpn-test" />
      ) : null}
      {!guest && (!power.visible || info.ip || info.tunnel || info.fails || status) ? (
      <Card style={{overflow: 'hidden'}}>
        <Radar color={t.border} />
        <View style={{flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 10}}>
          <StatusPill state={info.state} loaded={!!status} />
        </View>
        {info.ip ? <View>
          <Body muted>IP сервера</Body>
          <Text
            selectable
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{color: t.text, ...fontStyle(t, 'mono'), fontSize: 27, letterSpacing: -1, marginTop: 4}}>
            {info.ip}
          </Text>
        </View> : null}
        <View style={{flexDirection: 'row', marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: t.border}}>
          <View style={{flex: 1}}>
            <Label>туннель</Label>
            <Body weight="600" style={{marginTop: 6}}>
              {info.tunnel || '—'}
            </Body>
          </View>
          <View style={{flex: 1, borderLeftWidth: 1, borderLeftColor: t.border, paddingLeft: 20}}>
            <Label>без связи</Label>
            <Body weight="600" style={{marginTop: 6}}>
              {info.fails || '—'}
            </Body>
          </View>
        </View>
      </Card>) : null}

      <VpnTestSheet visible={testOpen} onClose={() => setTestOpen(false)} keyName={activeKey || null} tunnelUp={power.phase === 'on'} />

      {voteNote ? <Notice kind="info" text={voteNote} /> : null}
      {isAdmin ? <AdminVotesCard votes={votes} onDecide={decide} busy={busy} /> : guest ? null : <VotesCard votes={votes} />}

      {pinnedFirst(receivedKeys(user).filter(k => k.status === 'accepted')).map(held => (
        <ForeignKeyCard
          key={held.id}
          held={held}
          guest={guest}
          onConnect={name => {
            power.connectWith(name);
          }}
          connected={power.phase === 'on' && power.status.name === held.name}
        />
      ))}

      {guest ? (
        <Btn kind="signal" title="оформить свою подписку" onPress={() => openPaywall()} testID="guest-subscribe" />
      ) : null}

      {multi && !guest ? (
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
              arrow
              title={busy === 'use' ? 'Переключаю…' : `Перейти на «${chosen.label}»`}
              onPress={() => switchCabinet(chosen)}
              busy={busy === 'use'}
              disabled={!!busy}
            />
          ) : null}
        </Card>
      ) : null}

      {guest ? null : (
        <Card style={{gap: 16}}>
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
            <IconBadge name="refresh" tone="signal" />
            <View style={{flex: 1}}>
              <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 18, lineHeight: 24}}>Новый адрес. Тот же доступ.</Text>
              <Label style={{marginTop: 2}}>смена IP-адреса</Label>
            </View>
          </View>
          <Body muted>
            {isAdmin
              ? 'VPN перестал работать? Смените IP вручную или доверьтесь автоматическому сторожу: обычно он делает это сам.'
              : 'VPN перестал работать? Обычно сторож сервера меняет IP сам. Если нет - попросите: администратор видит, сколько человек на вашем сервере просят того же, и решает.'}
          </Body>
          {isAdmin ? (
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                {value: 'rotate', label: 'если заблокирован'},
                {value: 'force', label: 'принудительно'},
              ]}
            />
          ) : null}
          <Btn
            testID="rotate"
            kind="signal"
            icon="refresh"
            arrow
            title={
              !isAdmin
                ? busy === 'rotate'
                  ? 'Передаю просьбу…'
                  : 'Попросить сменить IP'
                : busy === 'rotate'
                ? 'Меняю IP, ждём сервер…'
                : chosen
                ? `Сменить IP: ${chosen.label}`
                : 'Сменить IP-адрес'
            }
            onPress={rotate}
            busy={busy === 'rotate'}
            disabled={!!busy}
          />
          <View style={{flexDirection: 'row', gap: 8}}>
            <View style={{flex: 1}}>
              <Btn kind="ghost" title={isAdmin ? 'Перезагрузить' : 'Попросить перезагрузку'} onPress={reboot} busy={busy === 'reboot'} disabled={!!busy} />
            </View>
            <View style={{flex: 1}}>
              <Btn kind="ghost" arrow title="О сервере" onPress={showServer} busy={busy === 'server'} disabled={!!busy} />
            </View>
          </View>
          {isAdmin ? null : (
            <Btn kind="ghost" title="Попросить аварийный сервер" onPress={askEmergency} busy={busy === 'emergency'} disabled={!!busy} testID="ask-emergency" />
          )}
        </Card>
      )}

      {isAdmin ? (
        <Card style={{gap: 16}}>
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
            <IconBadge name="zap" />
            <View style={{flex: 1}}>
              <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 16, lineHeight: 22}}>План Б — всегда рядом</Text>
              <Body muted style={{fontSize: 12, lineHeight: 18, marginTop: 2}}>
                Аварийный канал · {emergencyLabel}
              </Body>
            </View>
            <Toggle
              testID="emergency-toggle"
              label="Аварийный канал"
              value={emergencyState === 'on'}
              disabled={!!busy}
              onValueChange={next => setEmergencyMode(next ? 'on' : 'off')}
            />
          </View>
          <Body muted>Резервное соединение, когда основной канал недоступен.</Body>
          {emergency ? (
            <Body mono muted selectable>
              {emergency}
            </Body>
          ) : null}
        </Card>
      ) : null}

      {isAdmin ? <ServersCard /> : null}

      {guest ? null : (
        <Card style={{gap: 8}}>
          <Label>состояние</Label>
          {status ? (
            <Body mono selectable>
              {status}
            </Body>
          ) : (
            <Body muted>{loading ? 'Загрузка…' : 'Нет данных'}</Body>
          )}
        </Card>
      )}
    </Page>
  );
}
