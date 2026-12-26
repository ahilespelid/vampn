import {useCallback, useEffect, useState} from 'react';
import {Pressable, View} from 'react-native';

import type {KeyStats, KeyStatsList, StatPoint} from '../api';
import {useAuth} from '../auth';
import {describeError, formatBytes, formatDate} from '../format';
import {Frame} from '../keys/Frame';
import {sinceLabel} from '../keys/model';
import {BigTraffic, KeyStatsDetail, TrafficRows} from '../KeyStatsDetail';
import {hasData, isRemoved, PERIODS, periodTraffic, sortKeys, trackedSince, volume, type Period} from '../keyStats';
import {isGuest, keyTitle, pinnedFirst, receivedKeys} from '../keysModel';
import {useTheme} from '../theme';
import {useReconnect} from '../useReconnect';
import {Body, Card, Empty, ErrorNote, KV, Label, Notice, Page, Row, Segmented, Sheet} from '../ui';

const RANGES = [
  {value: '24', label: 'сутки'},
  {value: '72', label: '3 дня'},
  {value: '168', label: 'неделя'},
] as const;

const MAX_BARS = 48;
const CHART_HEIGHT = 160;

/** Сжимает ряд до MAX_BARS столбцов, беря максимум в каждой корзине. */
export function downsample(points: StatPoint[], bars = MAX_BARS): number[] {
  if (points.length <= bars) {
    return points.map(p => p.value);
  }
  const size = points.length / bars;
  const out: number[] = [];
  for (let i = 0; i < bars; i += 1) {
    const slice = points.slice(Math.floor(i * size), Math.floor((i + 1) * size));
    out.push(Math.max(...slice.map(p => p.value)));
  }
  return out;
}

