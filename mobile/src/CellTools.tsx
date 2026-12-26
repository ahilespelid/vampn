import {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, Pressable, View} from 'react-native';

import {adminError} from './adminError';
import type {Cell, CellTest, CellUser} from './api';
import {useAuth} from './auth';
import {CellList} from './CellList';
import {OwnCellsTool} from './OwnCellsAdmin';
import {
  adoptWarning,
  cellActive,
  cellCanMailKey,
  cellCanRename,
  cellCanResume,
  cellChoice,
  firstChoosable,
  HOURS_DEFAULT,
  HOURS_MAX,
  moveCandidates,
  moveWarning,
  parseHours,
  validCellName,
  validPublicIp,
} from './servers';
import {useTheme} from './theme';
import {Body, Btn, Empty, Field, Label, Notice, Pill, Segmented, Sheet} from './ui';

/** Запуск действий суперадмина: что идёт сейчас, ошибка и ответ vampn. */
function useRunner() {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reset = useCallback(() => {
    setError('');
    setNote('');
  }, []);

  const run = useCallback(async (id: string, job: () => Promise<{text?: string}>): Promise<boolean> => {
    setBusy(id);
    setError('');
    setNote('');
    try {
      const out = await job();
      if (alive.current) {
        setNote((out.text ?? '').trim());
      }
      return true;
    } catch (err) {
      if (alive.current) {
        setError(adminError(err));
      }
      return false;
    } finally {
      if (alive.current) {
        setBusy('');
      }
    }
  }, []);

  return {busy, error, note, run, reset};
}

/** Ответ vampn как есть: таблицы и несколько строк читаются только моноширинным шрифтом. */
function Output({text, testID}: {text: string; testID?: string}) {
  return text ? (
    <Body mono muted selectable testID={testID} style={{fontSize: 12, lineHeight: 18}}>
      {text}
    </Body>
  ) : null;
}

function confirm(title: string, message: string, label: string, onPress: () => void, destructive = false) {
  Alert.alert(title, message, [
    {text: 'Отмена', style: 'cancel'},
    {text: label, style: destructive ? 'destructive' : 'default', onPress},
  ]);
}

/** Итог проверки ячейки: итог одной строкой и по строке на проверку (ок / НЕТ / для сведения). */
export function CellTestView({test}: {test: CellTest}) {
  const t = useTheme();
  return (
    <View testID="cell-test-result" style={{gap: 8}}>
      <Notice kind={test.ok ? 'info' : 'error'} text={test.ok ? 'Ячейка работает' : 'У ячейки беда'} />
      {test.checks.map(c => (
        <View key={c.id} testID={`cell-check-${c.id}`} style={{flexDirection: 'row', gap: 10, alignItems: 'flex-start'}}>
          <Body weight="700" style={{width: 64, fontSize: 13, lineHeight: 19}}>
            {c.label}
          </Body>
          <Body weight="700" style={{width: 34, fontSize: 13, lineHeight: 19, color: c.ok === true ? t.ok : c.ok === false ? t.signal : t.muted}}>
            {c.ok === true ? 'ок' : c.ok === false ? 'НЕТ' : '·'}
          </Body>
          <Body muted style={{flex: 1, fontSize: 13, lineHeight: 19}}>
            {c.text}
          </Body>
        </View>
      ))}
    </View>
  );
}

