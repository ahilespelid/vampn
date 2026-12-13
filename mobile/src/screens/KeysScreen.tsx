import {useCallback, useEffect, useState} from 'react';
import {Alert, Pressable, View} from 'react-native';

import {ApiError, type IncomingKey, type KeyRecord, type MyKey, type MyKeys} from '../api';
import {useAuth} from '../auth';
import {describeError, formatDate, formatTime, groupByDay, keyReasonLabel, notificationStatus} from '../format';
import {KeyActions} from '../KeyActions';
import {keyBadge, keyTitle, legacyMine, retiredLabel, usableByOwner} from '../keysModel';
import {QrScanner} from '../QrScanner';
import {ShareKeySheet} from '../ShareKeySheet';
import {useTheme} from '../theme';
import type {NotificationsState} from '../useNotifications';
import {useReconnect} from '../useReconnect';
import {Body, Btn, Card, DayDivider, Empty, ErrorNote, Label, Notice, Page, Pill, Segmented, Sheet} from '../ui';

type Message = {kind: 'error' | 'info'; text: string} | null;

function shareLine(key: MyKey): string {
  const sh = key.share;
  if (!sh) {
    return '';
  }
  if (sh.status === 'accepted') {
    return `У друга: ${sh.to_email ?? '—'}${sh.accepted_at ? ` с ${formatDate(sh.accepted_at)}` : ''}. Пока ключ у друга, вы им не пользуетесь.`;
  }
  return sh.via === 'qr' ? 'Показан QR-код: ждём, пока друг его отсканирует.' : `Предложен другу: ${sh.to_email ?? '—'}, ждём ответа.`;
}

function KeyCard({
  item,
  busy,
  onShare,
  onRecall,
  onPay,
  onChanged,
}: {
  item: MyKey;
  busy: string;
  /** Нет у старого сервера: тогда кнопки «поделиться» нет. */
  onShare?: (name: string) => void;
  onRecall: (key: MyKey) => void;
  onPay: (name: string) => void;
  onChanged: () => void;
}) {
  const badge = keyBadge(item);
  const payable = item.in_pool && (item.state === 'pending' || item.state === 'suspended');
  return (
    <Card style={{gap: 12, opacity: item.in_pool ? 1 : 0.55}}>
      <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8}} testID={`mykey-${item.name}`}>
        <View style={{flexShrink: 1}}>
          <Body mono weight="700">
            {keyTitle(item)}
          </Body>
          <Body muted mono style={{fontSize: 12, lineHeight: 17}}>
            {formatTime(item.created_at)}
          </Body>
        </View>
        <Pill text={badge.text} tone={badge.tone} />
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
            title={item.share.status === 'accepted' ? 'забрать ключ' : 'отменить передачу'}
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
      {usableByOwner(item) && !item.share ? (
        <View style={{gap: 10}}>
          <KeyActions name={item.name} onChanged={onChanged} />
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
        </View>
      ) : null}
    </Card>
  );
}

function IncomingCard({item, busy, onAccept, onDecline, onReturn}: {
  item: IncomingKey;
  busy: string;
  onAccept: (item: IncomingKey) => void;
  onDecline: (item: IncomingKey) => void;
  onReturn: (item: IncomingKey) => void;
}) {
  return (
    <Card style={{gap: 12}}>
      <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8}} testID={`incoming-${item.id}`}>
        <Body mono weight="700" style={{flexShrink: 1}}>
          {keyTitle(item)}
        </Body>
        <Pill text={item.status === 'accepted' ? (item.active ? 'у вас' : 'отключён у владельца') : 'предложен вам'} tone={item.status === 'accepted' && item.active ? 'ok' : 'muted'} />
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
          <Btn small kind="ghost" title="вернуть ключ владельцу" onPress={() => onReturn(item)} busy={busy === `return-${item.id}`} disabled={!!busy} testID={`return-${item.id}`} />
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
    Alert.alert('Забрать ключ у друга?', `Ключ «${key.name}» перевыпустится: у друга он перестанет работать, а новый придёт вам на почту.`, [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Забрать', style: 'destructive', onPress: go},
    ]);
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

  const days = groupByDay(mine?.keys ?? [], k => k.created_at);
  const noteDays = groupByDay(notes.items, n => n.created_at);
  const issueDays = groupByDay(keys, k => k.issued_at);
  const incoming = mine?.incoming ?? [];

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
              <Btn small kind="ghost" title="ключ друга" onPress={() => setScanning(true)} disabled={!!busy} testID="key-scan" />
            </View>
          </View>
        )}
        {busy === 'new' ? <Body muted>Выпускаю ключ… это может занять до трёх минут.</Body> : null}
        {mine && pool.length === 0 ? (
          <Card>
            <Empty text="Действующих ключей нет" />
          </Card>
        ) : null}
        {days.map(group => (
          <View key={group.key} style={{gap: 12}}>
            <DayDivider label={group.label} testID={`keys-day-${group.key}`} />
            {group.items.map(item => (
              <KeyCard
                key={item.name}
                item={item}
                busy={busy}
                onShare={legacy ? undefined : setSharing}
                onRecall={recall}
                onPay={name => openPaywall(name)}
                onChanged={changed}
              />
            ))}
          </View>
        ))}
      </View>

      {incoming.length ? (
        <View style={{gap: 12}}>
          <Label>ключи друзей</Label>
          {incoming.map(item => (
            <IncomingCard key={item.id} item={item} busy={busy} onAccept={accept} onDecline={decline} onReturn={giveBack} />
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
        {pool.map(k => (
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
