import {useCallback, useEffect, useState} from 'react';
import {Alert, Pressable, View} from 'react-native';

import type {Cell, ManagedUser, Role, UserEvent, UserPatch} from '../api';
import {useAuth} from '../auth';
import {CELL_AUTO, CellList} from '../CellList';
import {MoveUser} from '../CellTools';
import {describeError, eventLabel, formatDate, parseDay, roleLabel, sourceLabel, validEmail, validName} from '../format';
import {KeyActions} from '../KeyActions';
import {cellChoice} from '../servers';
import {useTheme} from '../theme';
import {useReconnect} from '../useReconnect';
import {subscriptionLabel} from '../purchase';
import {Body, Btn, Card, Empty, ErrorNote, Field, Label, Notice, Page, Pill, Segmented, Sheet, Toggle} from '../ui';
import {PaymentsAdmin} from './PaymentsAdmin';

/** Ключ удалён или заменён новым: остался только в истории (сервер его не вернёт). */
function isGone(u: ManagedUser): boolean {
  return !u.active && (u.revoked_reason === 'deleted' || u.revoked_reason === 'replaced');
}

function goneLabel(u: ManagedUser): string | null {
  return u.active ? null : u.revoked_reason === 'deleted' ? 'удалён' : u.revoked_reason === 'replaced' ? 'заменён новым' : null;
}

function AddUser({onDone}: {onDone: () => void}) {
  const {api} = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  // null - список ячеек ещё грузится; [] с ошибкой - не загрузился (тогда пользователь, как раньше, попадёт в ячейку по умолчанию)
  const [cells, setCells] = useState<Cell[] | null>(null);
  const [cellsFailed, setCellsFailed] = useState(false);
  const [cell, setCell] = useState(CELL_AUTO);

  useEffect(() => {
    let alive = true;
    api
      .adminCells()
      .then(out => alive && setCells(out.cells))
      .catch(() => alive && setCellsFailed(true));
    return () => {
      alive = false;
    };
  }, [api]);

  const noRoom = cells !== null && !cells.some(c => cellChoice(c).ok);

  const save = async () => {
    if (!validName(name)) {
      setError('Имя: латиница, цифры, точка, дефис, подчёркивание, до 32 знаков');
      return;
    }
    if (!validEmail(email)) {
      setError('Введите почту целиком');
      return;
    }
    if (noRoom) {
      setError('Нет готовой ячейки со свободным местом. Подготовьте сервер на экране «Серверы».');
      return;
    }
    setBusy(true);
    setError('');
    setNote('');
    try {
      const body: {name: string; email: string; role: Role; cell?: number} = {name, email: email.trim().toLowerCase(), role};
      if (cells !== null) {
        body.cell = cell === CELL_AUTO ? 0 : Number(cell);
      }
      const out = await api.createUser(body);
      setNote(out.note);
      setName('');
      setEmail('');
      onDone();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{gap: 12}}>
      <Field testID="new-name" label="Имя ключа" value={name} onChangeText={setName} />
      <Field testID="new-email" label="Почта" value={email} onChangeText={setEmail} keyboardType="email-address" />
      <Segmented
        value={role}
        onChange={setRole}
        options={[
          {value: 'user', label: 'пользователь'},
          {value: 'admin', label: 'суперадмин'},
        ]}
      />
      <Label>в какой сервер положить</Label>
      {cells === null && !cellsFailed ? <Body muted>Загружаю ячейки…</Body> : null}
      {cellsFailed ? <Notice kind="info" text="Список ячеек не загрузился: пользователь попадёт в ячейку по умолчанию." /> : null}
      {cells !== null ? <CellList cells={cells} value={cell} onChange={setCell} auto testIDPrefix="new-cell" /> : null}
      {error ? <Notice kind="error" text={error} /> : null}
      {note ? <Notice kind="info" text={note} /> : null}
      <Btn testID="new-save" title="добавить" onPress={save} busy={busy} disabled={noRoom || (cells === null && !cellsFailed)} />
    </View>
  );
}