/** Всё, что vampn умеет делать с одной ячейкой, под рукой у суперадмина. */
export function CellSheet({cell, onClose, onChanged}: {cell: Cell | null; onClose: () => void; onChanged: () => void}) {
  const {api} = useAuth();
  const {busy, error, note, run, reset} = useRunner();
  const [status, setStatus] = useState('');
  const [test, setTest] = useState<CellTest | null>(null);
  const [name, setName] = useState('');
  const n = cell?.cell ?? 0;
  const current = cell?.name ?? '';

  useEffect(() => {
    reset();
    setStatus('');
    setTest(null);
    setName(current);
  }, [n, current, reset]);

  if (!cell) {
    return <Sheet visible={false} onClose={onClose} title="" children={null} />;
  }

  const go = async (id: string, job: () => Promise<{text?: string}>) => {
    await run(id, job);
    onChanged();
  };
  const ask = (id: string, title: string, message: string, label: string, job: () => Promise<{text?: string}>, destructive = false) =>
    confirm(title, message, label, () => go(id, job), destructive);

  const showStatus = () =>
    run('status', async () => {
      const out = await api.adminCellStatus(n);
      setStatus(out.text.trim());
      return {};
    });

  const runTest = () =>
    run('test', async () => {
      setTest(null);
      setTest(await api.adminTestCell(n));
      return {};
    });

  const wanted = name.trim();
  const rename = () => go('rename', () => api.adminRenameCell(n, wanted));

  return (
    <Sheet visible onClose={onClose} title={`Ячейка «${cell.name}»`}>
      <View style={{gap: 14}}>
        <View style={{flexDirection: 'row', gap: 6, flexWrap: 'wrap'}}>
          <Pill text={cell.state} tone={cellActive(cell) ? 'ok' : cell.state === 'ошибка' ? 'signal' : 'muted'} />
          {cell.bots ? <Pill text="боты" tone="signal" /> : null}
          <Pill text={`людей ${cell.users} из ${cell.limit}`} tone="muted" />
        </View>
        <Body mono muted style={{fontSize: 13, lineHeight: 19}}>
          {cell.ip ?? 'IP ещё нет'}
          {cell.handshake ? ` · связь ${cell.handshake} назад` : ''}
        </Body>
        {error ? <Notice kind="error" text={error} /> : null}
        <Output text={note} testID="cell-output" />

        <Label>состояние</Label>
        <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
          <Btn small kind="ghost" title="показать состояние" testID="cell-status" onPress={showStatus} busy={busy === 'status'} disabled={!!busy} />
          <Btn small title="проверить ячейку" testID="cell-test" onPress={runTest} busy={busy === 'test'} disabled={!!busy} />
        </View>
        {busy === 'test' ? (
          <Body muted>Проверяю адрес сервера, туннель и сам VPN через временный ключ - обычно 10-30 секунд.</Body>
        ) : null}
        {test ? <CellTestView test={test} /> : null}
        <Output text={status} testID="cell-status-text" />

        {cellCanRename(cell) ? (
          <>
            <Label>имя</Label>
            <Field testID="cell-name" label="имя ячейки" value={name} onChangeText={setName} placeholder="vampn-ams" autoCapitalize="none" />
            {wanted && !validCellName(wanted) ? <Notice kind="error" text="Латиница, цифры, _ . -, до 32 знаков, не с дефиса." /> : null}
            <Btn
              small
              kind="ghost"
              title="переименовать"
              testID="cell-rename"
              onPress={rename}
              busy={busy === 'rename'}
              disabled={!!busy || !validCellName(wanted) || wanted === current}
            />
          </>
        ) : null}

        <Label>сервер</Label>
        {n === 1 ? <Body muted>Для основной ячейки смену IP с выбором кабинета удобнее делать на главном экране.</Body> : null}
        <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
          <Btn
            small
            kind="ghost"
            title="сменить IP"
            testID="cell-rotate"
            busy={busy === 'rotate'}
            disabled={!!busy}
            onPress={() =>
              ask('rotate', `Сменить IP сервера «${cell.name}»?`, 'У сервера появится новый адрес. Пользователям ячейки уйдут новые ключи на почту.', 'Сменить', () => api.adminCellRotate(n, false))
            }
          />
          <Btn
            small
            kind="ghost"
            title="сменить IP принудительно"
            testID="cell-rotate-force"
            busy={busy === 'rotate-force'}
            disabled={!!busy}
            onPress={() =>
              ask('rotate-force', `Сменить IP «${cell.name}» принудительно?`, 'Адрес сменится, даже если он не заблокирован и лимит новых IP за сутки почти выбран.', 'Сменить', () => api.adminCellRotate(n, true), true)
            }
          />
        </View>
        <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
          <Btn
            small
            kind="ghost"
            title="перезагрузить"
            testID="cell-reboot"
            busy={busy === 'reboot'}
            disabled={!!busy}
            onPress={() => ask('reboot', `Перезагрузить сервер «${cell.name}»?`, 'Подключения оборвутся на пару минут.', 'Перезагрузить', () => api.adminCellReboot(n, false))}
          />
          <Btn
            small
            kind="ghost"
            title="жёсткая перезагрузка"
            testID="cell-reboot-hard"
            busy={busy === 'reboot-hard'}
            disabled={!!busy}
            onPress={() =>
              ask('reboot-hard', `Жёстко перезагрузить «${cell.name}»?`, 'Сервер выключится сразу, как по питанию. Подключения оборвутся на несколько минут.', 'Перезагрузить', () => api.adminCellReboot(n, true), true)
            }
          />
        </View>

        <Label>пользователи</Label>
        <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
          <Btn small kind="ghost" title="применить список" testID="cell-users" onPress={() => go('users', () => api.adminCellUsers(n))} busy={busy === 'users'} disabled={!!busy} />
          <Btn small kind="ghost" title="обновить копию ключей" testID="cell-mirror" onPress={() => go('mirror', () => api.adminCellMirror(n))} busy={busy === 'mirror'} disabled={!!busy} />
          <Btn small kind="ghost" title="сверить адрес туннеля" testID="cell-sync" onPress={() => go('sync', () => api.adminCellSync(n))} busy={busy === 'sync'} disabled={!!busy} />
          <Btn
            small
            kind="ghost"
            title="разослать ключи"
            testID="cell-resendall"
            busy={busy === 'resendall'}
            disabled={!!busy}
            onPress={() => ask('resendall', 'Разослать ключи ячейки?', `Пользователи ячейки «${cell.name}» получат на почту свои ключи ещё раз.`, 'Разослать', () => api.adminCellResendAll(n))}
          />
          {cellCanMailKey(cell) ? (
            <Btn small kind="ghost" title="ключ почты" testID="cell-mailkey" onPress={() => go('mailkey', () => api.adminCellMailKey(n))} busy={busy === 'mailkey'} disabled={!!busy} />
          ) : null}
        </View>
        {cellCanMailKey(cell) ? <Body muted>«Ключ почты» помогает, когда письма с ключами из этой ячейки не уходят (ошибка relay failed, Permission denied).</Body> : null}

        <Label>замена и развёртывание</Label>
        <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
          <Btn
            small
            kind="ghost"
            title="остановить замену"
            testID="cell-swap-abort"
            busy={busy === 'abort'}
            disabled={!!busy}
            onPress={() =>
              ask('abort', 'Остановить замену сервера?', 'Идущая замена прервётся, прежний сервер ячейки вернётся в работу. Если замены нет, vampn так и ответит.', 'Остановить', () => api.adminCellSwapAbort(n), true)
            }
          />
          {cellCanResume(cell) ? (
            <Btn
              small
              kind="ghost"
              title="продолжить развёртывание"
              testID="cell-resume"
              busy={busy === 'resume'}
              disabled={!!busy}
              onPress={() => ask('resume', 'Продолжить развёртывание?', 'Развёртывание продолжится на уже арендованном сервере ячейки. Ход виден в карточке «Серверы».', 'Продолжить', () => api.adminCellResume(n))}
            />
          ) : null}
        </View>
      </View>
    </Sheet>
  );
}

