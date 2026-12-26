import {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, Linking, Text, View} from 'react-native';

import {adminError} from './adminError';
import type {Cell, HostingAccount, SpawnStatus} from './api';
import {useAuth} from './auth';
import {CellSheet, ToolsSheet} from './CellTools';
import {
  botsCanMove,
  botsWarning,
  cellCanRename,
  cellFree,
  cellTone,
  PROVIDERS,
  providerName,
  removeWarning,
  spawnBusy,
  swapWarning,
  spawnTitle,
  SPAWN_POLL_MS,
  validAccountName,
} from './servers';
import {fontStyle, useTheme} from './theme';
import {Body, Btn, Card, Field, IconBadge, Label, Notice, Pill, Segmented, Sheet} from './ui';
import {useReconnect} from './useReconnect';

function AccountsSheet({visible, onClose, onChanged}: {visible: boolean; onClose: () => void; onChanged: () => void}) {
  const {api} = useAuth();
  const [accounts, setAccounts] = useState<HostingAccount[]>([]);
  const [providerId, setProviderId] = useState(PROVIDERS[0].id);
  const provider = PROVIDERS.find(p => p.id === providerId) ?? PROVIDERS[0];
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setAccounts((await api.adminAccounts()).accounts);
    } catch (err) {
      setError(adminError(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (visible) {
      setError('');
      setNote('');
      load();
    } else {
      setToken(''); // токен не хранится дольше, чем открыт экран
    }
  }, [visible, load]);

  const run = async (id: string, job: () => Promise<{text: string}>, after?: () => void) => {
    setBusy(id);
    setError('');
    setNote('');
    try {
      const out = await job();
      setNote(out.text.trim());
      after?.();
      await load();
      onChanged();
    } catch (err) {
      setError(adminError(err));
    } finally {
      setBusy('');
    }
  };

  const add = () => {
    const cleanName = name.trim();
    if (!validAccountName(cleanName)) {
      setError('Имя кабинета: латиница в нижнем регистре, цифры, _ и -, до 24 знаков. main и spare заняты.');
      return;
    }
    if (!provider.validToken(token)) {
      setError(`Это не похоже на токен ${provider.title}: он длинный, из букв, цифр и точек. Скопируйте его целиком.`);
      return;
    }
    run('add', () => api.adminAddAccount(cleanName, token.trim()), () => {
      setName('');
      setToken('');
    });
  };

  const remove = (a: HostingAccount) =>
    Alert.alert(`Убрать кабинет «${a.name}»?`, 'Токен будет удалён с сервера. Серверы у хостинга останутся. Если кабинетом пользуется ячейка, сервер откажет.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Убрать', style: 'destructive', onPress: () => run('del-' + a.name, () => api.adminDeleteAccount(a.name))},
    ]);

  return (
    <Sheet visible={visible} onClose={onClose} title="Кабинеты хостинга">
      <View style={{gap: 14}}>
        {error ? <Notice kind="error" text={error} /> : null}
        {note ? <Notice kind="info" text={note} /> : null}
        {accounts.length === 0 && !loading ? <Body muted>Кабинетов пока нет.</Body> : null}
        {accounts.map(a => (
          <Card key={a.name} style={{gap: 8}}>
            <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
              <Body mono weight="700">
                {a.name}
              </Body>
              <View style={{flexDirection: 'row', gap: 6}}>
                <Pill text={providerName(a)} tone="muted" />
                {a.default ? <Pill text="по умолчанию" tone="signal" /> : null}
                <Pill text={a.status === 'ok' ? 'токен принят' : a.status === 'denied' ? 'токен отклонён' : 'нет токена'} tone={a.status === 'ok' ? 'ok' : 'signal'} />
              </View>
            </View>
            {a.balance !== null ? (
              <Body muted mono>
                баланс {a.balance} {a.currency ?? ''}
              </Body>
            ) : null}
            {a.message ? <Body muted>{a.message}</Body> : null}
            <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
              {!a.default ? (
                <Btn small kind="ghost" title="по умолчанию" testID={`acct-default-${a.name}`} onPress={() => run('def-' + a.name, () => api.adminDefaultAccount(a.name))} busy={busy === 'def-' + a.name} disabled={!!busy} />
              ) : null}
              {a.name !== 'main' && a.name !== 'spare' ? (
                <Btn small kind="ghost" title="убрать" testID={`acct-del-${a.name}`} onPress={() => remove(a)} busy={busy === 'del-' + a.name} disabled={!!busy} />
              ) : null}
            </View>
          </Card>
        ))}

        <Label>добавить кабинет</Label>
        {PROVIDERS.length > 1 ? (
          <Segmented value={providerId} onChange={setProviderId} options={PROVIDERS.map(p => ({value: p.id, label: p.title}))} />
        ) : (
          <Body muted>{`Хостинг: ${provider.title}`}</Body>
        )}
        <Body muted>{provider.tokenHelp}</Body>
        <Btn small kind="ghost" title={`открыть страницу токенов ${provider.title}`} testID="open-tokens" onPress={() => Linking.openURL(provider.tokensUrl)} />
        <Field testID="acct-name" label="Имя кабинета (для себя)" value={name} onChangeText={setName} placeholder="например second" />
        <Field testID="acct-token" label={`Токен API ${provider.title}`} value={token} onChangeText={setToken} secureTextEntry placeholder="вставьте токен" />
        <Btn testID="acct-add" title="добавить кабинет" onPress={add} busy={busy === 'add'} disabled={!!busy} />
      </View>
    </Sheet>
  );
}

