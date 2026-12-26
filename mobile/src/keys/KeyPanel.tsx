import {useState, type ReactNode} from 'react';
import {Pressable, View} from 'react-native';

import type {IncomingKey, KeyStats, MyKey} from '../api';
import {FangBtn} from '../FangBtn';
import {dayLabel, formatBytes, formatDate} from '../format';
import {Icon} from '../icons';
import {useKeyToken} from '../KeyActions';
import {KeyCellButton} from '../KeyCellSheet';
import {isPaused, keyTitle, usableByOwner} from '../keysModel';
import {useTheme} from '../theme';
import {Heading, Notice, Row, TextBtn} from '../ui';
import {Fact, Frame} from './Frame';
import {liveShare, sinceLabel} from './model';

type Act<T> = ((key: T) => void) | undefined;

/** Имя ключа с карандашом: нажал - переименовал. */
function Name({title, onPress, testID}: {title: string; onPress?: () => void; testID: string}) {
  const t = useTheme();
  return (
    <Pressable
      testID={testID}
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : 'header'}
      accessibilityLabel={onPress ? `${title}. Переименовать` : title}
      style={({pressed}) => ({minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, opacity: pressed ? 0.6 : 1})}>
      <Heading size={21} style={{flexShrink: 1}}>
        {title}
      </Heading>
      {onPress ? <Icon name="edit" size={18} color={t.muted} /> : null}
    </Pressable>
  );
}

/** Что известно об устройстве. Чего не знаем - не показываем; в списке (bare) связь уже видна в строке. */
function Facts({bare, here, device, stats, since, sinceWord}: {bare?: boolean; here: boolean; device?: string | null; stats?: KeyStats; since?: string | null; sinceWord: string}) {
  const month = stats ? stats.up_30d + stats.down_30d : 0;
  const place = here ? (device ? `Это устройство, ${device}` : 'Это устройство') : device;
  return (
    <>
      {place ? <Fact k="Где стоит" v={place} /> : null}
      {bare ? null : stats?.online ? <Fact k="Связь" v="Есть сейчас" good /> : stats?.last_seen_at ? <Fact k="Был на связи" v={sinceLabel(stats.last_seen_at)} /> : null}
      {month > 0 ? <Fact k="Трафик за 30 дней" v={formatBytes(month)} /> : null}
      {since ? <Fact k={sinceWord} v={dayLabel(since)} /> : null}
    </>
  );
}

function Main({children}: {children: ReactNode}) {
  return <View style={{marginTop: 14}}>{children}</View>;
}

function More({open, onPress, name}: {open: boolean; onPress: () => void; name: string}) {
  return <TextBtn title={open ? 'Свернуть' : 'Другие действия'} onPress={onPress} testID={`more-${name}`} />;
}