function MoveTool({cells, onChanged}: {cells: Cell[]; onChanged: () => void}) {
  const t = useTheme();
  const {api} = useAuth();
  const {busy, error, note, run} = useRunner();
  const [users, setUsers] = useState<CellUser[]>([]);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [target, setTarget] = useState(firstChoosable(cells));

  const load = useCallback(
    () =>
      run('load', async () => {
        const out = await api.adminCellUsersList();
        setUsers(out.users);
        return {};
      }),
    [api, run],
  );

  useEffect(() => {
    load();
  }, [load]);

  const to = cells.find(c => String(c.cell) === target && cellChoice(c).ok);
  const {shown, total} = moveCandidates(users, query, to ? to.cell : null);
  const toggle = (name: string) => setPicked(list => (list.includes(name) ? list.filter(x => x !== name) : [...list, name]));

  const move = () => {
    if (!to || picked.length === 0) {
      return;
    }
    confirm(`Перенести в «${to.name}»?`, moveWarning(picked, to), 'Перенести', async () => {
      const names = picked;
      const ok = await run('move', () => api.adminMoveUsers(names, to.cell));
      if (ok) {
        setPicked([]);
        await load();
      }
      onChanged();
    }, true);
  };

  return (
    <View style={{gap: 14}}>
      <Body muted>Выберите людей и ячейку. В новой ячейке им уйдут новые ключи на почту, старые перестанут работать.</Body>
      {error ? <Notice kind="error" text={error} /> : null}
      <Label>куда переносим</Label>
      <CellList cells={cells} value={target} onChange={setTarget} testIDPrefix="move-cell" />
      <Field testID="move-search" label="Поиск по имени или почте" value={query} onChangeText={setQuery} placeholder="например ivan" autoCapitalize="none" />
      {users.length === 0 && busy !== 'load' ? <Empty text="Список пользователей пуст." /> : null}
      {shown.map(u => {
        const on = picked.includes(u.name);
        return (
          <Pressable
            key={u.name}
            testID={`move-user-${u.name}`}
            accessibilityRole="checkbox"
            accessibilityState={{checked: on}}
            onPress={() => toggle(u.name)}
            style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.border}}>
            <View style={{flex: 1}}>
              <Body weight="700">{u.name}</Body>
              <Body muted style={{fontSize: 12, lineHeight: 18}}>
                ячейка {u.cell}
                {u.last ? ` · ${u.last}` : ''}
              </Body>
            </View>
            {on ? <Pill text="выбран" tone="signal" /> : null}
          </Pressable>
        );
      })}
      {total > shown.length ? <Body muted>Показаны первые {shown.length} из {total}, остальных найдёт поиск.</Body> : null}
      <Output text={note} testID="move-output" />
      <Btn
        testID="move-run"
        kind="signal"        title={picked.length ? `Перенести: ${picked.length}` : 'Перенести'}
        onPress={move}
        busy={busy === 'move'}
        disabled={!!busy || picked.length === 0 || !to}
      />
    </View>
  );
}

