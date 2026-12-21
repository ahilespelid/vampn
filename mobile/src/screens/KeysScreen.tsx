import {useCallback, useEffect, useState} from 'react';
import {Alert, Pressable, Text, View} from 'react-native';

import {ApiError, type IncomingKey, type KeyRecord, type MyKey, type MyKeys} from '../api';
import {useAuth} from '../auth';
import {describeError, formatDate, formatTime, groupByDay, keyReasonLabel, notificationStatus} from '../format';
import {KeyActions} from '../KeyActions';
import {KeyCellButton} from '../KeyCellSheet';
import {OwnCellsCard} from '../OwnCellsCard';
import {canPickFiles, pickKeyFile} from '../files';
import {isPaused, keyBadge, keySubtitle, keyTitle, legacyMine, pinnedFirst, retiredLabel, shareCodeFrom, usableByOwner} from '../keysModel';
import {QrScanner} from '../QrScanner';
import {ShareKeySheet} from '../ShareKeySheet';
import {useTheme} from '../theme';
import type {NotificationsState} from '../useNotifications';
import {useReconnect} from '../useReconnect';
import {Body, Btn, Card, DayDivider, Empty, ErrorNote, Field, Label, Notice, Page, Pill, Segmented, Sheet} from '../ui';

type Message = {kind: 'error' | 'info'; text: string} | null;

function shareLine(key: MyKey): string {
  const sh = key.share;
  if (!sh) {
    return '';
  }
  if (sh.status === 'accepted') {
    return `У друга: ${sh.to_email ?? '—'}${sh.accepted_at ? ` с ${formatDate(sh.accepted_at)}` : ''}. Пока ключ у друга, вы им не пользуетесь.`;
  }
  if (sh.via === 'qr') {
    return 'Показан QR-код: ждём, пока друг его отсканирует.';
  }
  if (sh.via === 'file') {
    return `Отправлен файлом или ссылкой: ждём, пока друг откроет${sh.expires_at ? ` (до ${formatDate(sh.expires_at)})` : ''}.`;
  }
  return `Предложен другу: ${sh.to_email ?? '—'}, ждём ответа.`;
}

/** Звёздочка «закрепить»: закреплённые ключи стоят первыми (и в «ключах», и на главном экране). */
function PinStar({pinned, onPress, testID}: {pinned: boolean; onPress: () => void; testID?: string}) {
  const t = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={pinned ? 'открепить ключ' : 'закрепить ключ'}
      onPress={onPress}
      hitSlop={10}
      style={{paddingHorizontal: 4}}>
      <Text style={{fontSize: 20, color: pinned ? t.gold : t.goldLine}}>{pinned ? '★' : '☆'}</Text>
    </Pressable>
  );
}

