import type {ReactNode} from 'react';
import {ActivityIndicator, Pressable, Text, View} from 'react-native';

import type {IncomingKey, MyKey} from '../api';
import {isPaused, keyTitle, placeLabel, usableByOwner} from '../keysModel';
import {fontStyle, useTheme} from '../theme';
import {ToyIcon} from '../ToyIcon';
import {Fact, Frame} from './Frame';
import {liveShare} from './model';
import {Way} from './Way';

type Act<T> = ((key: T) => void) | undefined;
/** Как передать ключ: QR-код, скопировать, на почту. */
export type ShareWay = 'qr' | 'copy' | 'mail';

/** Три способа передать стоят в ряд слева, урна справа. */
const WAY = {flexGrow: 1, flexShrink: 1, flexBasis: 'auto' as const, maxWidth: 88};

const HIT = {top: 6, bottom: 6, left: 2, right: 2};

/** Урна в углу окошка. */
function Trash({label, onPress, busy, disabled, testID}: {label: string; onPress: () => void; busy?: boolean; disabled?: boolean; testID: string}) {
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
      style={({pressed}) => ({width: 36, height: 36, alignItems: 'center', justifyContent: 'center', opacity: pressed || (disabled && !busy) ? 0.5 : 1})}>
      {busy ? <ActivityIndicator size="small" color={t.text} /> : <ToyIcon name="trash" size={24} />}
    </Pressable>
  );
}

/** На каком устройстве стоит ключ. */
function Where({text}: {text: string}) {
  const t = useTheme();
  return <Text numberOfLines={1} style={{color: t.muted, fontFamily: t.font.sans, fontSize: 14, lineHeight: 20}}>{text}</Text>;
}

/** Плашка бесплатного ключа: мелко, что это пробная версия и сколько ей осталось. */
function Trial({left}: {left: string}) {
  const t = useTheme();
  return (
    <View testID="key-trial" accessible style={{borderRadius: 6, backgroundColor: t.surfaceAlt, paddingHorizontal: 6, paddingVertical: 2, alignItems: 'center'}}>
      <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 10, lineHeight: 13}}>Пробная версия</Text>
      <Text style={{color: t.muted, fontFamily: t.font.sans, fontSize: 10, lineHeight: 13}}>{left}</Text>
    </View>
  );
}

/** Верх окошка: имя с карандашом (в списке оно уже в строке) и урна. */
function Top({title, onName, nameID, children, tool}: {title: string | null; onName?: () => void; nameID: string; children?: ReactNode; tool: ReactNode}) {
  const t = useTheme();
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
      <View style={{flex: 1}}>
        {title === null ? null : (
          <Pressable
            testID={nameID}
            disabled={!onName}
            onPress={onName}
            hitSlop={HIT}
            accessibilityRole={onName ? 'button' : 'header'}
            accessibilityLabel={onName ? `${title}. Переименовать` : title}
            style={({pressed}) => ({flexDirection: 'row', alignItems: 'center', gap: 8, opacity: pressed ? 0.6 : 1})}>
            <Text numberOfLines={1} style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 17, lineHeight: 24, flexShrink: 1}}>{title}</Text>
            {onName ? <ToyIcon name="edit" size={18} /> : null}
          </Pressable>
        )}
        {children}
      </View>
      {tool}
    </View>
  );
}