/**
 * Срок подписки человека (на все его ключи): продлить на 1, 3 или 12 месяцев, оплачено до даты, снять срок
 * (ключи работают, как у старых пользователей) или снять подписку (ключи отключатся, человеку уйдёт письмо).
 */
function SubscriptionPeriod({user, busy, onPatch}: {user: ManagedUser; busy: boolean; onPatch: (body: UserPatch, done: string) => void}) {
  const [until, setUntil] = useState('');
  const [bad, setBad] = useState('');

  const setDate = () => {
    const day = parseDay(until);
    if (!day) {
      setBad('Дата в будущем, как 31.01.2027');
      return;
    }
    setBad('');
    setUntil('');
    onPatch({paid_until: day}, `Оплачено до ${until.trim()}`);
  };

  const cancel = () =>
    Alert.alert(`Снять подписку ${user.email}?`, 'Срок и «без подписки» снимутся, ключи человека отключатся, ему уйдёт письмо. Оплатить снова он сможет в приложении.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Снять', style: 'destructive', onPress: () => onPatch({cancel_subscription: true}, 'Подписка снята')},
    ]);

  return (
    <View style={{gap: 8, marginTop: 6}}>
      <Label>срок подписки</Label>
      <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
        {[1, 3, 12].map(m => (
          <Btn
            key={m}
            small
            kind="ghost"
            title={`+${m} мес`}
            onPress={() => onPatch({extend_months: m}, `Подписка продлена на ${m} мес`)}
            disabled={busy}
            testID={`user-extend-${m}`}
          />
        ))}
      </View>
      <View style={{flexDirection: 'row', gap: 8, alignItems: 'flex-end'}}>
        <View style={{flex: 1}}>
          <Field testID="user-until" label="Оплачено до" value={until} onChangeText={setUntil} placeholder="31.01.2027" keyboardType="numbers-and-punctuation" />
        </View>
        <Btn small title="сохранить" onPress={setDate} disabled={busy || !until.trim()} testID="user-until-save" />
      </View>
      {bad ? <Notice kind="error" text={bad} /> : null}
      <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
        <Btn
          small
          kind="ghost"
          title="снять срок"
          onPress={() => onPatch({paid_until: null}, 'Срок снят: ключи работают, продлевать пока не нужно')}
          disabled={busy || !user.paid_until}
          testID="user-clear-until"
        />
        <Btn small kind="signal" title="снять подписку" onPress={cancel} disabled={busy} testID="user-cancel-sub" />
      </View>
    </View>
  );
}