/** Мой ключ: в рамке всё о нём, одно главное действие (если оно есть) и остальные - под «Другими действиями». */
export function MyKeyPanel({bare, item, stats, here, busy, several, notice, onName, onShare, onRecall, onPay, onReissue, onPin, onDelete, onRevoke, onRestore, onChanged}: {
  /** В списке имя и карандаш уже стоят в строке. */
  bare?: boolean;
  item: MyKey;
  stats?: KeyStats;
  /** Этим ключом подключается само это приложение. */
  here: boolean;
  busy: string;
  several: boolean;
  notice?: ReactNode;
  onName: Act<MyKey>;
  onShare: Act<MyKey>;
  onRecall: (key: MyKey) => void;
  onPay: (key: MyKey) => void;
  onReissue: (key: MyKey) => void;
  onPin: Act<MyKey>;
  onDelete: Act<MyKey>;
  onRevoke: Act<MyKey>;
  onRestore: Act<MyKey>;
  onChanged: () => void;
}) {
  const [more, setMore] = useState(false);
  const title = keyTitle(item);
  const name = item.name;
  const token = useKeyToken({name, title, onChanged});
  const share = liveShare(item);
  const lent = share?.status === 'accepted';
  const paused = isPaused(item);
  const payable = !paused && (item.state === 'pending' || item.state === 'suspended');
  const usable = usableByOwner(item) && !lent;
  const off = !!busy;
  // ключ уже стоит на устройстве: поставить его на второе - значит сломать первое, поэтому красной кнопки нет
  const placed = here || !!stats?.online || !!stats?.last_seen_at;

  return (
    <Frame bare={bare} testID={`panel-${name}`}>
      {bare ? null : <Name title={title} onPress={onName ? () => onName(item) : undefined} testID={`label-${name}`} />}
      {notice}
      {lent ? <Fact k="Передан" v={share?.to_email ?? '—'} /> : null}
      {share && !lent ? <Fact k="Передаётся" v={share.to_email ?? (share.expires_at ? `до ${formatDate(share.expires_at)}` : 'ждём ответа')} /> : null}
      <Facts bare={bare} here={here && !lent} device={lent ? null : item.device} stats={stats} since={item.created_at} sinceWord="Создан" />
      {item.own_cell ? <Fact k="Сервер" v="Свой" /> : null}
      {token.message ? <Notice kind={token.message.kind} text={token.message.text} /> : null}

      {usable && !placed ? (
        <Main>
          <FangBtn loose title="Установить" onPress={token.open} busy={token.busy === 'link'} disabled={off || !!token.busy} testID={`key-link-${name}`} />
        </Main>
      ) : null}
      {lent ? (
        <Main>
          <FangBtn loose side title="Забрать ключ" onPress={() => onRecall(item)} busy={busy === `recall-${name}`} disabled={off} testID={`recall-${name}`} />
        </Main>
      ) : null}
      {paused && onRestore ? (
        <Main>
          <FangBtn loose title="Включить" onPress={() => onRestore(item)} busy={busy === `restore-${name}`} disabled={off} testID={`restore-${name}`} />
        </Main>
      ) : null}
      {payable ? (
        <Main>
          <FangBtn loose title="Оплатить" onPress={() => onPay(item)} disabled={off} testID={`pay-key-${name}`} />
        </Main>
      ) : null}

      {usable || onDelete ? <More open={more} onPress={() => setMore(v => !v)} name={name} /> : null}
      {more ? (
        <View style={{marginBottom: -7}}>
          {usable ? (
            <>
              {placed ? <Row title="Перенести на другое устройство" onPress={token.open} busy={token.busy === 'link'} disabled={off || !!token.busy} testID={`key-link-${name}`} /> : null}
              <KeyCellButton row name={name} title={title} />
              {onPin && several ? <Row title="Показывать первым" mark={!!item.pinned} onPress={() => onPin(item)} disabled={off} testID={`pin-${name}`} /> : null}
              {share ? (
                <Row title="Отменить передачу" onPress={() => onRecall(item)} busy={busy === `recall-${name}`} disabled={off} testID={`recall-${name}`} />
              ) : onShare ? (
                <Row title="Передать на другую почту" onPress={() => onShare(item)} disabled={off} testID={`share-${name}`} />
              ) : null}
              {item.own_cell ? null : <Row title="Заменить новым" note="Если ключ попал в чужие руки" onPress={() => onReissue(item)} disabled={off} testID={`replace-${name}`} />}
              {onRevoke ? <Row title="Отключить на время" onPress={() => onRevoke(item)} busy={busy === `revoke-${name}`} disabled={off} testID={`revoke-${name}`} /> : null}
            </>
          ) : null}
          {onDelete ? <Row danger title="Удалить" onPress={() => onDelete(item)} busy={busy === `delete-${name}`} disabled={off} testID={`delete-${name}`} /> : null}
        </View>
      ) : null}
      {token.sheet}
    </Frame>
  );
}

/** Ключ, который принадлежит другой почте, а работает у меня. */
export function ForeignKeyPanel({bare, item, stats, here, busy, notice, onName, onPin, onReturn}: {
  bare?: boolean;
  item: IncomingKey;
  stats?: KeyStats;
  here: boolean;
  busy: string;
  notice?: ReactNode;
  onName: Act<IncomingKey>;
  onPin: Act<IncomingKey>;
  onReturn: (key: IncomingKey) => void;
}) {
  const [more, setMore] = useState(false);
  const title = keyTitle(item);
  const name = item.name ?? '';
  const token = useKeyToken({name, title, shareId: item.id});
  const off = !!busy;
  const placed = here || !!stats?.online || !!stats?.last_seen_at;
  return (
    <Frame bare={bare} testID={`panel-in-${item.id}`}>
      {bare ? null : <Name title={title} onPress={onName ? () => onName(item) : undefined} testID={`label-in-${item.id}`} />}
      {notice}
      <Fact k="Владелец" v={item.owner_email} />
      <Facts bare={bare} here={here} device={item.device} stats={stats} since={item.accepted_at} sinceWord="Получен" />
      {token.message ? <Notice kind={token.message.kind} text={token.message.text} /> : null}
      {item.active && !placed ? (
        <Main>
          <FangBtn loose title="Установить" onPress={token.open} busy={token.busy === 'link'} disabled={off || !!token.busy} testID={`key-link-${name}`} />
        </Main>
      ) : null}
      <More open={more} onPress={() => setMore(v => !v)} name={`in-${item.id}`} />
      {more ? (
        <View style={{marginBottom: -7}}>
          {item.active ? (
            <>
              {placed ? <Row title="Перенести на другое устройство" onPress={token.open} busy={token.busy === 'link'} disabled={off || !!token.busy} testID={`key-link-${name}`} /> : null}
              <KeyCellButton row name={name} title={title} shareId={item.id} />
              {onPin ? <Row title="Показывать первым" mark={!!item.pinned} onPress={() => onPin(item)} disabled={off} testID={`pin-in-${item.id}`} /> : null}
            </>
          ) : null}
          <Row danger title="Вернуть владельцу" onPress={() => onReturn(item)} busy={busy === `return-${item.id}`} disabled={off} testID={`return-${item.id}`} />
        </View>
      ) : null}
      {token.sheet}
    </Frame>
  );
}