/** Одна строка: что с ключом и одно действие справа. */
function KeyLine({text, action, onPress, busy, disabled, testID}: {text: string; action: string; onPress: () => void; busy?: boolean; disabled?: boolean; testID: string}) {
  const t = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${action}. ${text}`}
      accessibilityState={{disabled: !!disabled, busy: !!busy}}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => ({minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, borderRadius: 12, backgroundColor: t.surfaceAlt, opacity: disabled && !busy ? 0.5 : pressed ? 0.7 : 1})}>
      <Text numberOfLines={1} style={{flex: 1, color: t.muted, fontFamily: t.font.sans, fontSize: 14, lineHeight: 20}}>{text}</Text>
      {busy ? <ActivityIndicator size="small" color={t.text} /> : null}
      <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 14, lineHeight: 20}}>{action}</Text>
    </Pressable>
  );
}

/** Мой ключ: передать (QR-код, скопировать, почта) или удалить. Больше здесь ничего нет. */
export function MyKeyPanel({bare, item, trial, used, busy, copied, notice, onName, onShare, onRecall, onPay, onDelete, onRestore}: {
  /** В списке имя и карандаш уже стоят в строке. */
  bare?: boolean;
  item: MyKey;
  /** Сколько осталось пробной версии; пусто - ключ не пробный. */
  trial?: string;
  /** Сколько прошло через ключ за месяц («За месяц 1,2 ГБ»); пусто - не показываем. */
  used?: string;
  busy: string;
  /** Ключ только что скопирован. */
  copied: boolean;
  notice?: ReactNode;
  onName: Act<MyKey>;
  onShare: ((key: MyKey, way: ShareWay) => void) | undefined;
  onRecall: (key: MyKey) => void;
  onPay: (key: MyKey) => void;
  onDelete: Act<MyKey>;
  onRestore: Act<MyKey>;
}) {
  const title = keyTitle(item);
  const name = item.name;
  const share = liveShare(item);
  const lent = share?.status === 'accepted';
  const paused = isPaused(item);
  const payable = !paused && !item.on_pause && (item.state === 'pending' || item.state === 'suspended');
  // ключ, который уже стоит на устройстве, другому не вписать: для другого нужен новый
  const place = lent ? '' : placeLabel(item);
  const ways = usableByOwner(item) && !lent && !place && !!onShare;
  const off = !!busy;
  const trash = onDelete ? <Trash label={`Удалить ключ ${title}`} onPress={() => onDelete(item)} busy={busy === `delete-${name}`} disabled={off} testID={`delete-${name}`} /> : null;

  return (
    <Frame testID={`panel-${name}`}>
      {bare && ways ? null : <Top title={bare ? null : title} onName={onName ? () => onName(item) : undefined} nameID={`label-${name}`} tool={trial ? <>
        <Trial left={trial} />
        {trash}
      </> : trash}>{place ? <Where text={place} /> : null}</Top>}
      {notice}
      {used ? <Where text={used} /> : null}
      {ways ? (
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
          <Way style={WAY} icon="qr" title="QR-код" label={`QR-код ключа ${title}`} onPress={() => onShare(item, 'qr')} disabled={off} testID={`qr-${name}`} />
          <Way style={WAY} icon={copied ? 'done' : 'copy'} title={copied ? 'Готово' : 'Скопировать'} label={copied ? 'Ключ скопирован' : `Скопировать ключ ${title}`} onPress={() => onShare(item, 'copy')} busy={busy === `copy-${name}`} disabled={off} testID={`share-${name}`} />
          <Way style={WAY} icon="mail" title="Почта" label={`Передать ключ ${title} по почте`} onPress={() => onShare(item, 'mail')} disabled={off} testID={`mail-${name}`} />
          {bare ? <View style={{marginLeft: 'auto'}}>{trash}</View> : null}
        </View>
      ) : null}
      {lent ? <KeyLine text={share?.to_email ?? 'У получателя'} action="Забрать" onPress={() => onRecall(item)} busy={busy === `recall-${name}`} disabled={off} testID={`recall-${name}`} /> : null}
      {paused && onRestore ? <KeyLine text="Ключ отключён" action="Включить" onPress={() => onRestore(item)} busy={busy === `restore-${name}`} disabled={off} testID={`restore-${name}`} /> : null}
      {payable ? <KeyLine text="Ключ ждёт оплаты" action="Оплатить" onPress={() => onPay(item)} disabled={off} testID={`pay-key-${name}`} /> : null}
    </Frame>
  );
}

/** Ключ, который принадлежит другой почте, а работает у меня: урна возвращает его владельцу. */
export function ForeignKeyPanel({bare, item, busy, notice, onName, onReturn}: {
  bare?: boolean;
  item: IncomingKey;
  busy: string;
  notice?: ReactNode;
  onName: Act<IncomingKey>;
  onReturn: (key: IncomingKey) => void;
}) {
  const title = keyTitle(item);
  return (
    <Frame testID={`panel-in-${item.id}`}>
      <Top
        title={bare ? null : title}
        onName={onName ? () => onName(item) : undefined}
        nameID={`label-in-${item.id}`}
        tool={<Trash label={`Вернуть ключ ${title} владельцу`} onPress={() => onReturn(item)} busy={busy === `return-${item.id}`} disabled={!!busy} testID={`return-${item.id}`} />}>
        <Fact k="От" v={item.owner_email} />
        {placeLabel(item) ? <Where text={placeLabel(item)} /> : null}
      </Top>
      {notice}
    </Frame>
  );
}
