import {useCallback, useEffect, useState} from 'react';
import {Alert, View} from 'react-native';

import {adminError} from './adminError';
import {ApiError, type Cell, type KeyPin, type OwnCell} from './api';
import {useAuth} from './auth';
import {CellList} from './CellList';
import {ownCellState} from './ownCells';
import {useTheme} from './theme';
import {Body, Btn, Card, Empty, Field, Label, Notice} from './ui';

const NAME_RE = /^[A-Za-z0-9._-]{1,32}$/;

/** Суперадмин: ячейки людей (ключ владельцу, убрать) и закрепление любого ключа за любой ячейкой. */
export function OwnCellsTool({cells}: {cells: Cell[]}) {
  const t = useTheme();
  const {api} = useAuth();
  const [own, setOwn] = useState<OwnCell[] | null>(null);
  const [pins, setPins] = useState<KeyPin[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [cell, setCell] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await api.adminOwnCells();
      setOwn(r.cells);
      setPins(r.pins ?? []);
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'http_404' ? 'Сервер vampn ещё без своих ячеек.' : adminError(e));
    }
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (id: string, job: () => Promise<string>) => {
    setBusy(id);
    setError('');
    setNote('');
    try {
      setNote(await job());
      await load();
    } catch (e) {
      setError(adminError(e));
    } finally {
      setBusy('');
    }
  };

  const pin = () => {
    const n = name.trim();
    if (!NAME_RE.test(n) || !cell) {
      setError('Нужны имя ключа и ячейка.');
      return;
    }
    run('pin', async () => (await api.adminPinKey(n, Number(cell))).text || `Ключ ${n} ходит через ячейку ${cell}.`);
  };

  const remove = (c: OwnCell) =>
    Alert.alert(`Убрать ячейку ${c.cell}?`, `${c.ip} (${c.owner}) уйдёт из системы, её свои ключи перестанут работать. Сервер человека не трогается.`, [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Убрать', style: 'destructive', onPress: () => run(`del-${c.cell}`, async () => (await api.ownCellDelete(c.cell)).text)},
    ]);

  return (
    <View style={{gap: 14}}>
      {error ? <Notice kind="error" text={error} /> : null}
      {note ? <Notice kind="info" text={note} /> : null}
      <Label>ячейки людей{own ? ` · ${own.length}` : ''}</Label>
      {own && own.length === 0 ? (
        <Card>
          <Empty text="Своих ячеек пока ни у кого нет" />
        </Card>
      ) : null}
      {(own ?? []).map(c => {
        const st = ownCellState(c);
        return (
          <Card key={c.cell} style={{gap: 8, borderColor: st.warning ? t.signal : t.border}}>
            <Body weight="700" selectable>
              Ячейка {c.cell} · {c.ip} · {c.owner}
            </Body>
            <Body muted style={st.warning ? {color: t.signal} : undefined}>
              {c.state} · своих ключей {c.keys} из {c.keys_max} · {st.text}
              {c.hoster ? ` · ${c.hoster}` : ''}
            </Body>
            <View style={{flexDirection: 'row', gap: 8}}>
              <View style={{flex: 1}}>
                <Btn
                  small
                  kind="ghost"
                  title="ключ владельцу"
                  onPress={() => run(`key-${c.cell}`, async () => {
                    const r = await api.ownCellKey(c.cell);
                    return `Ключ «${r.name}» владельца в ячейке ${c.cell}: ${r.note}`;
                  })}
                  busy={busy === `key-${c.cell}`}
                  disabled={!!busy}
                  testID={`adm-own-key-${c.cell}`}
                />
              </View>
              <View style={{flex: 1}}>
                <Btn small kind="ghost" title="убрать" onPress={() => remove(c)} busy={busy === `del-${c.cell}`} disabled={!!busy} testID={`adm-own-del-${c.cell}`} />
              </View>
            </View>
          </Card>
        );
      })}

      <Label>через какую ячейку идёт ключ</Label>
      <Body muted>
        Любой ключ (свой или любого человека) ходит только через выбранную ячейку, в том числе ячейку человека или ячейку вне пула. Лежит - временно через живую ячейку пула, ожила - обратно. Свой ключ в любую ячейку - «Пользователи» → новый ключ с выбором ячейки.
      </Body>
      <Field testID="pin-name" label="имя ключа" value={name} onChangeText={setName} placeholder="например anna2" />
      <CellList cells={cells} value={cell} onChange={setCell} testIDPrefix="pin-cell" />
      <Btn title="закрепить" onPress={pin} busy={busy === 'pin'} disabled={!!busy} testID="pin-send" />
      {pins.map(p => (
        <View key={p.name} style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
          <Body mono style={{flex: 1}}>
            {p.name} → {p.pinned}
            {p.current !== null && p.current !== p.pinned ? ` (сейчас в ${p.current})` : ''}
          </Body>
          <Btn small kind="ghost" title="снять" onPress={() => run(`unpin-${p.name}`, async () => (await api.adminPinKey(p.name, null)).text)} busy={busy === `unpin-${p.name}`} disabled={!!busy} testID={`unpin-${p.name}`} />
        </View>
      ))}
    </View>
  );
}
