import {useState, type ReactNode} from 'react';
import {ActivityIndicator, Pressable, Text, View} from 'react-native';

import type {IncomingKey, KeyStats, MyKey} from '../api';
import {dayLabel, formatBytes, pasteUntil} from '../format';
import {useKeyToken} from '../KeyActions';
import {KeyCellButton} from '../KeyCellSheet';
import {isPaused, keyTitle, usableByOwner} from '../keysModel';
import {fontStyle, useTheme} from '../theme';
import {ToyIcon, type ToyName} from '../ToyIcon';
import {Body, Notice, Row} from '../ui';
import {Fact, Frame} from './Frame';
import {liveShare, sinceLabel} from './model';

type Act<T> = ((key: T) => void) | undefined;

const HIT = {top: 6, bottom: 6, left: 2, right: 2};

/** Кнопка-значок в углу окошка. */
function Tool({label, onPress, busy, disabled, testID, children}: {label: string; onPress: () => void; busy?: boolean; disabled?: boolean; testID: string; children: ReactNode}) {
  const t = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{disabled: !!disabled, busy: !!busy}}
      disabled={disabled}
      onPress={onPress}
      hitSlop={HIT}
      style={({pressed}) => ({width: 36, height: 32, alignItems: 'center', justifyContent: 'center', opacity: pressed || (disabled && !busy) ? 0.5 : 1})}>
      {busy ? <ActivityIndicator size="small" color={t.text} /> : children}
    </Pressable>
  );
}

/** Верх окошка: слева имя (в списке оно уже в строке) и сведения, справа значки. */
function Top({title, onName, nameID, facts, tools}: {title: string | null; onName?: () => void; nameID: string; facts: ReactNode; tools: ReactNode}) {
  const t = useTheme();
  return (
    <View style={{flexDirection: 'row', alignItems: 'flex-start', gap: 8}}>
      <View style={{flex: 1, paddingTop: 3}}>
        {title === null ? null : (
          <Pressable
            testID={nameID}
            disabled={!onName}
            onPress={onName}
            hitSlop={HIT}
            accessibilityRole={onName ? 'button' : 'header'}
            accessibilityLabel={onName ? `${title}. Переименовать` : title}
            style={({pressed}) => ({flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2, opacity: pressed ? 0.6 : 1})}>
            <Text numberOfLines={1} style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 17, lineHeight: 24, flexShrink: 1}}>{title}</Text>
            {onName ? <ToyIcon name="edit" size={18} /> : null}
          </Pressable>
        )}
        {facts}
      </View>
      <View style={{flexDirection: 'row'}}>{tools}</View>
    </View>
  );
}

/** Строка ключа: слева сам ключ или что с ним, справа одно действие. */
function KeyLine({text, action, label, icon, onPress, busy, disabled, testID}: {text: string; action: string; /** Чем действие кончится, для чтения вслух. */ label?: string; icon?: ToyName; onPress: () => void; busy?: boolean; disabled?: boolean; testID: string}) {
  const t = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label ?? action}
      accessibilityState={{disabled: !!disabled, busy: !!busy}}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => ({minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 12, paddingRight: 12, borderRadius: 12, backgroundColor: t.surfaceAlt, opacity: disabled && !busy ? 0.5 : pressed ? 0.7 : 1})}>
      <Text numberOfLines={1} style={{flex: 1, color: t.muted, fontFamily: t.font.sans, fontSize: 14, lineHeight: 20}}>{text}</Text>
      {busy ? <ActivityIndicator size="small" color={t.text} /> : icon ? <ToyIcon name={icon} size={20} /> : null}
      <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 14, lineHeight: 20}}>{action}</Text>
    </Pressable>
  );
}

function More({open, onPress, name}: {open: boolean; onPress: () => void; name: string}) {
  const t = useTheme();
  return (
    <Tool label={open ? 'Свернуть' : 'Другие действия'} onPress={onPress} testID={`more-${name}`}>
      <View style={{flexDirection: 'row', gap: 4}}>
        {[0, 1, 2].map(i => (
          <View key={i} style={{width: 5, height: 5, borderRadius: 3, backgroundColor: open ? t.text : t.muted}} />
        ))}
      </View>
    </Tool>
  );
}

/** Подробности под «Другими действиями»: чего не знаем - не показываем. */
function Details({stats}: {stats?: KeyStats}) {
  const month = stats ? stats.up_30d + stats.down_30d : 0;
  return (
    <>
      {stats?.last_seen_at && !stats.online ? <Fact k="Был на связи" v={sinceLabel(stats.last_seen_at)} /> : null}
      {month > 0 ? <Fact k="Трафик за 30 дней" v={formatBytes(month)} /> : null}
    </>
  );
}

const placeOf = (here: boolean, device?: string | null) => (here ? (device ? `это устройство, ${device}` : 'это устройство') : device);