function UserDetail({user, onChanged}: {user: ManagedUser; onChanged: () => void}) {
  const {api} = useAuth();
  const [email, setEmail] = useState(user.email);
  const [events, setEvents] = useState<UserEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    api
      .adminEvents(user.name)
      .then(out => setEvents(out.events))
      .catch(() => undefined);
  }, [api, user.name]);

  const patch = async (body: UserPatch, done: string) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const res = await api.patchUser(user.name, body);
      setNote(res.notes && res.notes.length ? `${done}: ${res.notes.join('; ')}` : done);
      onChanged();
      const out = await api.adminEvents(user.name);
      setEvents(out.events);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const gone = isGone(user);

  const toggleActive = () => {
    if (user.active) {
      Alert.alert(
        `Отозвать ключ «${user.name}»?`,
        'Ключ сразу перестанет работать (и у друга, если отдан ему), входы с ним закроются. Запись и история останутся, вернуть можно.',
        [
          {text: 'Отмена', style: 'cancel'},
          {text: 'Отозвать', style: 'destructive', onPress: () => patch({active: false}, 'Ключ отозван')},
        ],
      );
    } else {
      patch({active: true}, 'Ключ возвращён');
    }
  };

  // удалить насовсем: ключ уходит из ключей человека, запись и история остаются
  const drop = async () => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const res = await api.adminDeleteUser(user.name);
      setNote(res.notes && res.notes.length ? res.notes.join('; ') : 'Ключ удалён');
      onChanged();
      setEvents((await api.adminEvents(user.name)).events);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = () =>
    Alert.alert(
      `Удалить ключ «${user.name}» насовсем?`,
      'Ключ перестанет работать везде, в том числе у друга, и уйдёт из ключей человека: место освободится. Запись и история останутся, но вернуть ключ нельзя.',
      [
        {text: 'Отмена', style: 'cancel'},
        {text: 'Удалить', style: 'destructive', onPress: drop},
      ],
    );

  return (
    <View style={{gap: 14}}>
      <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
        <Pill text={roleLabel(user.role)} tone={user.role === 'admin' ? 'signal' : 'muted'} />
        <Pill text={user.active ? 'активен' : (goneLabel(user) ?? 'отозван')} tone={user.active ? 'ok' : 'muted'} />
      </View>
      {error ? <Notice kind="error" text={error} /> : null}
      {note ? <Notice kind="info" text={note} /> : null}
      {gone ? <Body muted>{`Ключ ${goneLabel(user)}: он остался только в истории, вернуть его нельзя - выдайте человеку новый.`}</Body> : null}
      {gone ? null : (
        <>
          <Field label="Почта" value={email} onChangeText={setEmail} keyboardType="email-address" />
          <Btn
            small
            kind="ghost"
            title="сохранить почту"
            onPress={() => (validEmail(email) ? patch({email: email.trim().toLowerCase()}, 'Почта изменена, ключ уйдёт на новый адрес') : setError('Введите почту целиком'))}
            disabled={busy || email.trim().toLowerCase() === user.email}
          />
          <Segmented
            value={user.role}
            onChange={role => (role !== user.role ? patch({role}, 'Роль изменена') : undefined)}
            options={[
              {value: 'user', label: 'пользователь'},
              {value: 'admin', label: 'суперадмин'},
            ]}
          />
          {user.role !== 'admin' ? (
            <View style={{gap: 6}}>
              <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12}}>
                <View style={{flex: 1}}>
                  <Body weight="600">без подписки</Body>
                  <Body muted style={{fontSize: 12, lineHeight: 18}}>
                    окно оплаты этому человеку не показывается никогда
                  </Body>
                </View>
                <Toggle
                  value={!!user.subscription_exempt}
                  onValueChange={next => patch({subscription_exempt: next}, next ? 'Отмечен «без подписки»' : 'Отметка «без подписки» снята')}
                  label="без подписки"
                  disabled={busy}
                  testID="user-exempt"
                />
              </View>
              {user.subscription ? <Body muted>{subscriptionLabel(user.subscription)}</Body> : null}
              <SubscriptionPeriod user={user} busy={busy} onPatch={patch} />
            </View>
          ) : null}
          {user.active ? <KeyActions name={user.name} /> : null}
          {user.active ? (
            moving ? (
              <MoveUser name={user.name} />
            ) : (
              <Btn small kind="ghost" title="сервер пользователя" onPress={() => setMoving(true)} testID="user-move-open" />
            )
          ) : null}
          <Btn
            kind={user.active ? 'signal' : 'primary'}
            title={user.active ? 'отозвать ключ' : 'вернуть ключ'}
            onPress={toggleActive}
            disabled={busy}
            testID={user.active ? 'user-revoke' : 'user-restore'}
          />
          <Btn kind="ghost" title="удалить ключ" onPress={remove} disabled={busy} testID="user-delete" />
        </>
      )}
      <Label style={{marginTop: 6}}>история</Label>
      {events.length === 0 ? <Body muted>Записей нет</Body> : null}
      {events.map(e => (
        <View key={e.id} style={{paddingVertical: 4}}>
          <Body mono>
            {eventLabel(e.event)} · {sourceLabel(e.source)}
          </Body>
          <Body muted mono>
            {formatDate(e.created_at)}
            {e.old_value || e.new_value ? ` · ${e.old_value ?? '—'} → ${e.new_value ?? '—'}` : ''}
          </Body>
        </View>
      ))}
    </View>
  );
}