/** Ключ в списке: имя, сколько прошло за срок и полоска - его доля от самого большого. */
function KeyRow({k, title, period, peak, first, onPress}: {k: KeyStats; title: string; period: Period; peak: number; first: boolean; onPress: () => void}) {
  const t = useTheme();
  const bytes = volume(k, period);
  const removed = isRemoved(k);
  const on = k.online && !removed;
  const when = removed ? `Удалён ${formatDate(k.removed_at)}` : on ? 'На связи' : k.last_seen_at ? `Был на связи ${sinceLabel(k.last_seen_at)}` : 'Ещё не подключался';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${formatBytes(bytes)}. ${when}`}
      testID={`stat-key-${k.name}`}
      style={({pressed}) => ({gap: 8, paddingVertical: 14, borderTopWidth: first ? 0 : 1, borderTopColor: t.border, opacity: pressed || removed ? 0.6 : 1})}>
      <View style={{flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 16}}>
        <Body weight="600" style={{fontSize: 16, flexShrink: 1}}>
          {title}
        </Body>
        <Body weight="600">{formatBytes(bytes)}</Body>
      </View>
      <View style={{height: 3, borderRadius: 2, backgroundColor: t.border}}>
        {bytes > 0 ? <View style={{height: 3, borderRadius: 2, minWidth: 3, width: `${(bytes / peak) * 100}%`, backgroundColor: on ? t.live : t.signal}} /> : null}
      </View>
      <Body muted style={{fontSize: 14, lineHeight: 19, color: on ? t.live : t.muted}}>
        {when}
      </Body>
    </Pressable>
  );
}

export function StatsScreen({onBack}: {onBack: () => void}) {
  const t = useTheme();
  const {api, user} = useAuth();
  const admin = user?.role === 'admin';
  const [range, setRange] = useState<'24' | '72' | '168'>('24');
  const [period, setPeriod] = useState<Period>('30d');
  const [points, setPoints] = useState<StatPoint[]>([]);
  const [keyData, setKeyData] = useState<KeyStatsList | null>(null);
  const [loadingChart, setLoadingChart] = useState(false);
  const [loadingKeys, setLoadingKeys] = useState(false);
  const [chartError, setChartError] = useState('');
  const [keyError, setKeyError] = useState('');
  /** Подробности: таблица, подключения и сервер - кому интересно. */
  const [more, setMore] = useState(false);
  const [oldKeys, setOldKeys] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // ключ друга: его статистика видна тому, у кого он сейчас (из принятых - закреплённый или первый)
  const held = pinnedFirst(receivedKeys(user).filter(k => k.status === 'accepted'))[0] ?? null;
  const guest = isGuest(user);
  const [foreign, setForeign] = useState<KeyStats | null>(null);

  const loadChart = useCallback(async () => {
    setLoadingChart(true);
    setChartError('');
    try {
      const out = await api.stats('users_online', Number(range));
      setPoints(out.points);
    } catch (err) {
      setChartError(describeError(err));
    } finally {
      setLoadingChart(false);
    }
  }, [api, range]);

  const heldName = held?.name ?? null;
  const loadKeys = useCallback(async () => {
    setLoadingKeys(true);
    setKeyError('');
    try {
      const [own, other] = await Promise.all([guest ? Promise.resolve(null) : api.keyStats(), heldName ? api.keyStatsDetail(heldName) : Promise.resolve(null)]);
      setKeyData(own);
      setForeign(other);
    } catch (err) {
      setKeyError(describeError(err));
    } finally {
      setLoadingKeys(false);
    }
  }, [api, guest, heldName]);

  useEffect(() => {
    if (!guest) {
      loadChart();
    }
  }, [guest, loadChart]);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  const reload = useCallback(() => {
    if (!guest) {
      loadChart();
    }
    loadKeys();
  }, [guest, loadChart, loadKeys]);

  useReconnect(reload);

  const keys = keyData ? sortKeys(keyData.keys, period) : [];
  const alive = keys.filter(k => !isRemoved(k));
  const removed = keys.filter(isRemoved);
  const totals = keyData?.totals;
  const since = keyData ? trackedSince(keyData.keys) : null;
  const current = (foreign && foreign.name === selected ? foreign : keyData?.keys.find(k => k.name === selected)) ?? null;

  // имя, которое ключу дал человек: в статистике сервер его не присылает
  const named = [...(user?.accounts ?? []), ...receivedKeys(user)];
  const titleOf = (k: KeyStats) => keyTitle({...k, label: named.find(n => n.name === k.name)?.label});
  const peakOf = (list: KeyStats[]) => Math.max(...list.map(k => volume(k, period)), 1);
  const rows = (list: KeyStats[]) => (
    <Frame>
      {list.map((k, i) => (
        <KeyRow key={k.name} k={k} title={titleOf(k)} period={period} peak={peakOf(list)} first={i === 0} onPress={() => setSelected(k.name)} />
      ))}
    </Frame>
  );
  const main = guest ? foreign : totals;
  const fresh = !!keyData && !!totals && !hasData(totals, keyData.keys);

  const bars = downsample(points);
  const peak = bars.length ? Math.max(...bars, 1) : 1;
  const values = points.map(p => p.value);
  const last = points[points.length - 1];

  return (
    <Page
      title="Статистика"
      back={onBack}
      refreshing={loadingChart || loadingKeys}
      onRefresh={reload}>
      {keyError ? <ErrorNote text={keyError} /> : null}
      {main ? (
        <View style={{gap: 20}}>
          <Segmented value={period} onChange={setPeriod} options={PERIODS} />
          {fresh ? <Notice kind="info" text="Пока пусто. Включите VPN, и цифры появятся здесь." /> : <BigTraffic {...periodTraffic(main, period)} />}
        </View>
      ) : keyError ? null : (
        <Empty text={loadingKeys ? 'Загрузка…' : 'Пока пусто'} />
      )}

      {alive.length > 0 ? (
        <View style={{gap: 12}}>
          <Label>{admin ? `ключи · ${alive.length}` : 'ваши ключи'}</Label>
          {rows(alive)}
        </View>
      ) : null}
      {foreign ? (
        <View style={{gap: 12}}>
          <Label>Владелец {held?.owner_email}</Label>
          {rows([foreign])}
        </View>
      ) : null}

      {guest || !totals ? null : (
        <View>
          {removed.length > 0 ? <Row title="Удалённые ключи" value={oldKeys ? 'Скрыть' : String(removed.length)} onPress={() => setOldKeys(v => !v)} testID="stats-removed" /> : null}
          {oldKeys && removed.length > 0 ? <View style={{paddingVertical: 14}}>{rows(removed)}</View> : null}
          <Row title="Подробнее" value={more ? 'Скрыть' : 'Показать'} onPress={() => setMore(v => !v)} testID="stats-more" />
        </View>
      )}

      {more && totals ? (
        <>
          <Card style={{gap: 14}}>
            <TrafficRows
              rows={[
                {label: 'Сутки', up: totals.up_24h, down: totals.down_24h},
                {label: 'Неделя', up: totals.up_7d, down: totals.down_7d},
                {label: 'Месяц', up: totals.up_30d, down: totals.down_30d},
                {label: 'Всего', up: totals.up_total, down: totals.down_total},
              ]}
            />
            <View style={{borderTopWidth: 1, borderTopColor: t.border, paddingTop: 12}}>
              <KV k="на связи" v={`${totals.online} из ${totals.keys}`} />
              <KV k="подключений" v={String(totals.connections)} />
              <KV k="считаем с" v={formatDate(since)} />
            </View>
          </Card>

          <View style={{gap: 20}}>
            <Label>сколько людей на сервере</Label>
            <Segmented value={range} onChange={setRange} options={RANGES.map(r => ({value: r.value, label: r.label}))} />
            {chartError ? <ErrorNote text={chartError} /> : null}
            {bars.length === 0 ? (
              <Empty text={loadingChart ? 'Загрузка…' : chartError ? 'Не удалось загрузить' : 'Пока пусто'} />
            ) : (
              <>
                <View style={{flexDirection: 'row', alignItems: 'flex-end', height: CHART_HEIGHT, gap: 3}}>
                  {bars.map((value, index) => (
                    <View
                      key={index}
                      style={{
                        flex: 1,
                        height: Math.max(4, (value / peak) * CHART_HEIGHT),
                        backgroundColor: t.signal,
                        opacity: index === bars.length - 1 ? 1 : 0.5,
                        borderRadius: 2,
                      }}
                    />
                  ))}
                </View>
                <View>
                  <KV k="сейчас" v={String(last.value)} />
                  <KV k="больше всего" v={String(Math.max(...values))} />
                  <KV k="меньше всего" v={String(Math.min(...values))} />
                  <KV k="обновлено" v={formatDate(last.ts)} />
                </View>
              </>
            )}
          </View>
        </>
      ) : null}

      <Sheet visible={!!current} onClose={() => setSelected(null)} title={current ? titleOf(current) : ''}>
        {current ? <KeyStatsDetail key={current.name} summary={current} period={period} /> : null}
      </Sheet>
    </Page>
  );
}