/** Мой ключ, коротко: у кого он, когда создан, сам ключ с «Скопировать», урна. Остальное - под тремя точками. */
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
  const place = lent ? null : placeOf(here, item.device);

  return (
    <Frame testID={`panel-${name}`}>
      <Top
        title={bare ? null : title}
        onName={onName ? () => onName(item) : undefined}
        nameID={`label-${name}`}
        facts={
          <>
            {lent ? <Fact k="Кому передан:" v={share?.to_email ?? '—'} /> : null}
            {share && !lent ? share.expires_at && !share.to_email ? <Body muted style={{fontSize: 14, lineHeight: 20}}>{pasteUntil(share.expires_at)}</Body> : <Fact k="Передаётся:" v={share.to_email ?? 'ждём ответа'} /> : null}
            {place ? <Fact k="Где стоит:" v={place} /> : null}
            {item.created_at ? <Fact k="Создан:" v={dayLabel(item.created_at)} /> : null}
          </>
        }
        tools={
          <>
            {usable ? <More open={more} onPress={() => setMore(v => !v)} name={name} /> : null}
            {onDelete ? (
              <Tool label={`Удалить ключ ${title}`} onPress={() => onDelete(item)} busy={busy === `delete-${name}`} disabled={off} testID={`delete-${name}`}>
                <ToyIcon name="trash" size={24} />
              </Tool>
            ) : null}
          </>
        }
      />
      {notice}
      {token.message ? <Notice kind={token.message.kind} text={token.message.text} /> : null}

      {usable && onShare ? <KeyLine text="vampn://••••••••••••" action="Скопировать" label="Скопировать ключ для другого устройства" icon="copy" onPress={() => onShare(item)} disabled={off} testID={`share-${name}`} /> : null}
      {lent ? <KeyLine text="Ключ у получателя" action="Забрать" onPress={() => onRecall(item)} busy={busy === `recall-${name}`} disabled={off} testID={`recall-${name}`} /> : null}
      {paused && onRestore ? <KeyLine text="Ключ отключён" action="Включить" onPress={() => onRestore(item)} busy={busy === `restore-${name}`} disabled={off} testID={`restore-${name}`} /> : null}
      {payable ? <KeyLine text="Ключ ждёт оплаты" action="Оплатить" onPress={() => onPay(item)} disabled={off} testID={`pay-key-${name}`} /> : null}

      {more && usable ? (
        <View style={{marginBottom: -10}}>
          <Details stats={stats} />
          {item.own_cell ? <Fact k="Сервер:" v="свой" /> : null}
          <KeyCellButton row name={name} title={title} />
          {onPin && several ? <Row title="Показывать первым" mark={!!item.pinned} onPress={() => onPin(item)} disabled={off} testID={`pin-${name}`} /> : null}
          {share ? <Row title="Отменить передачу" onPress={() => onRecall(item)} busy={busy === `recall-${name}`} disabled={off} testID={`recall-${name}`} /> : null}
          {item.own_cell ? null : <Row title="Заменить новым" note="Если ключ попал в чужие руки" onPress={() => onReissue(item)} disabled={off} testID={`replace-${name}`} />}
          <Row title="Сохранить файлом" note="Для роутера или телевизора" onPress={token.save} busy={token.busy === 'link'} disabled={off || !!token.busy} testID={`key-link-${name}`} />
          {onRevoke ? <Row title="Отключить на время" onPress={() => onRevoke(item)} busy={busy === `revoke-${name}`} disabled={off} testID={`revoke-${name}`} /> : null}
        </View>
      ) : null}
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
  const place = placeOf(here, item.device);
  const off = !!busy;
  return (
    <Frame testID={`panel-in-${item.id}`}>
      <Top
        title={bare ? null : title}
        onName={onName ? () => onName(item) : undefined}
        nameID={`label-in-${item.id}`}
        facts={
          <>
            <Fact k="Владелец:" v={item.owner_email} />
            {place ? <Fact k="Где стоит:" v={place} /> : null}
            {item.accepted_at ? <Fact k="Получен:" v={dayLabel(item.accepted_at)} /> : null}
          </>
        }
        tools={<More open={more} onPress={() => setMore(v => !v)} name={`in-${item.id}`} />}
      />
      {notice}
      {token.message ? <Notice kind={token.message.kind} text={token.message.text} /> : null}
      {more ? (
        <View style={{marginBottom: -10}}>
          <Details stats={stats} />
          {item.active ? (
            <>
              <KeyCellButton row name={name} title={title} shareId={item.id} />
              {onPin ? <Row title="Показывать первым" mark={!!item.pinned} onPress={() => onPin(item)} disabled={off} testID={`pin-in-${item.id}`} /> : null}
              <Row title="Сохранить файлом" note="Для роутера или телевизора" onPress={token.save} busy={token.busy === 'link'} disabled={off || !!token.busy} testID={`key-link-${name}`} />
            </>
          ) : null}
          <Row danger title="Вернуть владельцу" onPress={() => onReturn(item)} busy={busy === `return-${item.id}`} disabled={off} testID={`return-${item.id}`} />
        </View>
      ) : null}
    </Frame>
  );
}