/** Один пользователь: в какой он ячейке и перенос в другую (суперадмин). Показывается в карточке пользователя. */
export function MoveUser({name}: {name: string}) {
  const {api} = useAuth();
  const {busy, error, note, run} = useRunner();
  const [cells, setCells] = useState<Cell[]>([]);
  const [current, setCurrent] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [target, setTarget] = useState('');

  const load = useCallback(
    () =>
      run('load', async () => {
        const [list, users] = await Promise.all([api.adminCells(), api.adminCellUsersList()]);
        setCells(list.cells);
        const me = users.users.find(u => u.name === name);
        setCurrent(me ? me.cell : null);
        setLoaded(true);
        return {};
      }),
    [api, name, run],
  );

  useEffect(() => {
    load();
  }, [load]);

  const here = cells.find(c => c.cell === current);
  const to = cells.find(c => String(c.cell) === target && cellChoice(c).ok && c.cell !== current);

  const move = () => {
    if (!to) {
      return;
    }
    confirm(`Перенести «${name}» в «${to.name}»?`, moveWarning([name], to), 'Перенести', async () => {
      if (await run('move', () => api.adminMoveUsers([name], to.cell))) {
        setCurrent(to.cell);
        setTarget('');
      }
    }, true);
  };

  return (
    <View style={{gap: 12}}>
      <Label>сервер</Label>
      {error ? <Notice kind="error" text={error} /> : null}
      <Body muted testID="one-current">
        {!loaded
          ? busy === 'load'
            ? 'Узнаю, в какой ячейке пользователь…'
            : 'Список ячеек не загрузился.'
          : here
            ? `Сейчас в ячейке «${here.name}» (№${here.cell}).`
            : current
              ? `Сейчас в ячейке №${current}.`
              : 'vampn не показал, в какой ячейке пользователь.'}
      </Body>
      {loaded ? <Label>перенести в</Label> : null}
      {loaded ? <CellList cells={cells} value={target} onChange={setTarget} exclude={current} testIDPrefix="one-cell" /> : null}
      <Output text={note} testID="one-output" />
      <Btn
        testID="one-move"
        kind="signal"        title={to ? `Перенести в «${to.name}»` : 'Перенести'}
        onPress={move}
        busy={busy === 'move'}
        disabled={!!busy || !to}
      />
      {!loaded && busy !== 'load' ? <Btn small kind="ghost" title="повторить" onPress={load} testID="one-reload" /> : null}
    </View>
  );
}