/** Суперадмин: разослать ключ всем заново и посмотреть, кому и когда он ушёл. */
function MailAll({count}: {count: number}) {
  const {api} = useAuth();
  const [busy, setBusy] = useState<'' | 'send' | 'status' | 'test' | 'alert'>('');
  const [result, setResult] = useState<{kind: 'error' | 'info'; text: string} | null>(null);
  const [report, setReport] = useState('');

  const send = () =>
    Alert.alert('Отправить ключ всем?', `Ключ получат все активные пользователи (${count}) на почту. Старые ключи продолжат работать. Это займёт до пары минут.`, [
      {text: 'Отмена', style: 'cancel'},
      {
        text: 'Отправить',
        onPress: async () => {
          setBusy('send');
          setResult(null);
          try {
            const out = await api.adminResendAll();
            setResult({kind: out.ok ? 'info' : 'error', text: out.summary || (out.ok ? 'Готово.' : 'Не всем ключ ушёл.')});
          } catch (err) {
            setResult({kind: 'error', text: describeError(err)});
          } finally {
            setBusy('');
          }
        },
      },
    ]);

  const status = async () => {
    setBusy('status');
    setResult(null);
    try {
      setReport((await api.adminMailStatus()).text);
    } catch (err) {
      setResult({kind: 'error', text: describeError(err)});
    } finally {
      setBusy('');
    }
  };

  const test = async () => {
    setBusy('test');
    setResult(null);
    try {
      const out = await api.adminMailTest();
      setResult({kind: 'info', text: `Тестовое письмо отправлено на ${out.to}. Проверьте почту: если оно не пришло, ключи тоже не дойдут.`});
    } catch (err) {
      setResult({kind: 'error', text: describeError(err)});
    } finally {
      setBusy('');
    }
  };

  const alertTest = async () => {
    setBusy('alert');
    setResult(null);
    try {
      const out = await api.adminMailAlert();
      setResult({kind: 'info', text: out.text || 'Письмо-тревога отправлено. Проверьте почту, куда vampn шлёт тревоги.'});
    } catch (err) {
      setResult({kind: 'error', text: describeError(err)});
    } finally {
      setBusy('');
    }
  };

  return (
    <Card style={{gap: 10}}>
      <Label>рассылка ключей</Label>
      <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
        <Btn small title="ключ всем заново" onPress={send} busy={busy === 'send'} disabled={!!busy} testID="resendall" />
        <Btn small kind="ghost" title="кому ушло" onPress={status} busy={busy === 'status'} disabled={!!busy} testID="mail-status" />
      </View>
      <Label>проверка почты</Label>
      <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
        <Btn small kind="ghost" title="проверить почту" onPress={test} busy={busy === 'test'} disabled={!!busy} testID="mail-test" />
        <Btn small kind="ghost" title="проверить тревогу" onPress={alertTest} busy={busy === 'alert'} disabled={!!busy} testID="mail-alert" />
      </View>
      <Body muted style={{fontSize: 12, lineHeight: 18}}>
        Тестовое письмо придёт только на вашу почту. Письмо-тревога уйдёт на адрес тревог vampn с фиксированным текстом. Не чаще раза в минуту.
      </Body>
      {result ? <Notice kind={result.kind} text={result.text} /> : null}
      <Sheet visible={!!report} onClose={() => setReport('')} title="Кому ушёл ключ">
        <Card>
          <Body mono>{report}</Body>
        </Card>
      </Sheet>
    </Card>
  );
}

