import Clipboard from '@react-native-clipboard/clipboard';
import {useCallback, useEffect, useState, type ReactNode} from 'react';
import {Alert, Animated, Pressable, RefreshControl, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {ApiError, type IncomingKey, type KeyStats, type MyKey, type MyKeys, type OwnCell} from '../api';
import {useAuth} from '../auth';
import {Chip} from '../Chip';
import {PhaseBtn} from '../PhaseBtn';
import {canScanQr} from '../files';
import {describeError, formatBytes} from '../format';
import {Icon} from '../icons';
import {volume} from '../keyStats';
import {DeviceList, type Place, TRUNK} from '../keys/DeviceList';
import {DeviceTile} from '../keys/DeviceTile';
import {Frame} from '../keys/Frame';
import {ForeignKeyPanel, MyKeyPanel, type ShareWay} from '../keys/KeyPanel';
import {deviceState, foreignState, inPlaces, kindOf} from '../keys/model';
import {NameSheet, type Naming} from '../keys/NameSheet';
import {isTrial, KEY_LIMIT, keyTitle, legacyMine, pinnedFirst, powerKeys} from '../keysModel';
import {NoKey} from '../NoKey';
import {trialLeft, withoutKey} from '../purchase';
import {usePasteKey} from '../pasteKey';
import {ShareKeySheet} from '../ShareKeySheet';
import {ToyIcon} from '../ToyIcon';
import {SkyStage, useSky} from '../sky/Sky';
import {useTheme} from '../theme';
import {lastTunnelKey, pickTunnelKey, switchToNewKey} from '../tunnelSession';
import {useReconnect} from '../useReconnect';
import {Body, ErrorNote, Field, Heading, Notice, Row, Sheet} from '../ui';
import {useAwake} from '../awake';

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
export function KeysScreen({paste}: {/** Открыть сразу с окном «Добавить ключ». */ paste?: boolean}) {
  const awake = useAwake();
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
  const [sharing, setSharing] = useState<{name: string; way: 'qr' | 'mail'} | null>(null);
  /** Ключ, который только что скопировали: на кнопке галочка. */
  const [copied, setCopied] = useState('');
  /** Добавить готовый ключ: его скопировали и вставляют сюда. */
  const [adding, setAdding] = useState(!!paste);
  const [naming, setNaming] = useState<Naming | null>(null);
  /** Ключ, который сейчас выпускается: уже виден на своём месте. */
  const [making, setMaking] = useState<Naming | null>(null);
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
  }, [load]);
  useEffect(() => {
    if (!awake) {
      return undefined;
    }
    loadStats();
    const timer = setInterval(loadStats, LIVE_MS);
    return () => clearInterval(timer);
  }, [loadStats, awake]);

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

  useEffect(() => {
    if (!copied) {
      return undefined;
    }
    const timer = setTimeout(() => setCopied(''), 2500);
    return () => clearTimeout(timer);
  }, [copied]);

  // шар едет вместе с прокруткой; ушли с экрана - стоит на месте
  useEffect(() => {
    sky.scroll.setValue(0);
    return () => sky.scroll.setValue(0);
  }, [sky]);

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

  /** Ключа ещё нет: вместо плиток - бесплатные дни или оплата. */
  const none = withoutKey(user);
  const pool = inPlaces(mine?.keys ?? []).filter(k => !none || k.state !== 'pending');
  const limit = mine?.limit ?? null;
  /** Куда можно выпустить ключ: null - обычный сервер vampn, число - свой. */
  const targets: (number | null)[] = !mine || legacy ? [] : [...(!none && (limit === null || mine.count < limit) ? [null] : []), ...cells.filter(c => c.keys < c.keys_max).map(c => c.cell)];
  const full = !!mine && !legacy && !none && !targets.length;
  /** Один бесплатный ключ: второй и передача - с подпиской. Её и предлагаем: места под ключи видны, но пока пустые. */
  const trialKey = limit === 1 ? pool.find(k => k.state === 'free') : undefined;
  const free = !!trialKey;
  const [sells, setSells] = useState(false);
  // платить пока нечем - подписку не предлагаем
  useEffect(() => {
    if (free) {
      api.plans().then(out => setSells(!!out.methods?.includes('tbank'))).catch(() => undefined);
    }
  }, [api, free]);
  const buyFor = sells ? trialKey?.name : undefined;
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
        if (!named) {
          setMessage({kind: 'error', text: 'Имя не сохранилось'});
        }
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

  /** Скопировать - сразу, без окна; QR-код и почта открывают окно. */
  const share = (key: MyKey, way: ShareWay) => {
    if (way !== 'copy') {
      setMessage(null);
      setSharing({name: key.name, way});
      return;
    }
    run(`copy-${key.name}`, async () => {
      const {file} = await api.shareKey(key.name, {file: true});
      if (!file) {
        throw new Error('Сервер пока не умеет передавать ключ так. Передайте по почте.');
      }
      Clipboard.setString(file.code);
      setCopied(key.name);
      await changed();
    });
  };

  const recall = (key: MyKey) =>
    ask('Забрать ключ?', `«${keyTitle(key)}» вернётся к вам и перестанет работать на почте ${key.share?.to_email ?? 'получателя'}.`, 'Забрать', () =>
      run(`recall-${key.name}`, async () => {
        await api.recallKey(key.name);
        await changed();
        setMessage({kind: 'info', text: 'Ключ снова у вас'});
      }),
    );

  const restore = (key: MyKey) =>
    run(`restore-${key.name}`, async () => {
      const out = await api.restoreKey(key.name);
      applyUser(out.user);
      await changed();
      light(key.name);
      setMessage({kind: 'info', text: 'Ключ снова работает'});
    });

  const remove = (key: MyKey) =>
    ask(
      'Удалить ключ?',
      removeNote(key),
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
    await switchToNewKey(key.name);
    await changed();
    setPicked(key.own && key.name ? key.name : `in-${key.id}`);   // свой ключ, вписанный на втором устройстве, остаётся своим
    setMessage({kind: 'info', text: 'Ключ добавлен. Теперь VPN включается через него.'});
  };

  const ready = usePasteKey(adding, key => {
    setAdding(false);
    got(key);
  });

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

  const working = making !== null || busy.startsWith('restore-');
  const wait = (name: string | null) => busy === `restore-${name}`;
  const mineAt: Place[] = pool.map(k => {
    const state = deviceState(k, stats[k.name]);
    return {id: k.name, kind: kindOf(k), look: wait(k.name) ? 'busy' : state.look, title: keyTitle(k), text: state.text, onPress: () => pick(k.name), onName: v2 && !isTrial(k) ? () => rename(k) : undefined, testID: `mykey-${k.name}`};
  });
  const foreignAt: Place[] = foreign.map(k => {
    const state = foreignState(k, k.name ? stats[k.name] : undefined);
    return {id: `in-${k.id}`, kind: kindOf(k), look: state.look, title: keyTitle(k), text: state.text, onPress: () => pick(`in-${k.id}`), onName: k.pinned !== undefined && k.name ? () => rename(k) : undefined, testID: `incoming-${k.id}`};
  });
  const fresh: Place[] = making
    ? [{id: FRESH, kind: making.kind, look: 'busy', title: making.text.trim() || 'Новый ключ', text: 'Создаём', onPress: () => undefined, disabled: true}]
    : targets.length
    ? [{id: FRESH, kind: 'phone', look: 'free', title: 'Новый ключ', onPress: () => (v2 && !(limit === 1 && targets[0] === null) ? setNaming({name: null, text: '', kind: 'phone', cell: targets[0]}) : issue(null)), disabled: !!busy, testID: 'key-new'}]
    : [];
  const more: Place[] = buyFor && !asList
    ? Array.from({length: Math.max(0, TILES - 1 - ids.length - fresh.length)}, (_, i) => ({id: `more-${i}`, kind: 'phone', look: 'free', title: 'С подпиской', onPress: () => openPaywall(buyFor), disabled: !!busy, testID: `key-more-${i}`}))
    : [];
  /** Чужой ключ - такая же плашка, как и свои: отдельной строки «Вставить ключ» нет. */
  const gift: Place[] = legacy ? [] : [{id: 'gift', kind: 'phone', look: 'free', gift: true, title: 'Мне прислали', onPress: () => setAdding(true), disabled: !!busy, testID: 'key-scan'}];
  // рядом новый ключ встаёт справа; в списке он сверху, у самой нити, и свежие ключи сразу под ним
  const places = asList ? [...fresh, ...foreignAt, ...byNewest(mineAt, pool), ...gift] : [...mineAt, ...foreignAt, ...fresh, ...more, ...gift];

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
      trial={trialLeft(user?.accounts.find(a => a.name === own.name)?.subscription)}
      used={usedLine(stats[own.name])}
      busy={busy}
      copied={copied === own.name}
      notice={notice}
      onName={v2 && !free ? rename : undefined}
      onShare={legacy || free ? undefined : share}
      onRecall={recall}
      onPay={k => openPaywall(k.name)}
      onDelete={v2 && !own.on_pause ? remove : undefined}
      onRestore={v2 ? restore : undefined}
    />
  ) : other ? (
    <ForeignKeyPanel
      key={other.id}
      bare={asList}
      item={other}
      busy={busy}
      notice={notice}
      onName={other.pinned !== undefined && other.name ? rename : undefined}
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
        <SkyStage corner goal={0.62} busy={working} flow={working ? -1 : 0} style={{marginHorizontal: -24, height: 100 + insets.top, paddingTop: insets.top + 28, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'flex-start'}}>
          <Chip mark={<ToyIcon name="key" size={22} />} title="Ключи" label="Ключи" testID="keys-title" />
        </SkyStage>

        {error ? <ErrorNote text={error} /> : null}
        {offers.map(k => (
          <View key={k.id} testID={`incoming-${k.id}`} style={{marginTop: 16}}>
            <Frame>
              <Body style={{textAlign: 'center', fontSize: 17, lineHeight: 24, paddingTop: 10}}>{`${k.owner_email} передаёт вам ключ`}</Body>
              <View style={{flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 14}}>
                <PhaseBtn loose half title="Принять" onPress={() => accept(k)} busy={busy === `accept-${k.id}`} disabled={!!busy} testID={`accept-${k.id}`} />
                <PhaseBtn loose half side title="Отказаться" onPress={() => decline(k)} disabled={!!busy} testID={`decline-${k.id}`} />
              </View>
            </Frame>
          </View>
        ))}
        {notice && !panel ? <View style={{marginTop: 14}}>{notice}</View> : null}

        {mine ? (
          <View style={{marginTop: 44, zIndex: 1}} onLayout={sky.measure}>
            {asList ? (
              <DeviceList places={places} open={chosen}>
                {panel}
              </DeviceList>
            ) : (
              <View style={{flexDirection: 'row', justifyContent: 'center', marginHorizontal: -8}}>
                {places.map(({id, onName: _, ...p}) => (
                  <DeviceTile key={id} {...p} wide={places.length} tag={id} chosen={making ? id === FRESH : id === chosen} />
                ))}
              </View>
            )}
          </View>
        ) : null}
        {asList ? null : panel}
        {none && !pool.length && !offers.length && mine ? (
          <View style={{marginTop: 10, gap: 18}}>
            <Heading size={21} style={{textAlign: 'center'}}>{none.title}</Heading>
            <NoKey state={none} loose />
          </View>
        ) : null}

        {buyFor ? (
          <View style={{marginTop: 24}}>
            <PhaseBtn loose title={`Получить ${KEY_LIMIT} ключа`} note="с подпиской" onPress={() => openPaywall(buyFor)} disabled={!!busy} testID="key-subscribe" />
          </View>
        ) : null}

        {full && !free ? (
          <View style={{marginTop: 24}}>
            <Row title="Новый ключ" value={pool.length > (mine?.count ?? 0) ? 'Все заняты' : `${mine?.count} из ${limit}`} onPress={() => Alert.alert('Все ключи заняты', 'Удалите ненужный ключ, и место освободится.')} testID="key-full" />
          </View>
        ) : null}
      </Animated.ScrollView>

      <NameSheet value={naming} onChange={setNaming} onClose={() => setNaming(null)} onSave={saveName} busy={!!busy} targets={targets} />

      <ShareKeySheet
        name={sharing?.name ?? ''}
        title={keyTitle(pool.find(k => k.name === sharing?.name))}
        start={sharing?.way ?? null}
        onClose={() => setSharing(null)}
        onChanged={changed}
      />

      <Sheet visible={adding} onClose={() => setAdding(false)} title="Мне прислали ключ">
        {/* одно поле: ключ вставляют, как любой текст; камера справа - отсканировать QR-код ключа */}
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
          <View style={{flex: 1}}>
            <Field testID="add-code" placeholder="Вставьте ключ сюда" value={ready.typed} onChangeText={ready.type} />
          </View>
          {canScanQr() ? (
            <Pressable testID="add-code-scan" onPress={ready.scan} accessibilityRole="button" accessibilityLabel="Отсканировать QR-код ключа" style={{width: 48, height: 48, alignItems: 'center', justifyContent: 'center'}}>
              <Icon name="camera" size={26} color={t.text} />
            </Pressable>
          ) : null}
        </View>
        {ready.ready ? <PhaseBtn loose title="Сохранить" onPress={ready.save} busy={ready.busy} disabled={ready.busy} testID="add-code-send" /> : null}
        {ready.error ? <Notice kind="error" text={ready.error} /> : null}
      </Sheet>
    </View>
  );
}

