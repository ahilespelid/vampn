import {useCallback, useEffect, useState, type ReactNode} from 'react';
import {Alert, Animated, RefreshControl, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {qrTitle} from '../../specs/NativeVampnDesktop';
import {ApiError, type IncomingKey, type KeyStats, type MyKey, type MyKeys, type OwnCell} from '../api';
import {useAuth} from '../auth';
import {FangBtn} from '../FangBtn';
import {canPickFiles, pickKeyFile} from '../files';
import {describeError} from '../format';
import {DeviceList, type Place, TRUNK} from '../keys/DeviceList';
import {DeviceTile} from '../keys/DeviceTile';
import {Frame} from '../keys/Frame';
import {KeyHistory} from '../keys/KeyHistory';
import {ForeignKeyPanel, MyKeyPanel} from '../keys/KeyPanel';
import {deviceState, foreignState, inPlaces, kindOf} from '../keys/model';
import {NameSheet, type Naming} from '../keys/NameSheet';
import {keyTitle, legacyMine, pinnedFirst, powerKeys, shareCodeFrom} from '../keysModel';
import {QrScanner} from '../QrScanner';
import {ShareKeySheet} from '../ShareKeySheet';
import {SkyStage, useSky} from '../sky/Sky';
import {useTheme} from '../theme';
import {lastTunnelKey, pickTunnelKey} from '../tunnelSession';
import type {NotificationsState} from '../useNotifications';
import {useReconnect} from '../useReconnect';
import {Body, Btn, ErrorNote, Field, Heading, Label, Notice, Row, Sheet} from '../ui';

type Message = {kind: 'error' | 'info'; text: string} | null;

/** Как часто обновлять «на связи», пока экран открыт. */
const LIVE_MS = 30000;
const FRESH = 'new';
/** Столько устройств помещается рядом под шаром; больше - списком на одной нити. */
const TILES = 3;

/**
 * Ключи как устройства. До трёх мест - телефоны и ноутбуки висят на нитях от шара, под ними рамка с выбранным; больше -
 * список на одной нити, рамка открывается под строкой. Ключи своего сервера и полученные по коду - в том же ряду.
 * Свободное место - пунктир с плюсом: нажал, сказал для кого, и свет от шара приносит туда новый ключ.
 */
export function KeysScreen({notes}: {notes: NotificationsState}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const sky = useSky();
  const {api, user, refreshUser, applyUser, openPaywall} = useAuth();
  const [loaded, setMine] = useState<MyKeys | null>(null);
  const [legacy, setLegacy] = useState(false);
  const mine = loaded ?? (legacy ? legacyMine(user) : null);
  const [stats, setStats] = useState<Record<string, KeyStats>>({});
  const [hereName, setHereName] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [pulled, setPulled] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  /** Добавить готовый ключ: QR, файл .vampn, код или ссылка. */
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState('');
  const [naming, setNaming] = useState<Naming | null>(null);
  /** Ключ, который сейчас выпускается: уже виден на своём месте. */
  const [making, setMaking] = useState<Naming | null>(null);
  const [history, setHistory] = useState(false);
  /** Свои серверы человека: на них ключи сверх обычных. */
  const [cells, setCells] = useState<OwnCell[]>([]);

  const loadStats = useCallback(async () => {
    try {
      const {keys} = await api.keyStats();
      setStats(Object.fromEntries(keys.map(k => [k.name, k])));
    } catch {
      // без статистики экран работает: просто не видно, кто на связи
    }
  }, [api]);

  const powerNames = powerKeys(user).names.join(',');
  const load = useCallback(async () => {
    setError('');
    try {
      const [own] = await Promise.all([
        // старый сервер (до выкатки передачи ключей) такого адреса не знает: тогда ключи - из учёток, как раньше
        api.myKeys().catch((e: unknown) => (e instanceof ApiError && e.code === 'http_404' ? null : Promise.reject(e))),
        loadStats(),
        // ключ этого устройства - тот, который включает большая кнопка, даже если ещё ни разу не включали
        lastTunnelKey().then(last => setHereName(pickTunnelKey(powerNames.split(',').filter(Boolean), last))),
      ]);
      setMine(own);
      setLegacy(own === null);
    } catch (err) {
      setError(describeError(err));
    }
  }, [api, loadStats, powerNames]);

  useEffect(() => {
    load();
    const timer = setInterval(loadStats, LIVE_MS);
    return () => clearInterval(timer);
  }, [load, loadStats]);

  // ответа ждём отдельно: экран не должен стоять из-за него; старый сервер своих серверов не знает
  const loadCells = useCallback(async () => {
    try {
      setCells((await api.ownCells()).cells);
    } catch {
      setCells([]);
    }
  }, [api]);

  useEffect(() => {
    loadCells();
  }, [loadCells]);

  useReconnect(load);

  // шар едет вместе с прокруткой; ушли с экрана - стоит на месте
  useEffect(() => {
    sky.scroll.setValue(0);
    return () => sky.scroll.setValue(0);
  }, [history, sky]);

  const changed = useCallback(async () => {
    refreshUser().catch(() => undefined);
    await load();
  }, [load, refreshUser]);

  const run = async (id: string, job: () => Promise<void>) => {
    setBusy(id);
    setMessage(null);
    try {
      await job();
    } catch (e) {
      sky.act({fly: 'scare'});
      setMessage({kind: 'error', text: describeError(e)});
    } finally {
      setBusy('');
    }
  };

  const pool = inPlaces(mine?.keys ?? []);
  const limit = mine?.limit ?? null;
  /** Куда можно выпустить ключ: null - обычный сервер vampn, число - свой. */
  const targets: (number | null)[] = !mine || legacy ? [] : [...(limit === null || mine.count < limit ? [null] : []), ...cells.filter(c => c.keys < c.keys_max).map(c => c.cell)];
  const full = !!mine && !legacy && !targets.length;
  const v2 = !legacy && !!mine && (!mine.keys.length || mine.keys.some(k => k.pinned !== undefined));
  const incoming = pinnedFirst(mine?.incoming ?? []);
  const offers = incoming.filter(k => k.status === 'offered');
  const foreign = incoming.filter(k => k.status === 'accepted');
  const ids = [...pool.map(k => k.name), ...foreign.map(k => `in-${k.id}`)];
  const asList = ids.length + (targets.length ? 1 : 0) > TILES;
  // рядом всегда кто-то выбран; в списке всё свёрнуто, пока человек не нажал
  const chosen = picked && ids.includes(picked) ? picked : asList ? null : ids.find(id => id === hereName) ?? ids[0] ?? null;
  const own = pool.find(k => k.name === chosen);
  const other = foreign.find(k => `in-${k.id}` === chosen);

  const pick = (id: string) => {
    setPicked(asList && id === chosen ? null : id);
    setMessage(null);
    sky.act({ping: asList ? TRUNK : id});
  };
  /** Свет от шара к ключу. */
  const light = (id: string, ripple?: number) => sky.act({charge: -1, to: asList ? TRUNK : id, ...(ripple ? {ripple} : {})});

  // ---------- выпуск и имя ----------
  const issue = (name: Naming | null) =>
    run('new', async () => {
      setNaming(null);
      setMaking(name ?? {name: null, text: '', kind: 'phone'});
      light(FRESH);
      try {
        const cell = name?.cell ?? null;
        const out = cell === null ? await api.newKey() : {...(await api.ownCellKey(cell)), user: null};
        const label = name?.text.trim();
        // ключ уже есть; не записалось имя - его можно дать потом
        const named = name ? await api.keyPrefs(out.name, {...(label ? {label} : {}), kind: name.kind}).then(() => true, () => false) : true;
        if (out.user) {
          applyUser(out.user);
        } else {
          loadCells();
        }
        await changed();
        setPicked(out.name);
        setMessage({kind: 'info', text: named ? (label ? `Ключ «${label}» готов` : 'Ключ готов') : 'Ключ готов, но имя не сохранилось'});
        light(out.name, 0.8);
      } finally {
        setMaking(null);
      }
    });

  const saveName = () => {
    if (!naming) {
      return;
    }
    const {name, text, kind} = naming;
    if (name === null) {
      issue(naming);
      return;
    }
    run('name', async () => {
      setNaming(null);
      await api.keyPrefs(name, {label: text.trim(), kind});
      await changed();
    });
  };

  const rename = (key: {name: string | null; label?: string | null; kind?: string | null; device?: string | null}) =>
    key.name ? setNaming({name: key.name, text: key.label ?? '', kind: kindOf(key)}) : undefined;

  // ---------- мои ключи ----------
  const ask = (title: string, text: string, yes: string, go: () => void) =>
    Alert.alert(title, text, [
      {text: 'Отмена', style: 'cancel'},
      {text: yes, style: 'destructive', onPress: go},
    ]);

  const reissue = (key: MyKey) =>
    ask('Заменить ключ новым?', `«${keyTitle(key)}» перестанет работать. Новый ключ нужно будет установить на устройство заново.`, 'Заменить', () =>
      run(`replace-${key.name}`, async () => {
        const out = await api.newKey(key.name);
        applyUser(out.user);
        await changed();
        light(key.name);
        setMessage({kind: 'info', text: 'Ключ заменён. Установите новый на устройство.'});
      }),
    );

  const recall = (key: MyKey) => {
    const go = () =>
      run(`recall-${key.name}`, async () => {
        const out = await api.recallKey(key.name);
        await changed();
        setMessage({kind: 'info', text: out.reissued ? 'Ключ снова у вас' : 'Передача отменена'});
      });
    if (key.share?.status !== 'accepted') {
      go();
      return;
    }
    ask('Забрать ключ?', `«${keyTitle(key)}» вернётся к вам и перестанет работать на почте ${key.share?.to_email ?? 'получателя'}.`, 'Забрать', go);
  };

  const revoke = (key: MyKey) =>
    ask('Отключить ключ?', `«${keyTitle(key)}» перестанет работать. Включить его снова можно в любой момент.`, 'Отключить', () =>
      run(`revoke-${key.name}`, async () => {
        const out = await api.revokeKey(key.name);
        applyUser(out.user);
        await changed();
      }),
    );

  const restore = (key: MyKey) =>
    run(`restore-${key.name}`, async () => {
      const out = await api.restoreKey(key.name);
      applyUser(out.user);
      await changed();
      light(key.name);
      setMessage({kind: 'info', text: 'Ключ снова работает. Если он стоит в AmneziaVPN, установите его там заново.'});
    });

  const pin = (key: {name: string | null; pinned?: boolean}) =>
    key.name
      ? run(`pin-${key.name}`, async () => {
          await api.keyPrefs(key.name as string, {pinned: !key.pinned});
          await changed();
        })
      : undefined;

  const remove = (key: MyKey) =>
    ask(
      'Удалить ключ?',
      `«${keyTitle(key)}» перестанет работать${key.share?.status === 'accepted' ? ', в том числе у того, кому он передан' : ''}. Вернуть его будет нельзя.`,
      'Удалить',
      () =>
        run(`delete-${key.name}`, async () => {
          const out = await api.deleteKey(key.name);
          applyUser(out.user);
          await changed();
          setMessage({kind: 'info', text: `Ключ «${keyTitle(key)}» удалён`});
        }),
    );

  // ---------- ключи от других почт ----------
  const got = async (key: IncomingKey) => {
    await changed();
    setPicked(`in-${key.id}`);
    setMessage({kind: 'info', text: 'Ключ добавлен'});
  };

  // готовый ключ по коду, ссылке или файлу .vampn
  const redeem = (text: string) => {
    const found = shareCodeFrom(text);
    if (!found) {
      setMessage({kind: 'error', text: 'Это не ключ vampn'});
      return;
    }
    run('redeem', async () => {
      const key = await api.redeemShare(found);
      setAdding(false);
      setCode('');
      await got(key);
    });
  };

  const fromFile = async () => {
    try {
      const text = await pickKeyFile();
      if (text) {
        redeem(text);
      }
    } catch (e) {
      setMessage({kind: 'error', text: describeError(e)});
    }
  };

  const accept = (item: IncomingKey) =>
    run(`accept-${item.id}`, async () => {
      await api.acceptShare(item.id);
      await got(item);
    });

  const decline = (item: IncomingKey) =>
    run(`decline-${item.id}`, async () => {
      await api.declineShare(item.id);
      await changed();
    });

  const giveBack = (item: IncomingKey) =>
    ask('Вернуть ключ владельцу?', `«${keyTitle(item)}» перестанет работать у вас.`, 'Вернуть', () =>
      run(`return-${item.id}`, async () => {
        await api.returnShare(item.id);
        await changed();
      }),
    );

  if (history) {
    return <KeyHistory notes={notes} keys={mine?.keys ?? []} onBack={() => setHistory(false)} />;
  }

  const working = making !== null || busy.startsWith('restore-') || busy.startsWith('replace-');
  const wait = (name: string | null) => busy === `replace-${name}` || busy === `restore-${name}`;
  const mineAt: Place[] = pool.map(k => {
    const state = deviceState(k, stats[k.name]);
    return {id: k.name, kind: kindOf(k), look: wait(k.name) ? 'busy' : state.look, title: keyTitle(k), text: state.text, onPress: () => pick(k.name), onName: v2 ? () => rename(k) : undefined, testID: `mykey-${k.name}`};
  });
  const foreignAt: Place[] = foreign.map(k => {
    const state = foreignState(k, k.name ? stats[k.name] : undefined);
    return {id: `in-${k.id}`, kind: kindOf(k), look: state.look, title: keyTitle(k), text: state.text, onPress: () => pick(`in-${k.id}`), onName: k.pinned !== undefined && k.name ? () => rename(k) : undefined, testID: `incoming-${k.id}`};
  });
  const fresh: Place[] = making
    ? [{id: FRESH, kind: making.kind, look: 'busy', title: making.text.trim() || 'Новый ключ', text: 'Создаём', onPress: () => undefined, disabled: true}]
    : targets.length
    ? [{id: FRESH, kind: 'phone', look: 'free', title: 'Новый ключ', onPress: () => (v2 ? setNaming({name: null, text: '', kind: 'phone', cell: targets[0]}) : issue(null)), disabled: !!busy, testID: 'key-new'}]
    : [];
  // рядом новый ключ встаёт справа; в списке он сверху, у самой нити, и свежие ключи сразу под ним
  const places = asList ? [...fresh, ...foreignAt, ...byNewest(mineAt, pool)] : [...mineAt, ...foreignAt, ...fresh];
  const count = !mine || !ids.length ? '' : asList || limit === null ? keysWord(ids.length) : `${mine.count} из ${limit}`;

  const notice: ReactNode = message && !adding ? <Notice kind={message.kind} text={message.text} /> : null;
  const panel = making && !asList ? (
    <Frame>
      <Body muted style={{paddingVertical: 12}}>Создаём ключ. Это может занять до трёх минут.</Body>
    </Frame>
  ) : own ? (
    <MyKeyPanel
      key={own.name}
      bare={asList}
      item={own}
      stats={stats[own.name]}
      here={own.name === hereName}
      busy={busy}
      several={ids.length > 1}
      notice={notice}
      onName={v2 ? rename : undefined}
      onShare={legacy ? undefined : k => setSharing(k.name)}
      onRecall={recall}
      onPay={k => openPaywall(k.name)}
      onReissue={reissue}
      onPin={v2 ? pin : undefined}
      onDelete={v2 ? remove : undefined}
      onRevoke={v2 ? revoke : undefined}
      onRestore={v2 ? restore : undefined}
      onChanged={changed}
    />
  ) : other ? (
    <ForeignKeyPanel
      key={other.id}
      bare={asList}
      item={other}
      stats={other.name ? stats[other.name] : undefined}
      here={!!other.name && other.name === hereName}
      busy={busy}
      notice={notice}
      onName={other.pinned !== undefined && other.name ? rename : undefined}
      onPin={other.pinned !== undefined ? pin : undefined}
      onReturn={giveBack}
    />
  ) : null;

  return (
    <View style={{flex: 1}}>
      <Animated.ScrollView
        contentContainerStyle={{paddingHorizontal: 24, paddingBottom: 32}}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={Animated.event([{nativeEvent: {contentOffset: {y: sky.scroll}}}], {useNativeDriver: true})}
        refreshControl={
          <RefreshControl
            refreshing={pulled}
            onRefresh={() => {
              setPulled(true);
              load().finally(() => setPulled(false));
            }}
            tintColor={t.muted}
            progressViewOffset={insets.top}
          />
        }>
        <SkyStage goal={0.62} busy={working} flow={working ? -1 : 0} style={{marginHorizontal: -24, height: (asList ? 178 : 218) + insets.top, paddingTop: insets.top + 20, paddingHorizontal: 24}}>
          <Heading>Ключи</Heading>
          {count ? <Label>{count}</Label> : null}
        </SkyStage>

        {error ? <ErrorNote text={error} /> : null}
        {offers.map(k => (
          <View key={k.id} testID={`incoming-${k.id}`} style={{marginTop: 16}}>
            <Frame>
              <Body style={{textAlign: 'center', fontSize: 17, lineHeight: 24, paddingTop: 10}}>{`${k.owner_email} передаёт вам ключ`}</Body>
              <View style={{flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 14}}>
                <FangBtn loose half title="Принять" onPress={() => accept(k)} busy={busy === `accept-${k.id}`} disabled={!!busy} testID={`accept-${k.id}`} />
                <FangBtn loose half side title="Отказаться" onPress={() => decline(k)} disabled={!!busy} testID={`decline-${k.id}`} />
              </View>
            </Frame>
          </View>
        ))}
        {notice && !panel ? <View style={{marginTop: 14}}>{notice}</View> : null}

        {mine ? (
          <View style={{marginTop: 22, zIndex: 1}} onLayout={sky.measure}>
            {asList ? (
              <DeviceList places={places} open={chosen}>
                {panel}
              </DeviceList>
            ) : (
              <View style={{flexDirection: 'row', justifyContent: 'center', marginHorizontal: -8}}>
                {places.map(({id, onName: _, ...p}) => (
                  <DeviceTile key={id} {...p} tag={id} chosen={making ? id === FRESH : id === chosen} />
                ))}
              </View>
            )}
          </View>
        ) : null}
        {asList ? null : panel}

        <View style={{marginTop: 24}}>
          {full ? <Row title="Новый ключ" value={`${mine?.count} из ${limit}`} onPress={() => Alert.alert('Все ключи заняты', 'Удалите ненужный ключ или замените его новым.')} testID="key-full" /> : null}
          {legacy ? null : <Row title="Добавить по коду" onPress={() => setAdding(true)} disabled={!!busy} testID="key-scan" />}
          <Row title="История" onPress={() => setHistory(true)} testID="key-history" />
        </View>
      </Animated.ScrollView>

      <NameSheet value={naming} onChange={setNaming} onClose={() => setNaming(null)} onSave={saveName} busy={!!busy} targets={targets} />

      <ShareKeySheet
        name={sharing ?? ''}
        title={keyTitle(pool.find(k => k.name === sharing) ?? {name: sharing})}
        visible={!!sharing}
        onClose={() => setSharing(null)}
        onChanged={changed}
      />

      <Sheet visible={adding} onClose={() => setAdding(false)} title="Добавить ключ">
        <Btn
          title={qrTitle()}
          icon="qr"
          onPress={() => {
            setAdding(false);
            setScanning(true);
          }}
          testID="add-scan"
        />
        {canPickFiles() ? <Btn kind="ghost" title="Выбрать файл" icon="upload" onPress={fromFile} disabled={busy === 'redeem'} testID="add-file" /> : null}
        <Field testID="add-code" label="Или вставьте код или ссылку" value={code} onChangeText={setCode} />
        <Btn title="Добавить" onPress={() => redeem(code)} busy={busy === 'redeem'} disabled={!code.trim() || !!busy} testID="add-code-send" />
        {message ? <Notice kind={message.kind} text={message.text} /> : null}
      </Sheet>

      <QrScanner visible={scanning} onClose={() => setScanning(false)} onAccepted={key => got(key)} />
    </View>
  );
}

function keysWord(n: number): string {
  const ten = n % 10;
  const teen = n % 100 > 10 && n % 100 < 15;
  return `${n} ${!teen && ten === 1 ? 'ключ' : !teen && ten > 1 && ten < 5 ? 'ключа' : 'ключей'}`;
}

/** Свежие ключи первыми; закреплённый остаётся наверху. */
function byNewest(places: Place[], keys: MyKey[]): Place[] {
  const pinned = keys.filter(k => k.pinned).length;
  return [...places.slice(0, pinned), ...places.slice(pinned).reverse()];
}