export function UsersScreen() {
  const t = useTheme();
  const {api} = useAuth();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<'people' | 'payments'>('people');
  const [showHistory, setShowHistory] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setUsers((await api.adminUsers()).users);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  useReconnect(load);

  const activeTotal = users.filter(u => u.active).length;
  const needle = query.trim().toLowerCase();
  const shown = needle ? users.filter(u => u.name.toLowerCase().includes(needle) || u.email.toLowerCase().includes(needle)) : users;
  const active = shown.filter(u => u.active);
  const revoked = shown.filter(u => !u.active && !isGone(u));
  // удалённые и заменённые - история: по умолчанию свёрнуты
  const history = shown.filter(u => isGone(u));
  const current = users.find(u => u.name === selected) ?? null;

  const renderUser = (u: ManagedUser) => (
    <Pressable key={u.id} onPress={() => setSelected(u.name)} accessibilityRole="button" testID={`user-${u.name}`}>
      <Card style={{flexDirection: 'row', alignItems: 'center', gap: 14, opacity: u.active ? 1 : 0.6}}>
        <View style={{width: 40, height: 40, borderRadius: 20, backgroundColor: t.surfaceAlt, alignItems: 'center', justifyContent: 'center'}}>
          <Body mono weight="700">
            {u.name.slice(0, 1).toUpperCase()}
          </Body>
        </View>
        <View style={{flex: 1, gap: 2}}>
          <Body mono weight="700">
            {u.name}
          </Body>
          <Body muted style={{fontSize: 12, lineHeight: 18}}>
            {roleLabel(u.role)} · {u.email}
          </Body>
          {u.role !== 'admin' && u.subscription ? (
            <Body muted mono style={{fontSize: 12}}>
              {subscriptionLabel(u.subscription)}
            </Body>
          ) : null}
          {!u.active ? (
            <Body muted mono style={{fontSize: 12}}>
              {goneLabel(u) ?? 'отозван'} {formatDate(u.revoked_at)}
            </Body>
          ) : null}
        </View>
        <View accessibilityLabel={u.active ? 'активен' : 'отозван'} style={{width: 8, height: 8, borderRadius: 4, backgroundColor: u.active ? t.ok : t.muted}} />
      </Card>
    </Pressable>
  );

  return (
    <Page
      title="Ваши люди."
      subtitle="Все, с кем вы делитесь доступом."
      refreshing={loading}
      onRefresh={load}
      right={<Btn small title="добавить" onPress={() => setAdding(true)} testID="add-user" />}>
      <Segmented
        value={section}
        onChange={setSection}
        options={[
          {value: 'people', label: 'люди'},
          {value: 'payments', label: 'оплаты'},
        ]}
      />
      {section === 'payments' ? (
        <PaymentsAdmin />
      ) : (
        <>
        {error ? <ErrorNote text={error} /> : null}
        <Field testID="users-search" label="Найти пользователя" value={query} onChangeText={setQuery} placeholder="имя или почта" />
        <Label>
          активных · {activeTotal}
          {needle ? ` · найдено ${shown.length}` : ''}
        </Label>
        <MailAll count={activeTotal} />
        {active.map(renderUser)}
        {users.length === 0 && !loading && !error ? <Empty text="Список пуст" /> : null}
        {users.length > 0 && shown.length === 0 ? <Empty text="Никого не нашлось" /> : null}
        {revoked.length > 0 ? <Label>отозванные · {revoked.length}</Label> : null}
        {revoked.map(renderUser)}
        {history.length > 0 ? (
          <Btn
            small
            kind="ghost"
            title={showHistory ? 'скрыть удалённые и заменённые' : `удалённые и заменённые · ${history.length}`}
            onPress={() => setShowHistory(v => !v)}
            testID="users-history"
          />
        ) : null}
        {showHistory ? history.map(renderUser) : null}
        </>
      )}

      <Sheet visible={adding} onClose={() => setAdding(false)} title="Новый пользователь">
        <AddUser onDone={load} />
      </Sheet>
      <Sheet visible={!!current} onClose={() => setSelected(null)} title={current?.name ?? ''}>
        {current ? <UserDetail key={current.name + current.active} user={current} onChanged={load} /> : null}
      </Sheet>
    </Page>
  );
}