/** Чем кончится удаление: сначала - что выключится, потом - что место не пропадает. */
function removeNote(key: MyKey): string {
  const off = key.share?.status === 'accepted' ? 'VPN выключится у того, кому передан этот ключ. ' : key.place === 'here' ? 'VPN на этом устройстве выключится. ' : key.place === 'free' ? '' : 'VPN на устройстве с этим ключом выключится. ';
  return key.active ? `${off}Место освободится, и новый ключ можно создать сразу${key.state === 'free' ? '. Бесплатные дни сохранятся' : ''}.` : off.trim() || 'Ключ пропадёт из списка.';
}

/** Свежие ключи первыми; закреплённый остаётся наверху. */
function byNewest(places: Place[], keys: MyKey[]): Place[] {
  const pinned = keys.filter(k => k.pinned).length;
  return [...places.slice(0, pinned), ...places.slice(pinned).reverse()];
}

/** Сколько прошло через ключ: за месяц, а если за месяц ничего - за всё время. Пусто - ключом ещё не пользовались. */
function usedLine(k: KeyStats | undefined): string | undefined {
  if (!k) {
    return undefined;
  }
  const month = volume(k, '30d');
  const total = volume(k, 'total');
  return month > 0 ? `За месяц ${formatBytes(month)}` : total > 0 ? `За всё время ${formatBytes(total)}` : undefined;
}