function RescueTool({cells, onChanged}: {cells: Cell[]; onChanged: () => void}) {
  const {api} = useAuth();
  const {busy, error, note, run, reset} = useRunner();
  const [target, setTarget] = useState(firstChoosable(cells));
  const [hours, setHours] = useState('');
  const [previewed, setPreviewed] = useState('');
  const parsed = parseHours(hours);
  const key = `${target}/${parsed.ok ? parsed.hours ?? '' : '?'}`;
  const to = cells.find(c => String(c.cell) === target && cellChoice(c).ok);

  const preview = async () => {
    if (!to || !parsed.ok) {
      return;
    }
    const hrs = parsed.hours;
    if (await run('dry', () => api.adminRescue(to.cell, {hours: hrs, dry: true}))) {
      setPreviewed(key);
    }
  };

  const rescue = () => {
    if (!to || !parsed.ok) {
      return;
    }
    const hrs = parsed.hours;
    confirm(`Перенести отвалившихся в «${to.name}»?`, 'Каждому, кого перенесут, уйдёт на почту новый ключ, старый перестанет работать.', 'Перенести', async () => {
      await run('rescue', () => api.adminRescue(to.cell, {hours: hrs, dry: false}));
      setPreviewed('');
      onChanged();
    }, true);
  };

  return (
    <View style={{gap: 14}}>
      <Body muted>
        «Отвалившийся» - тот, кто не подключался дольше порога, ни разу не подключался или у кого ячейка совсем не отвечает. Сначала посмотрите, кого перенесут, потом переносите.
      </Body>
      {error ? <Notice kind="error" text={error} /> : null}
      <Label>куда переносим</Label>
      <CellList
        cells={cells}
        value={target}
        testIDPrefix="rescue-cell"
        onChange={v => {
          setTarget(v);
          reset();
        }}
      />
      <Field
        testID="rescue-hours"
        label={`Порог, часов (по умолчанию ${HOURS_DEFAULT}, не больше ${HOURS_MAX})`}
        value={hours}
        onChangeText={v => {
          setHours(v);
          reset();
        }}
        placeholder={String(HOURS_DEFAULT)}
        keyboardType="number-pad"
      />
      {!parsed.ok ? <Notice kind="error" text={`Порог: целое число часов от 1 до ${HOURS_MAX}.`} /> : null}
      <Output text={note} testID="rescue-output" />
      <Btn testID="rescue-dry" kind="ghost" title="показать, кого перенесут" onPress={preview} busy={busy === 'dry'} disabled={!!busy || !to || !parsed.ok} />
      {previewed === key && !error ? (
        <Btn testID="rescue-run" kind="signal" title="Перенести по-настоящему" onPress={rescue} busy={busy === 'rescue'} disabled={!!busy || !to || !parsed.ok} />
      ) : null}
    </View>
  );
}

function AdoptTool({onChanged}: {onChanged: () => void}) {
  const {api} = useAuth();
  const {busy, error, note, run} = useRunner();
  const [ip, setIp] = useState('');
  const [rescue, setRescue] = useState<'yes' | 'no'>('yes');
  const [hours, setHours] = useState('');
  const [problem, setProblem] = useState('');

  const adopt = () => {
    const parsed = parseHours(hours);
    if (!validPublicIp(ip)) {
      setProblem('Нужен IPv4 сервера из интернета, например 203.0.113.9 (не адрес из локальной сети).');
      return;
    }
    if (!parsed.ok) {
      setProblem(`Порог: целое число часов от 1 до ${HOURS_MAX}.`);
      return;
    }
    setProblem('');
    const address = ip.trim();
    const doRescue = rescue === 'yes';
    const hrs = doRescue ? parsed.hours : undefined;
    confirm('Принять сервер как ячейку?', adoptWarning(address, doRescue, hrs), 'Принять', async () => {
      await run('adopt', () => api.adminAdopt(address, {rescue: doRescue, hours: hrs}));
      onChanged();
    }, true);
  };

  return (
    <View style={{gap: 14}}>
      <Body muted>
        Для сервера, который уже подготовили командой vampn init (из клона репозитория). Если homeserv ещё не пускают на сервер, vampn назовёт одну строку для authorized_keys, она появится в ответе. Ход виден в карточке «Серверы».
      </Body>
      {problem ? <Notice kind="error" text={problem} /> : null}
      {error ? <Notice kind="error" text={error} /> : null}
      <Field testID="adopt-ip" label="IP сервера" value={ip} onChangeText={setIp} placeholder="например 203.0.113.9" keyboardType="numbers-and-punctuation" autoCapitalize="none" />
      <Label>отвалившиеся</Label>
      <Segmented
        value={rescue}
        onChange={setRescue}
        options={[
          {value: 'yes', label: 'перенести в новую'},
          {value: 'no', label: 'никого не переносить'},
        ]}
      />
      {rescue === 'yes' ? (
        <Field
          testID="adopt-hours"
          label={`Порог, часов (по умолчанию ${HOURS_DEFAULT})`}
          value={hours}
          onChangeText={setHours}
          placeholder={String(HOURS_DEFAULT)}
          keyboardType="number-pad"
        />
      ) : null}
      <Output text={note} testID="adopt-output" />
      <Btn testID="adopt-run" kind="signal" title="Принять сервер" onPress={adopt} busy={busy === 'adopt'} disabled={!!busy} />
    </View>
  );
}

