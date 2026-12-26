import {useCallback, useEffect, useMemo, useState} from 'react';
import {View} from 'react-native';

import type {KeyRecord, MyKey} from '../api';
import {useAuth} from '../auth';
import {dayLabel, describeError, formatTime, groupByDay, keyReasonLabel} from '../format';
import {keyTitle, retiredLabel} from '../keysModel';
import type {NotificationsState} from '../useNotifications';
import {Body, DayDivider, Empty, ErrorNote, Page, Segmented, TextBtn} from '../ui';
import {mergeHistory, titleByName} from './model';

const PAGE = 20;

/** История ключей: одна строка на событие. Обычному человеку не нужна, поэтому живёт отдельно. */
export function KeyHistory({notes, keys, onBack}: {notes: NotificationsState; keys: MyKey[]; onBack: () => void}) {
  const {api, user} = useAuth();
  const isAdmin = user?.role === 'admin';
  const [issued, setIssued] = useState<KeyRecord[]>([]);
  const [scope, setScope] = useState<'own' | 'all'>('own');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const {items: news, refresh, markRead} = notes;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [list] = await Promise.all([api.keys(isAdmin && scope === 'all'), refresh()]);
      setIssued(list.keys);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, [api, isAdmin, refresh, scope]);

  useEffect(() => {
    load();
  }, [load]);

  // открыл историю - значит, увидел
  useEffect(() => {
    news.slice(0, PAGE).filter(n => !n.read_at).forEach(n => markRead(n.id).catch(() => undefined));
    // один раз при открытии: дальше новое отмечается при следующем
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const list = useMemo(() => {
    const all = scope === 'all';
    // о выпуске ключа уже сказало уведомление того же дня: вторая такая же строка не нужна
    const told = new Set(news.map(n => `${n.user_name} ${dayLabel(n.created_at)}`));
    return mergeHistory([
      ...(all ? [] : news.map(n => ({id: `n${n.id}`, at: n.created_at, title: n.title, note: titleByName(n.user_name, keys)}))),
      ...(all ? [] : keys.filter(k => !k.in_pool).map(k => ({id: `k${k.name}`, at: k.revoked_at ?? k.created_at, title: `Ключ ${retiredLabel(k)}`, note: keyTitle(k)}))),
      ...issued
        .filter(k => isAdmin || !told.has(`${k.user_name} ${dayLabel(k.issued_at)}`))
        .map(k => ({id: `i${k.id}`, at: k.issued_at, title: `Ключ ${keyReasonLabel(k.reason)}`, note: `${titleByName(k.user_name, keys)}${isAdmin && k.issued_by ? `, ${k.issued_by}` : ''}`})),
    ]);
  }, [isAdmin, issued, keys, news, scope]);

  return (
    <Page title="История" back={onBack} refreshing={loading && list.length > 0} onRefresh={load}>
      {error ? <ErrorNote text={error} /> : null}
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
      {!list.length && !loading && !error ? <Empty text="Пока ничего не было" /> : null}
      {groupByDay(list.slice(0, shown), i => i.at).map(day => (
        <View key={day.key} style={{gap: 10}}>
          <DayDivider label={day.label} testID={`keys-day-${day.key}`} />
          {day.items.map(i => (
            <View key={i.id} style={{flexDirection: 'row', gap: 14}}>
              <Body muted style={{width: 44}}>
                {formatTime(i.at)}
              </Body>
              <View style={{flex: 1}}>
                <Body>{i.count > 1 ? `${i.title} (${i.count})` : i.title}</Body>
                <Body muted style={{fontSize: 14, lineHeight: 19}}>
                  {i.note}
                </Body>
              </View>
            </View>
          ))}
        </View>
      ))}
      {list.length > shown ? <TextBtn title="Показать ещё" onPress={() => setShown(n => n + PAGE)} testID="history-more" /> : null}
    </Page>
  );
}