/** Суперадмин: серверы (ячейки) со всеми действиями над ними, кнопка «развернуть новый сервер» и кабинеты хостинга. */
export function ServersCard() {
  const t = useTheme();
  const {api} = useAuth();
  const [cells, setCells] = useState<Cell[]>([]);
  const [spawn, setSpawn] = useState<SpawnStatus | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [manage, setManage] = useState<Cell | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const [c, s] = await Promise.all([api.adminCells(), api.adminSpawnStatus()]);
      if (alive.current) {
        setCells(c.cells);
        setSpawn(s);
        setError('');
      }
    } catch (err) {
      if (alive.current) {
        setError(adminError(err));
      }
    }
  }, [api]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  useReconnect(load);

  // Пока идёт развёртывание, обновляем ход каждые несколько секунд.
  const running = spawnBusy(spawn?.state);
  useEffect(() => {
    if (!running) {
      return undefined;
    }
    const timer = setInterval(load, SPAWN_POLL_MS);
    return () => clearInterval(timer);
  }, [running, load]);

  const deploy = () =>
    Alert.alert(
      'Развернуть новый сервер?',
      'У хостинга (кабинет по умолчанию) будет арендован новый сервер (Амстердам, самый дешёвый тариф, Debian) с именем vampn_N, и на нём развернётся VPN. Это платно, ограничения по сумме нет. Займёт несколько минут. Ваши текущие ключи не меняются.',
      [
        {text: 'Отмена', style: 'cancel'},
        {
          text: 'Арендовать',
          style: 'destructive',
          onPress: async () => {
            setBusy('spawn');
            setError('');
            try {
              await api.adminSpawn();
              await load();
            } catch (err) {
              setError(adminError(err));
            } finally {
              setBusy('');
            }
          },
        },
      ],
    );

  const moveBots = (cell: Cell) =>
    Alert.alert(`Боты через ячейку «${cell.name}»?`, botsWarning(cell), [
      {text: 'Отмена', style: 'cancel'},
      {
        text: 'Перевести',
        onPress: async () => {
          setBusy('bots-' + cell.cell);
          setError('');
          setNote('');
          try {
            const out = await api.adminSetBots(cell.cell);
            setNote(out.text.trim());
            await load();
          } catch (err) {
            setError(adminError(err));
            await load();
          } finally {
            setBusy('');
          }
        },
      },
    ]);

  const swapCell = (cell: Cell) =>
    Alert.alert(`Заменить сервер ячейки «${cell.name}»?`, swapWarning(cell), [
      {text: 'Отмена', style: 'cancel'},
      {
        text: 'Заменить',
        style: 'destructive',
        onPress: async () => {
          setBusy('swap-' + cell.cell);
          setError('');
          setNote('');
          try {
            await api.adminSwapCell(cell.cell);
            await load();
          } catch (err) {
            setError(adminError(err));
          } finally {
            setBusy('');
          }
        },
      },
    ]);

  const removeCell = (cell: Cell) =>
    Alert.alert(`Убрать ячейку «${cell.name}» насовсем?`, removeWarning(cell), [
      {text: 'Отмена', style: 'cancel'},
      {
        text: 'Убрать',
        style: 'destructive',
        onPress: async () => {
          setBusy('cell-' + cell.cell);
          setError('');
          setNote('');
          try {
            const out = await api.adminDeleteCell(cell.cell);
            setNote((out.text ?? '').trim());
            await load();
          } catch (err) {
            setError(adminError(err));
          } finally {
            setBusy('');
          }
        },
      },
    ]);

  const title = spawnTitle(spawn);
  const failed = spawn?.state === 'failed';

  return (
    <Card style={{gap: 14}}>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
        <IconBadge name="shield" tone="signal" />
        <View style={{flex: 1}}>
          <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 16, lineHeight: 22}}>Серверы</Text>
          <Label style={{marginTop: 2}}>ячейки · до 1000 человек на сервер</Label>
        </View>
      </View>

      {error ? <Notice kind="error" text={error} /> : null}
      {note ? <Notice kind="info" text={note} /> : null}

      {cells.map((c, index) => (
        <View
          key={c.cell}
          testID={`cell-${c.cell}`}
          accessibilityLabel={`ячейка ${c.name}`}
          style={{gap: 4, paddingTop: index ? 14 : 0, borderTopWidth: index ? 1 : 0, borderTopColor: t.border}}>
          <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
            <Body weight="700">{c.name}</Body>
            <View style={{flexDirection: 'row', gap: 6}}>
              {c.bots ? <Pill text="боты" tone="signal" /> : null}
              <Pill text={c.state} tone={cellTone(c.state)} />
            </View>
          </View>
          <Body mono muted style={{fontSize: 13, lineHeight: 19}}>
            {c.ip ?? 'IP ещё нет'} · людей {c.users} из {c.limit}
            {c.handshake ? ` · связь ${c.handshake} назад` : ''}
          </Body>
          {cellFree(c) === 0 ? (
            <Body muted style={{fontSize: 12, lineHeight: 18}}>
              ячейка заполнена
            </Body>
          ) : null}
          <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap', paddingTop: 6}}>
            {botsCanMove(c) ? (
              <Btn small kind="ghost" title="боты сюда" testID={`bots-${c.cell}`} onPress={() => moveBots(c)} busy={busy === 'bots-' + c.cell} disabled={!!busy || running} />
            ) : null}
            <Btn small kind="ghost" title="управление" testID={`manage-${c.cell}`} onPress={() => setManage(c)} disabled={!!busy} />
            <Btn small kind="ghost" title="заменить сервер" testID={`swap-${c.cell}`} onPress={() => swapCell(c)} busy={busy === 'swap-' + c.cell} disabled={!!busy || running} />
            {cellCanRename(c) ? (
              <Btn small kind="ghost" title="убрать" testID={`del-${c.cell}`} onPress={() => removeCell(c)} busy={busy === 'cell-' + c.cell} disabled={!!busy || running} />
            ) : null}
          </View>
        </View>
      ))}

      {title ? (
        <View testID="spawn-status" style={{gap: 6, paddingTop: 14, borderTopWidth: 1, borderTopColor: t.border}}>
          <Notice kind={failed ? 'error' : 'info'} text={title} />
          {spawn && spawn.log.length > 0 ? (
            <Body mono muted selectable style={{fontSize: 12, lineHeight: 18}}>
              {spawn.log.slice(-6).join('\n')}
            </Body>
          ) : null}
        </View>
      ) : null}

      <Btn
        testID="spawn"
        kind="signal"
        icon="zap"        title={running ? 'Разворачиваю сервер…' : busy === 'spawn' ? 'Запускаю…' : 'Развернуть новый сервер'}
        onPress={deploy}
        busy={running || busy === 'spawn'}
        disabled={!!busy || running}
      />
      <Btn testID="tools" kind="ghost" title="управление серверами" onPress={() => setToolsOpen(true)} />
      <Btn testID="accounts" kind="ghost" title="кабинеты хостинга" onPress={() => setAccountsOpen(true)} />
      <Body muted>Новому серверу нужен кабинет хостинга с ключом API. Timeweb - Амстердам, самый дешёвый тариф; OneDash - на 30 дней, локации чередуются (Нью-Йорк, Европа).</Body>

      <AccountsSheet visible={accountsOpen} onClose={() => setAccountsOpen(false)} onChanged={load} />
      <ToolsSheet visible={toolsOpen} cells={cells} onClose={() => setToolsOpen(false)} onChanged={load} />
      <CellSheet cell={manage} onClose={() => setManage(null)} onChanged={load} />
    </Card>
  );
}