function SnapshotTool() {
  const {api} = useAuth();
  const {busy, error, run} = useRunner();
  const [text, setText] = useState('');

  const load = () =>
    run('snapshot', async () => {
      const out = await api.adminSnapshot();
      setText(out.text.trim());
      return {};
    });

  return (
    <View style={{gap: 14}}>
      <Body muted>Настройки действующего VPN-сервера без ключей: только чтение.</Body>
      {error ? <Notice kind="error" text={error} /> : null}
      <Btn testID="snapshot-run" kind="ghost" title="показать настройки" onPress={load} busy={busy === 'snapshot'} disabled={!!busy} />
      <Output text={text} testID="snapshot-text" />
    </View>
  );
}

type Tool = 'menu' | 'move' | 'rescue' | 'adopt' | 'snapshot' | 'own';

const TOOL_TITLES: Record<Tool, string> = {
  menu: 'Управление серверами',
  move: 'Перенос людей',
  rescue: 'Спасение отвалившихся',
  adopt: 'Принять готовый сервер',
  snapshot: 'Настройки VPN-сервера',
  own: 'Ячейки людей и закрепления',
};

/** Действия над всеми ячейками сразу: перенос и спасение людей, усыновление сервера, рассылка скрипта. */
export function ToolsSheet({visible, cells, onClose, onChanged}: {visible: boolean; cells: Cell[]; onClose: () => void; onChanged: () => void}) {
  const {api} = useAuth();
  const {busy, error, note, run, reset} = useRunner();
  const [tool, setTool] = useState<Tool>('menu');

  useEffect(() => {
    if (visible) {
      setTool('menu');
      reset();
    }
  }, [visible, reset]);

  const open = (next: Tool) => {
    reset();
    setTool(next);
  };
  const go = async (id: string, job: () => Promise<{text?: string}>) => {
    await run(id, job);
    onChanged();
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={TOOL_TITLES[tool]}>
      {tool === 'menu' ? (
        <View style={{gap: 12}}>
          {error ? <Notice kind="error" text={error} /> : null}
          <Output text={note} testID="tools-output" />
          <Btn testID="tool-move" kind="ghost" title="перенести людей в другую ячейку" onPress={() => open('move')} />
          <Btn testID="tool-rescue" kind="ghost" title="спасти отвалившихся" onPress={() => open('rescue')} />
          <Btn testID="tool-adopt" kind="ghost" title="принять готовый сервер" onPress={() => open('adopt')} />
          <Btn testID="tool-snapshot" kind="ghost" title="настройки VPN-сервера" onPress={() => open('snapshot')} />
          <Btn testID="tool-own" kind="ghost" title="ячейки людей и закрепление ключей" onPress={() => open('own')} />
          <Label>везде сразу</Label>
          <Btn
            testID="tool-users-all"
            kind="ghost"
            title="применить списки пользователей"
            onPress={() => go('users', () => api.adminCellUsers(0))}
            busy={busy === 'users'}
            disabled={!!busy}
          />
          <Btn
            testID="tool-mirror-all"
            kind="ghost"
            title="обновить копии ключей"
            onPress={() => go('mirror', () => api.adminCellMirror(0))}
            busy={busy === 'mirror'}
            disabled={!!busy}
          />
          <Btn
            testID="tool-deploy"
            kind="ghost"
            title="разослать скрипт на серверы"
            onPress={() =>
              confirm('Разослать скрипт на серверы?', 'Свежий скрипт vampn уйдёт на аварийный и активный VPN-серверы. Результат смотрите в журнале состояния.', 'Разослать', () => go('deploy', () => api.adminDeploy()))
            }
            busy={busy === 'deploy'}
            disabled={!!busy}
          />
        </View>
      ) : (
        <View style={{gap: 14}}>
          <Btn testID="tools-back" small kind="ghost" title="назад" onPress={() => open('menu')} />
          {tool === 'move' ? <MoveTool cells={cells} onChanged={onChanged} /> : null}
          {tool === 'rescue' ? <RescueTool cells={cells} onChanged={onChanged} /> : null}
          {tool === 'adopt' ? <AdoptTool onChanged={onChanged} /> : null}
          {tool === 'snapshot' ? <SnapshotTool /> : null}
          {tool === 'own' ? <OwnCellsTool cells={cells} /> : null}
        </View>
      )}
    </Sheet>
  );
}