function KeyCard({
  item,
  busy,
  onShare,
  onRecall,
  onPay,
  onChanged,
  onPin,
  onLabel,
  onDelete,
  onRevoke,
  onRestore,
}: {
  item: MyKey;
  busy: string;
  /** Нет у старого сервера: тогда кнопки «поделиться» нет. */
  onShare?: (name: string) => void;
  onRecall: (key: MyKey) => void;
  onPay: (name: string) => void;
  onChanged: () => void;
  /** Закрепить, подписать, удалить, отозвать и вернуть - нет у старого сервера. */
  onPin?: (key: MyKey) => void;
  onLabel?: (key: MyKey) => void;
  onDelete?: (key: MyKey) => void;
  onRevoke?: (key: MyKey) => void;
  onRestore?: (key: MyKey) => void;
}) {
  const t = useTheme();
  const badge = keyBadge(item);
  const paused = isPaused(item);
  const payable = item.in_pool && !paused && (item.state === 'pending' || item.state === 'suspended');
  const sub = keySubtitle(item);
  return (
    <Card style={{gap: 12, opacity: item.in_pool ? 1 : 0.55, borderColor: item.pinned ? t.goldLine : t.border}}>
      <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8}} testID={`mykey-${item.name}`}>
        <View style={{flexShrink: 1}}>
          <Body mono weight="700">
            {keyTitle(item)}
          </Body>
          <Body muted mono style={{fontSize: 12, lineHeight: 17}}>
            {sub ? `${sub} · ` : ''}
            {item.own_cell ? `своя ячейка ${item.own_cell} · ` : ''}
            {formatTime(item.created_at)}
          </Body>
        </View>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
          {item.in_pool && onPin ? <PinStar pinned={!!item.pinned} onPress={() => onPin(item)} testID={`pin-${item.name}`} /> : null}
          <Pill text={badge.text} tone={badge.tone} />
        </View>
      </View>
      {!item.in_pool ? (
        <Body muted>
          {retiredLabel(item)}
          {item.revoked_at ? ` · ${formatDate(item.revoked_at)}` : ''}
        </Body>
      ) : null}
      {item.in_pool && item.share ? (
        <View style={{gap: 10}}>
          <Body muted>{shareLine(item)}</Body>
          <Btn
            small
            kind="ghost"
            title={item.share.status === 'accepted' ? 'отозвать у друга' : 'отменить передачу'}
            onPress={() => onRecall(item)}
            busy={busy === `recall-${item.name}`}
            disabled={!!busy}
            testID={`recall-${item.name}`}
          />
        </View>
      ) : null}
      {payable ? (
        <Btn small kind="signal" title="оплатить подписку" onPress={() => onPay(item.name)} disabled={!!busy} testID={`pay-key-${item.name}`} />
      ) : null}
      {paused && onRestore ? (
        <View style={{gap: 10}}>
          <Body muted>Вы отозвали этот ключ: он не работает, пока вы его не вернёте.</Body>
          <Btn small title="вернуть ключ" onPress={() => onRestore(item)} busy={busy === `restore-${item.name}`} disabled={!!busy} testID={`restore-${item.name}`} />
        </View>
      ) : null}
      {usableByOwner(item) && !item.share ? (
        <View style={{gap: 10}}>
          <KeyActions name={item.name} title={keyTitle(item)} onChanged={onChanged} />
          <KeyCellButton name={item.name} title={keyTitle(item)} />
          {onShare ? (
            <Btn
              small
              kind="ghost"
              icon="users"
              title="поделиться с другом"
              onPress={() => onShare(item.name)}
              disabled={!!busy}
              testID={`share-${item.name}`}
            />
          ) : null}
          {onRevoke ? (
            <Btn
              small
              kind="ghost"
              title="отозвать ключ"
              onPress={() => onRevoke(item)}
              busy={busy === `revoke-${item.name}`}
              disabled={!!busy}
              testID={`revoke-${item.name}`}
            />
          ) : null}
        </View>
      ) : null}
      {item.in_pool && (onLabel || onDelete) ? (
        <View style={{flexDirection: 'row', gap: 8}}>
          {onLabel ? (
            <View style={{flex: 1}}>
              <Btn small kind="ghost" title={item.label ? 'подпись' : 'подписать'} onPress={() => onLabel(item)} disabled={!!busy} testID={`label-${item.name}`} />
            </View>
          ) : null}
          {onDelete ? (
            <View style={{flex: 1}}>
              <Btn small kind="ghost" title="удалить" onPress={() => onDelete(item)} busy={busy === `delete-${item.name}`} disabled={!!busy} testID={`delete-${item.name}`} />
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

function IncomingCard({item, busy, onAccept, onDecline, onReturn, onPin, onLabel}: {
  item: IncomingKey;
  busy: string;
  onAccept: (item: IncomingKey) => void;
  onDecline: (item: IncomingKey) => void;
  onReturn: (item: IncomingKey) => void;
  onPin?: (item: IncomingKey) => void;
  onLabel?: (item: IncomingKey) => void;
}) {
  const t = useTheme();
  const sub = item.name ? keySubtitle({name: item.name, profile: item.profile, label: item.label}) : '';
  return (
    <Card style={{gap: 12, borderColor: item.pinned ? t.goldLine : t.border}}>
      <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8}} testID={`incoming-${item.id}`}>
        <View style={{flexShrink: 1}}>
          <Body mono weight="700">
            {keyTitle(item)}
          </Body>
          {sub ? (
            <Body muted mono style={{fontSize: 12, lineHeight: 17}}>
              {sub}
            </Body>
          ) : null}
        </View>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
          {item.status === 'accepted' && onPin ? <PinStar pinned={!!item.pinned} onPress={() => onPin(item)} testID={`pin-in-${item.id}`} /> : null}
          <Pill text={item.status === 'accepted' ? (item.active ? 'у вас' : 'отключён у владельца') : 'предложен вам'} tone={item.status === 'accepted' && item.active ? 'ok' : 'muted'} />
        </View>
      </View>
      <Body muted>
        От {item.owner_email}
        {item.accepted_at ? ` · с ${formatDate(item.accepted_at)}` : item.created_at ? ` · ${formatDate(item.created_at)}` : ''}
      </Body>
      {item.status === 'offered' ? (
        <View style={{flexDirection: 'row', gap: 8}}>
          <View style={{flex: 1}}>
            <Btn small title="принять" onPress={() => onAccept(item)} busy={busy === `accept-${item.id}`} disabled={!!busy} testID={`accept-${item.id}`} />
          </View>
          <View style={{flex: 1}}>
            <Btn small kind="ghost" title="отказаться" onPress={() => onDecline(item)} disabled={!!busy} testID={`decline-${item.id}`} />
          </View>
        </View>
      ) : (
        <>
          <Body muted>Включается большой кнопкой на главном экране. Статистика ключа - на вкладке «статистика».</Body>
          {item.name && item.active ? <KeyActions name={item.name} title={keyTitle(item)} shareId={item.id} only="link" /> : null}
          {item.name && item.active ? <KeyCellButton name={item.name} title={keyTitle(item)} shareId={item.id} /> : null}
          <View style={{flexDirection: 'row', gap: 8}}>
            {onLabel ? (
              <View style={{flex: 1}}>
                <Btn small kind="ghost" title={item.label ? 'подпись' : 'подписать'} onPress={() => onLabel(item)} disabled={!!busy} testID={`label-in-${item.id}`} />
              </View>
            ) : null}
            <View style={{flex: 1}}>
              <Btn small kind="ghost" title="вернуть владельцу" onPress={() => onReturn(item)} busy={busy === `return-${item.id}`} disabled={!!busy} testID={`return-${item.id}`} />
            </View>
          </View>
        </>
      )}
    </Card>
  );
}

export function KeysScreen({notes}: {notes: NotificationsState}) {
  const t = useTheme();
  const {api, user, refreshUser, applyUser, openPaywall} = useAuth();
  const isAdmin = user?.role === 'admin';
  const [loaded, setMine] = useState<MyKeys | null>(null);
  const [legacy, setLegacy] = useState(false);
  const mine = loaded ?? (legacy ? legacyMine(user) : null);
  const [keys, setKeys] = useState<KeyRecord[]>([]);
  const [scope, setScope] = useState<'own' | 'all'>('own');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  /** Добавить ключ друга: QR, файл .vampn, код или ссылка. */
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState('');
  /** Подпись ключа: какой ключ и текст. */
  const [labeling, setLabeling] = useState<{name: string; text: string} | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [own, list] = await Promise.all([
        // старый сервер (до выкатки передачи ключей) такого адреса не знает: тогда ключи - из учёток, как раньше
        api.myKeys().catch((e: unknown) => (e instanceof ApiError && e.code === 'http_404' ? null : Promise.reject(e))),
        api.keys(isAdmin && scope === 'all'),
        notes.refresh(),
      ]);
      setMine(own);
      setLegacy(own === null);
      setKeys(list.keys);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
    // notes.refresh стабилен, пока не меняется клиент API
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, isAdmin, scope]);

  useEffect(() => {
    load();
  }, [load]);

  useReconnect(load);

  const changed = useCallback(() => {
    load();
    refreshUser().catch(() => undefined);
  }, [load, refreshUser]);

  const run = async (id: string, job: () => Promise<void>) => {
    setBusy(id);
    setMessage(null);
    try {
      await job();
    } catch (e) {
      setMessage({kind: 'error', text: describeError(e)});
    } finally {
      setBusy('');
    }
  };

  const pool = (mine?.keys ?? []).filter(k => k.in_pool);
  const limit = mine?.limit ?? null;
  const full = !!mine && limit !== null && mine.count >= limit;

  const issue = (replace?: string) =>
    run('new', async () => {
      setPicking(false);
      const out = await api.newKey(replace);
      applyUser(out.user);
      setMessage({
        kind: 'info',
        text: `${out.replaced ? (out.replaced === out.name ? `Ключ «${out.name}» перевыпущен: старый больше не работает.` : `Ключ «${out.replaced}» заменён новым: «${out.name}».`) : `Новый ключ «${out.name}».`} Он придёт на почту и в уведомления.`,
      });
      changed();
    });

  const pressNew = () => (full ? setPicking(true) : issue());

  const replaceKey = (name: string) =>
    Alert.alert('Заменить ключ новым?', `Ключ «${name}» перестанет работать и останется в истории, вместо него будет выпущен новый.`, [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Заменить', style: 'destructive', onPress: () => issue(name)},
    ]);

  const recall = (key: MyKey) => {
    const accepted = key.share?.status === 'accepted';
    const go = () =>
      run(`recall-${key.name}`, async () => {
        const out = await api.recallKey(key.name);
        setMessage({kind: 'info', text: out.reissued ? `Ключ «${key.name}» снова ваш: он перевыпущен и придёт на почту.` : 'Передача отменена.'});
        changed();
      });
    if (!accepted) {
      go();
      return;
    }
    Alert.alert('Отозвать ключ у друга?', `Ключ «${key.name}» перевыпустится: у друга он перестанет работать, а новый придёт вам на почту.`, [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Отозвать', style: 'destructive', onPress: go},
    ]);
  };

  // отозвать свой ключ: перестаёт работать везде, остаётся моим, вернуть можно самому
  const revoke = (key: MyKey) =>
    Alert.alert(
      'Отозвать ключ?',
      `«${keyTitle(key)}» сразу перестанет работать везде, в том числе в AmneziaVPN. Он останется в ваших ключах: вернуть его можно в любой момент, с новыми ключами шифрования.`,
      [
        {text: 'Отмена', style: 'cancel'},
        {
          text: 'Отозвать',
          style: 'destructive',
          onPress: () =>
            run(`revoke-${key.name}`, async () => {
              const out = await api.revokeKey(key.name);
              applyUser(out.user);
              setMessage({kind: 'info', text: `Ключ «${keyTitle(key)}» отозван. Вернуть его можно здесь же.`});
              changed();
            }),
        },
      ],
    );

  const restore = (key: MyKey) =>
    run(`restore-${key.name}`, async () => {
      const out = await api.restoreKey(key.name);
      applyUser(out.user);
      setMessage({kind: 'info', text: `Ключ «${keyTitle(key)}» снова работает: новые настройки придут на почту, vampn подхватит их сам.`});
      changed();
    });

  // закрепить и подписать: свои и принятые ключи (сервер хранит это у вас, другим не видно)
  const pin = (key: {name: string | null; pinned?: boolean}) =>
    key.name
      ? run(`pin-${key.name}`, async () => {
          await api.keyPrefs(key.name as string, {pinned: !key.pinned});
          changed();
        })
      : undefined;

  const saveLabel = (text: string) =>
    labeling
      ? run(`label-${labeling.name}`, async () => {
          await api.keyPrefs(labeling.name, {label: text.trim()});
          setLabeling(null);
          changed();
        })
      : undefined;

  const remove = (key: MyKey) => {
    const lent = key.share?.status === 'accepted';
    Alert.alert(
      'Удалить ключ?',
      `«${keyTitle(key)}» перестанет работать везде${lent ? ', в том числе у друга' : ''}, место освободится для нового ключа. Вернуть его нельзя.`,
      [
        {text: 'Отмена', style: 'cancel'},
        {
          text: 'Удалить',
          style: 'destructive',
          onPress: () =>
            run(`delete-${key.name}`, async () => {
              const out = await api.deleteKey(key.name);
              applyUser(out.user);
              setMessage({kind: 'info', text: `Ключ «${keyTitle(key)}» удалён. Можно выпустить новый.`});
              changed();
            }),
        },
      ],
    );
  };

  // ключ друга по коду, ссылке или файлу .vampn
  const redeem = (text: string) => {
    const found = shareCodeFrom(text);
    if (!found) {
      setMessage({kind: 'error', text: 'Это не код и не файл ключа vampn.'});
      return;
    }
    run('redeem', async () => {
      const key = await api.redeemShare(found);
      setAdding(false);
      setCode('');
      setMessage({kind: 'info', text: `Ключ «${keyTitle(key)}» теперь у вас: включайте его большой кнопкой на главном экране.`});
      changed();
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
      setMessage({kind: 'info', text: `Ключ «${keyTitle(item)}» теперь у вас: включайте его большой кнопкой на главном экране.`});
      changed();
    });

  const decline = (item: IncomingKey) =>
    run(`decline-${item.id}`, async () => {
      await api.declineShare(item.id);
      changed();
    });

  const giveBack = (item: IncomingKey) =>
    Alert.alert('Вернуть ключ владельцу?', `Ключ «${keyTitle(item)}» перестанет работать у вас.`, [
      {text: 'Отмена', style: 'cancel'},
      {
        text: 'Вернуть',
        style: 'destructive',
        onPress: () =>
          run(`return-${item.id}`, async () => {
            await api.returnShare(item.id);
            changed();
          }),
      },
    ]);

  const prefsOn = !legacy && !!mine && mine.keys.some(k => k.pinned !== undefined);
  const pinned = (mine?.keys ?? []).filter(k => k.in_pool && k.pinned);
  const days = groupByDay((mine?.keys ?? []).filter(k => !(k.in_pool && k.pinned)), k => k.created_at);
  const noteDays = groupByDay(notes.items, n => n.created_at);
  const issueDays = groupByDay(keys, k => k.issued_at);
  const incoming = pinnedFirst(mine?.incoming ?? []);
  const cardProps = {
    busy,
    onShare: legacy ? undefined : setSharing,
    onRecall: recall,
    onPay: (name: string) => openPaywall(name),
    onChanged: changed,
    onPin: prefsOn ? pin : undefined,
    onLabel: prefsOn ? (key: MyKey) => setLabeling({name: key.name, text: key.label ?? ''}) : undefined,
    onDelete: prefsOn ? remove : undefined,
    onRevoke: prefsOn ? revoke : undefined,
    onRestore: prefsOn ? restore : undefined,
  };

  return (
    <Page title="Ключи доступа." subtitle="Доступ к свободному интернету." refreshing={loading} onRefresh={load}>
      {error ? <ErrorNote text={error} /> : null}

      <View style={{gap: 12}}>
        <Label>мои ключи{mine ? (limit === null ? ` · ${mine.count}` : ` · ${mine.count} из ${limit}`) : ''}</Label>
        {message ? <Notice kind={message.kind} text={message.text} /> : null}
        {legacy ? null : (
          <View style={{flexDirection: 'row', gap: 8}}>
            <View style={{flex: 1}}>
              <Btn
                small
                icon="key"
                title={full ? 'заменить ключ' : 'новый ключ'}
                onPress={pressNew}
                busy={busy === 'new'}
                disabled={!!busy || !mine}
                testID="key-new"
              />
            </View>
            <View style={{flex: 1}}>
              <Btn small kind="ghost" title="ключ друга" onPress={() => setAdding(true)} disabled={!!busy} testID="key-scan" />
            </View>
          </View>
        )}
        {busy === 'new' ? <Body muted>Выпускаю ключ… это может занять до трёх минут.</Body> : null}
        {mine && pool.length === 0 ? (
          <Card>
            <Empty text="Действующих ключей нет" />
          </Card>
        ) : null}
        {pinned.map(item => (
          <KeyCard key={item.name} item={item} {...cardProps} />
        ))}
        {days.map(group => (
          <View key={group.key} style={{gap: 12}}>
            <DayDivider label={group.label} testID={`keys-day-${group.key}`} />
            {group.items.map(item => (
              <KeyCard key={item.name} item={item} {...cardProps} />
            ))}
          </View>
        ))}
      </View>

      {legacy ? null : <OwnCellsCard onChanged={changed} />}

      {incoming.length ? (
        <View style={{gap: 12}}>
          <Label>ключи друзей · {incoming.length}</Label>
          {incoming.map(item => (
            <IncomingCard
              key={item.id}
              item={item}
              busy={busy}
              onAccept={accept}
              onDecline={decline}
              onReturn={giveBack}
              onPin={item.pinned !== undefined ? pin : undefined}
              onLabel={item.pinned !== undefined && item.name ? i => setLabeling({name: i.name as string, text: i.label ?? ''}) : undefined}
            />
          ))}
        </View>
      ) : null}

      <View style={{gap: 12}}>
        <Label>уведомления{notes.unread > 0 ? ` · новых ${notes.unread}` : ''}</Label>
        {notes.items.length === 0 ? (
          <Card>
            <Empty text="Пока ничего нет" />
          </Card>
        ) : null}
        {noteDays.map(group => (
          <View key={group.key} style={{gap: 12}}>
            <DayDivider label={group.label} />
            {group.items.map(n => {
              const status = notificationStatus(n);
              return (
                <Pressable key={n.id} onPress={() => (n.read_at ? undefined : notes.markRead(n.id).catch(() => undefined))} accessibilityRole="button">
                  <Card style={{gap: 12, borderColor: n.read_at ? t.border : t.signal}}>
                    <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 8}}>
                      <Body weight="600" style={{flexShrink: 1}}>
                        {n.title}
                      </Body>
                      <Pill text={status.label} tone={status.tone} />
                    </View>
                    <Body muted mono>
                      {n.user_name} · {formatTime(n.created_at)}
                    </Body>
                    {n.kind === 'key' ? (
                      <KeyActions
                        name={n.user_name}
                        notificationId={n.id}
                        only="link"
                        onChanged={() => {
                          notes.markRead(n.id).catch(() => undefined);
                        }}
                      />
                    ) : null}
                  </Card>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>

      <View style={{gap: 12}}>
        <Label>история выдачи</Label>
        {isAdmin ? (
          <Segmented
            value={scope}
            onChange={setScope}
            options={[
              {value: 'own', label: 'мои'},
              {value: 'all', label: 'все'},
            ]}
          />
        ) : null}
        {keys.length === 0 && !error ? <Empty text="Выдач ещё не было" /> : null}
        {issueDays.map(group => (
          <View key={group.key} style={{gap: 12}}>
            <DayDivider label={group.label} />
            {group.items.map(k => (
              <Card key={k.id} style={{gap: 4}}>
                <View style={{flexDirection: 'row', justifyContent: 'space-between'}}>
                  <Body mono weight="700">
                    {k.user_name}
                  </Body>
                  <Body muted mono>
                    {keyReasonLabel(k.reason)}
                  </Body>
                </View>
                <Body muted mono>
                  {formatTime(k.issued_at)}
                  {k.issued_by ? ` · ${k.issued_by}` : ''}
                </Body>
              </Card>
            ))}
          </View>
        ))}
      </View>

      <Sheet visible={picking} onClose={() => setPicking(false)} title="Какой ключ заменить?">
        <Body muted>
          {`У вас уже ${limit ?? pool.length} ключа. Выберите, какой из них отозвать: он перестанет работать и останется в истории, вместо него будет выпущен новый.`}
        </Body>
        {pool.filter(k => !k.own_cell).map(k => (
          <Btn key={k.name} kind="ghost" title={`${keyTitle(k)} · ${keyBadge(k).text}`} onPress={() => replaceKey(k.name)} testID={`replace-${k.name}`} />
        ))}
      </Sheet>

      <ShareKeySheet
        name={sharing ?? ''}
        title={keyTitle((mine?.keys ?? []).find(k => k.name === sharing) ?? {name: sharing})}
        visible={!!sharing}
        onClose={() => setSharing(null)}
        onChanged={changed}
      />
      <Sheet visible={adding} onClose={() => setAdding(false)} title="Ключ друга">
        <Body muted>Друг передал ключ QR-кодом, файлом .vampn, ссылкой или кодом. Ключей от друзей можно держать сколько угодно.</Body>
        <Btn
          title="сканировать QR-код"
          icon="key"
          onPress={() => {
            setAdding(false);
            setScanning(true);
          }}
          testID="add-scan"
        />
        {canPickFiles() ? <Btn kind="ghost" title="выбрать файл .vampn" onPress={fromFile} disabled={busy === 'redeem'} testID="add-file" /> : null}
        <Field testID="add-code" label="код или ссылка" value={code} onChangeText={setCode} placeholder="vampn://share/… или https://…/share/…" />
        <Btn kind="ghost" title="принять ключ" onPress={() => redeem(code)} busy={busy === 'redeem'} disabled={!code.trim() || !!busy} testID="add-code-send" />
        {message && adding ? <Notice kind={message.kind} text={message.text} /> : null}
      </Sheet>

      <Sheet visible={!!labeling} onClose={() => setLabeling(null)} title="Подпись ключа">
        <Body muted>Своими словами, до 40 знаков: «телефон», «ноутбук мамы». Видна только вам.</Body>
        <Field
          testID="label-text"
          label="подпись"
          value={labeling?.text ?? ''}
          onChangeText={text => setLabeling(l => (l ? {...l, text: text.slice(0, 40)} : l))}
          maxLength={40}
          autoCapitalize="sentences"
        />
        <Btn title="сохранить" onPress={() => saveLabel(labeling?.text ?? '')} busy={!!labeling && busy === `label-${labeling.name}`} disabled={!!busy} testID="label-save" />
        <Btn kind="ghost" small title="убрать подпись" onPress={() => saveLabel('')} disabled={!!busy} testID="label-clear" />
      </Sheet>

      <QrScanner
        visible={scanning}
        onClose={() => setScanning(false)}
        onAccepted={key => {
          setMessage({kind: 'info', text: `Ключ «${keyTitle(key)}» теперь у вас: включайте его большой кнопкой на главном экране.`});
          changed();
        }}
      />
    </Page>
  );
}
