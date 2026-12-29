import {useCallback, useEffect, useState} from 'react';
import {Alert, Pressable, Text, View} from 'react-native';

import {ApiError, type OwnCells} from './api';
import {useAuth} from './auth';
import {canPickFiles, pickKeyFile} from './files';
import {describeError} from './format';
import {type OwnCellForm, ownCellProblem, ownCellState, ownRequestText} from './ownCells';
import {useTheme} from './theme';
import {Body, Btn, Card, Field, Label, Notice, Segmented, Sheet} from './ui';

const EMPTY: OwnCellForm = {ip: '', port: '22', login: 'root', auth: 'password', password: '', key: '', accept: false};

/** Свои ячейки на экране ключей: свой сервер в системе vampn, до 30 своих ключей, ход заявки. Старый сервер - карточки нет. */
export function OwnCellsCard({onChanged}: {onChanged: () => void}) {
  const t = useTheme();
  const {api} = useAuth();
  const [own, setOwn] = useState<OwnCells | null>(null);
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<{kind: 'error' | 'info'; text: string} | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<OwnCellForm>(EMPTY);
  const [problem, setProblem] = useState('');

  const load = useCallback(async () => {
    try {
      setOwn(await api.ownCells());
      setSupported(true);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'http_404') {
        setSupported(false);   // сервер vampn ещё без своих ячеек
      }
    }
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (id: string, job: () => Promise<string>) => {
    setBusy(id);
    setMessage(null);
    try {
      setMessage({kind: 'info', text: await job()});
      await load();
      onChanged();
    } catch (e) {
      setMessage({kind: 'error', text: describeError(e)});
    } finally {
      setBusy('');
    }
  };

  const set = (patch: Partial<OwnCellForm>) => setForm(f => ({...f, ...patch}));

  const send = () => {
    const bad = ownCellProblem(form);
    setProblem(bad ?? '');
    if (bad || !own) {
      return;
    }
    const server = {
      ip: form.ip.trim(),
      port: Number(form.port.trim() || '22'),
      login: form.login.trim() || 'root',
      ...(form.auth === 'key' ? {key: form.key} : {password: form.password}),
    };
    setAdding(false);
    setForm(EMPTY);   // пароль и ключ не остаются в памяти экрана
    run('add', async () => (await api.ownCellRequest(server, own.terms.version)).text);
  };

  const fromFile = async () => {
    const text = await pickKeyFile().catch(() => null);
    if (text) {
      set({key: text});
    }
  };

  const remove = (n: number, ip: string | null) =>
    Alert.alert('Убрать свою ячейку?', `Ячейка ${n} (${ip ?? ''}) уйдёт из системы vampn, её ключи перестанут работать. Сам сервер останется как есть.`, [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Убрать', style: 'destructive', onPress: () => run(`del-${n}`, async () => (await api.ownCellDelete(n)).text || `Ячейка ${n} убрана.`)},
    ]);

  if (!supported || !own) {
    return null;
  }
  return (
    <View style={{gap: 12}}>
      {message ? <Notice kind={message.kind} text={message.text} /> : null}
      <Body muted>
        Арендовали свой сервер? Подключите его к vampn и выпускайте на нём до {own.keys_max} своих ключей прямо здесь, сверх трёх обычных. Если сервер сутки работает без перебоев, vampn может пускать через него и других людей.
      </Body>
      {own.cells.length ? <Label>ваши серверы · {own.cells.length}</Label> : null}
      {own.cells.map(c => {
        const st = ownCellState(c);
        return (
          <Card key={c.cell} style={{gap: 10, borderColor: st.warning ? t.signal : t.border}}>
            <Body weight="700">
              Ячейка {c.cell} · {c.ip}
            </Body>
            {c.hoster ? <Body muted>{c.hoster}</Body> : null}
            <Body muted style={st.warning ? {color: t.signal} : undefined}>
              {st.text}
            </Body>
            <Body muted>
              своих ключей {c.keys} из {c.keys_max}
            </Body>
            <View style={{flexDirection: 'row', gap: 8}}>
              {c.keys < c.keys_max ? (
                <View style={{flex: 1}}>
                  <Btn
                    small
                    title="свой ключ"
                    onPress={() => run(`key-${c.cell}`, async () => {
                      const r = await api.ownCellKey(c.cell);
                      return `Готов ключ «${r.name}» в ячейке ${c.cell}: он придёт и на почту.`;
                    })}
                    busy={busy === `key-${c.cell}`}
                    disabled={!!busy}
                    testID={`own-key-${c.cell}`}
                  />
                </View>
              ) : null}
              <View style={{flex: 1}}>
                <Btn small kind="ghost" title="убрать" onPress={() => remove(c.cell, c.ip)} busy={busy === `del-${c.cell}`} disabled={!!busy} testID={`own-del-${c.cell}`} />
              </View>
            </View>
          </Card>
        );
      })}
      {own.requests.map(r => {
        const s = ownRequestText(r);
        return (
          <Card key={r.ip} style={{gap: 6}}>
            <Body weight="700">Сервер {r.ip}</Body>
            <Body muted style={s.failed ? {color: t.signal} : undefined}>
              {s.text}
            </Body>
          </Card>
        );
      })}
      <View style={{flexDirection: 'row', gap: 8}}>
        <View style={{flex: 1}}>
          <Btn small title="подключить сервер" onPress={() => setAdding(true)} busy={busy === 'add'} disabled={!!busy} testID="own-add" />
        </View>
        <View style={{flex: 1}}>
          <Btn small kind="ghost" title="обновить" onPress={load} disabled={!!busy} testID="own-refresh" />
        </View>
      </View>

      <Sheet visible={adding} onClose={() => setAdding(false)} title="Подключить сервер">
        <View style={{gap: 14}}>
          <Body muted selectable>
            {own.terms.text}
          </Body>
          {problem ? <Notice kind="error" text={problem} /> : null}
          <Field testID="own-ip" label="адрес сервера (IPv4)" value={form.ip} onChangeText={ip => set({ip})} placeholder="например 203.0.113.9" keyboardType="numbers-and-punctuation" />
          <Field testID="own-port" label="порт ssh" value={form.port} onChangeText={port => set({port})} keyboardType="number-pad" />
          <Field testID="own-login" label="логин ssh" value={form.login} onChangeText={login => set({login})} placeholder="root или пользователь с sudo" />
          <Segmented
            value={form.auth}
            onChange={auth => set({auth})}
            options={[
              {value: 'password', label: 'пароль'},
              {value: 'key', label: 'ключ ssh'},
            ]}
          />
          {form.auth === 'password' ? (
            <Field testID="own-password" label="пароль" value={form.password} onChangeText={password => set({password})} secureTextEntry />
          ) : (
            <View style={{gap: 8}}>
              <Field
                testID="own-keytext"
                label="приватный ключ ssh"
                value={form.key}
                onChangeText={key => set({key})}
                multiline
                placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                style={{minHeight: 110, fontSize: 12}}
              />
              {canPickFiles() ? <Btn small kind="ghost" title="выбрать файл ключа" onPress={fromFile} testID="own-keyfile" /> : null}
            </View>
          )}
          <Body muted>Пароль или ключ нужен один раз: им vampn кладёт на сервер свой ключ входа и больше их нигде не хранит.</Body>
          <Pressable testID="own-accept" onPress={() => set({accept: !form.accept})} style={{flexDirection: 'row', gap: 10, alignItems: 'center'}}>
            <View style={{width: 22, height: 22, borderRadius: 6, borderWidth: 1, borderColor: form.accept ? t.ok : t.border, backgroundColor: form.accept ? t.ok : 'transparent'}} />
            <Text style={{color: t.text, fontFamily: t.font.sans, fontSize: 14, flex: 1}}>Принимаю условие: сервер работает на vampn и может быть взят в общий пул</Text>
          </Pressable>
          <Btn title="отдать сервер" onPress={send} disabled={!!busy} testID="own-send" />
        </View>
      </Sheet>
    </View>
  );
}
