import {useEffect, useRef, type ReactNode} from 'react';
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Circle, Defs, RadialGradient, Stop} from 'react-native-svg';

import {NETWORK_MESSAGE, TIMEOUT_MESSAGE} from './api';
import {useAuth} from './auth';
import {Icon, type IconName} from './icons';
import {NightBackdrop} from './night';
import {PHONE_WIDTH} from './PhoneColumn';
import {ThreadEnd} from './sky/Sky';
import {fontStyle, useTheme, type FontWeight} from './theme';
import type {Tone} from './format';

/** Первая буква заглавная: подписи в коде записаны строчными. Имена ключей и почту (латиница) не трогаем. */
function sentence(children: ReactNode): ReactNode {
  const up = (s: string) => (/^[а-яё]/.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  if (typeof children === 'string') {
    return up(children);
  }
  return Array.isArray(children) && typeof children[0] === 'string' ? [up(children[0]), ...children.slice(1)] : children;
}

/** Подпись над блоком или полем. */
export function Label({children, style}: {children: ReactNode; style?: StyleProp<ViewStyle>}) {
  const t = useTheme();
  return <Text style={[{color: t.muted, fontFamily: t.font.sans, fontSize: 15, lineHeight: 21}, style as object]}>{sentence(children)}</Text>;
}

/** Заголовок экрана или шторки. */
export function Heading({children, size = 30, style}: {children: ReactNode; size?: number; style?: object}) {
  const t = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={[{color: t.text, fontFamily: t.font.sans, fontSize: size, lineHeight: Math.round(size * 1.2), letterSpacing: -0.01 * size}, style]}>
      {children}
    </Text>
  );
}

export function Body({
  children,
  muted,
  mono,
  weight,
  style,
  selectable,
  testID,
}: {
  children: ReactNode;
  muted?: boolean;
  mono?: boolean;
  testID?: string;
  /** Жирность: 600 или 700. Задаётся здесь, а не через fontWeight в style (см. fontStyle в theme.ts). */
  weight?: Exclude<FontWeight, '400'>;
  style?: object;
  selectable?: boolean;
}) {
  const t = useTheme();
  return (
    <Text
      testID={testID}
      selectable={selectable}
      style={[{color: muted ? t.muted : t.text, ...fontStyle(t, mono ? 'mono' : 'sans', weight), fontSize: mono ? 14 : 15, lineHeight: mono ? 20 : 22}, style]}>
      {children}
    </Text>
  );
}

/** Узел на нити: светящаяся точка, с которой начинается блок. */
function Knot({color}: {color: string}) {
  return <View pointerEvents="none" style={{position: 'absolute', left: 0, top: -4, width: 7, height: 7, borderRadius: 4, backgroundColor: color}} />;
}

/** Блок: висит на нити с узлом слева. Цвет нити можно сменить через borderColor в style. */
export function Card({children, style}: {children: ReactNode; style?: StyleProp<ViewStyle>}) {
  const t = useTheme();
  const line = (StyleSheet.flatten(style)?.borderColor as string | undefined) ?? t.border;
  return (
    <View style={[{borderTopWidth: 1, paddingTop: 20, paddingBottom: 8}, style, {borderColor: line}]}>
      <Knot color={line === t.border ? t.goldLine : line} />
      {children}
    </View>
  );
}

/** Круглый узел со значком: залит кровью у главного действия, тёмный у остальных. */
export function Knob({size, main, children}: {size: number; main: boolean; children: ReactNode}) {
  const t = useTheme();
  const id = main ? 'knob-main' : 'knob-side';
  const inner = main ? (t.dark ? '#e0284a' : '#d02a4c') : t.dark ? '#3a3a45' : '#ffffff';
  const outer = main ? (t.dark ? '#7d1029' : '#9c1634') : t.dark ? '#16161b' : '#dedee6';
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: main ? t.signal : '#000000',
        shadowOpacity: main ? 0.5 : 0.2,
        shadowRadius: size / 3,
        shadowOffset: {width: 0, height: 0},
      }}>
      <Svg width={size} height={size} viewBox="0 0 100 100" style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <RadialGradient id={id} cx="50%" cy="38%" r="62%" fx="50%" fy="38%">
            <Stop offset="0" stopColor={inner} />
            <Stop offset="1" stopColor={outer} />
          </RadialGradient>
        </Defs>
        <Circle cx={50} cy={50} r={49} fill={`url(#${id})`} stroke={main ? '#ff8d86' : t.goldLine} strokeWidth={100 / size} />
      </Svg>
      <View>{children}</View>
    </View>
  );
}

/** Круг со значком у заголовка блока. */
export function IconBadge({name, tone = 'alt'}: {name: IconName; tone?: 'alt' | 'signal'}) {
  const t = useTheme();
  return (
    <Knob size={40} main={tone === 'signal'}>
      <Icon name={name} size={18} color={tone === 'signal' ? t.signalText : t.text} />
    </Knob>
  );
}

/**
 * Срок подписки: круглый узел с цифрой из точек, к которому от шара тянется нить, цена под ним. side - второстепенный выбор рядом с главным.
 */
export function NodeBtn({title, note, figure, unit, onPress, busy, disabled, side, size = 72, testID}: {
  title: string;
  note?: string;
  figure: string;
  unit?: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  side?: boolean;
  size?: number;
  testID?: string;
}) {
  const t = useTheme();
  const off = disabled || busy;
  const ink = side ? t.text : t.signalText;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[figure, unit, title, note].filter(Boolean).join(' ')}
      accessibilityState={{disabled: !!off, busy: !!busy}}
      onPress={off ? undefined : onPress}
      style={{alignItems: 'center', paddingHorizontal: 8, opacity: disabled && !busy ? 0.5 : 1}}>
      {({pressed}) => (
        <>
          <ThreadEnd style={{borderRadius: size, padding: 7, backgroundColor: `${side ? t.goldLine : t.signal}${pressed ? '40' : '22'}`, transform: [{scale: pressed ? 0.95 : 1}]}}>
            <Knob size={size} main={!side}>
              {busy ? (
                <ActivityIndicator color={ink} />
              ) : (
                <View style={{alignItems: 'center'}}>
                  <Text style={{color: ink, ...fontStyle(t, 'display', '700'), fontSize: size * 0.48, lineHeight: size * 0.5}}>{figure}</Text>
                  <Text style={{color: ink, fontFamily: t.font.sans, fontSize: 13, lineHeight: 16}}>{unit}</Text>
                </View>
              )}
            </Knob>
          </ThreadEnd>
          <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 17, lineHeight: 23, marginTop: 10, textAlign: 'center'}}>{title}</Text>
          {note ? <Text style={{color: t.muted, fontFamily: t.font.sans, fontSize: 14, lineHeight: 19, textAlign: 'center'}}>{note}</Text> : null}
        </>
      )}
    </Pressable>
  );
}

type BtnKind = 'primary' | 'ghost' | 'signal';

/** Действие в списке: узел и название в строку. Малое - точка вместо узла. */
export function Btn({
  title,
  onPress,
  kind = 'primary',
  busy,
  disabled,
  testID,
  small,
  half,
  icon = 'arrow',
}: {
  title: string;
  onPress: () => void;
  kind?: BtnKind;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
  small?: boolean;
  /** Половина строки: действия встают в две ровные колонки. */
  half?: boolean;
  icon?: IconName;
}) {
  const t = useTheme();
  const main = kind !== 'ghost';
  const off = disabled || busy;
  const shown = title.charAt(0).toUpperCase() + title.slice(1);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{disabled: !!off, busy: !!busy}}
      onPress={off ? undefined : onPress}
      style={({pressed}) => ({
        width: half ? '48.5%' : undefined,
        minHeight: small ? 44 : 56,
        paddingRight: small && !half ? 10 : 0,
        alignItems: 'center',
        flexDirection: 'row',
        gap: small ? 10 : 14,
        opacity: busy ? 0.9 : disabled ? 0.45 : pressed ? 0.65 : 1,
      })}>
      {small ? (
        busy ? (
          <ActivityIndicator size="small" color={t.signalSoft} />
        ) : (
          <View style={{width: 9, height: 9, borderRadius: 5, borderWidth: 1, borderColor: main ? t.signal : t.goldLine, backgroundColor: main ? t.signal : 'transparent'}} />
        )
      ) : (
        <Knob size={44} main={main}>
          {busy ? <ActivityIndicator color={main ? t.signalText : t.text} /> : <Icon name={icon} size={18} color={main ? t.signalText : t.text} />}
        </Knob>
      )}
      <Text style={{color: t.text, ...fontStyle(t, 'sans', main ? '600' : '400'), fontSize: small ? 15 : 16, lineHeight: 21, flexShrink: 1}}>{shown}</Text>
    </Pressable>
  );
}

/** Тихое действие словом: «Другой скриншот», «Отправить ещё раз». */
export function TextBtn({title, onPress, disabled, testID, icon}: {title: string; onPress: () => void; disabled?: boolean; testID?: string; icon?: IconName}) {
  const t = useTheme();
  const color = disabled ? t.muted : t.text;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{disabled: !!disabled}}
      onPress={disabled ? undefined : onPress}
      style={({pressed}) => ({minHeight: 48, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: pressed ? 0.6 : 1})}>
      <Text numberOfLines={1} style={{color, fontFamily: t.font.sans, fontSize: 16, flexShrink: 1}}>{title}</Text>
      {icon ? <Icon name={icon} size={17} color={t.muted} /> : null}
    </Pressable>
  );
}

/** Строка списка: название, пояснение и стрелка. mark - выбор из нескольких: вместо стрелки галочка у выбранного. */
export function Row({title, note, value, mark, danger, onPress, busy, disabled, testID}: {
  title: string;
  note?: string;
  value?: string;
  mark?: boolean;
  /** Необратимое: название красным. */
  danger?: boolean;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const t = useTheme();
  const off = disabled || busy;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[title, note, value].filter(Boolean).join('. ')}
      accessibilityState={{disabled: !!off, busy: !!busy, selected: mark}}
      onPress={off ? undefined : onPress}
      style={({pressed}) => ({
        minHeight: 58,
        paddingVertical: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderBottomWidth: 1,
        borderBottomColor: t.border,
        opacity: disabled && !busy ? 0.45 : pressed ? 0.6 : 1,
      })}>
      <View style={{flex: 1}}>
        <Text style={{color: danger ? t.signalSoft : t.text, fontFamily: t.font.sans, fontSize: 17, lineHeight: 23}}>{title}</Text>
        {note ? <Text style={{color: t.muted, fontFamily: t.font.sans, fontSize: 14, lineHeight: 19}}>{sentence(note)}</Text> : null}
      </View>
      {value ? (
        <Text numberOfLines={1} style={{color: t.muted, fontFamily: t.font.sans, fontSize: 15, flexShrink: 1, maxWidth: '60%'}}>
          {value}
        </Text>
      ) : null}
      {busy ? <ActivityIndicator size="small" color={t.signalSoft} /> : mark ? <Icon name="check" size={20} color={t.signalSoft} /> : mark === undefined && !value ? <Icon name="next" size={18} color={t.muted} /> : null}
    </Pressable>
  );
}

export function Field({
  label,
  value,
  onChangeText,
  testID,
  ...rest
}: {label?: string; value: string; onChangeText: (v: string) => void; testID?: string} & Omit<TextInputProps, 'value' | 'onChangeText'>) {
  const t = useTheme();
  return (
    <View style={{gap: 2}}>
      {label ? <Label>{label}</Label> : null}
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={t.muted}
        {...rest}
        style={[
          {
            color: t.text,
            borderColor: t.goldLine,
            borderBottomWidth: 1,
            paddingHorizontal: 0,
            paddingVertical: 10,
            minHeight: 48,
            fontSize: 18,
            fontFamily: t.font.sans,
          },
          rest.style,
        ]}
      />
    </View>
  );
}

/** Состояние: точка и слово. */
export function Pill({text, tone = 'muted'}: {text: string; tone?: Tone}) {
  const t = useTheme();
  const color = tone === 'ok' ? t.ok : tone === 'signal' ? t.signalSoft : t.muted;
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'flex-start', minHeight: 24}}>
      <View style={{width: 6, height: 6, borderRadius: 3, backgroundColor: color}} />
      <Text style={{color, fontFamily: t.font.sans, fontSize: 14, lineHeight: 19}}>{text}</Text>
    </View>
  );
}

export function Notice({kind, text}: {kind: 'error' | 'info'; text: string}) {
  const t = useTheme();
  const bad = kind === 'error';
  return (
    <View accessibilityRole={bad ? 'alert' : undefined} style={{flexDirection: 'row', gap: 12, borderLeftWidth: 2, borderLeftColor: bad ? t.signal : t.goldLine, paddingLeft: 14, paddingVertical: 4}}>
      <Text style={{color: bad ? t.signalSoft : t.text, fontFamily: t.font.sans, fontSize: 15, lineHeight: 21, flex: 1}}>{text}</Text>
    </View>
  );
}

/**
 * Ошибка загрузки на экране. О пропавшей связи уже говорит плашка «нет сети»,
 * поэтому такое же сообщение второй раз не показывается.
 */
export function ErrorNote({text}: {text: string}) {
  const {link} = useAuth();
  if (link !== 'ok' && (text === NETWORK_MESSAGE || text === TIMEOUT_MESSAGE)) {
    return null;
  }
  return <Notice kind="error" text={text} />;
}

/** Выбор из нескольких: слова на одной нити, под выбранным горит точка. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: {value: T; label: string}[];
  value: T;
  onChange: (v: T) => void;
}) {
  const t = useTheme();
  return (
    <View accessibilityRole="tablist" style={{flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: t.border}}>
      {options.map(o => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{selected: on}}
            onPress={() => onChange(o.value)}
            style={{flexGrow: 1, flexShrink: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4}}>
            <Text numberOfLines={1} style={{color: on ? t.text : t.muted, fontFamily: t.font.sans, fontSize: 15}}>
              {sentence(o.label)}
            </Text>
            {on ? <View style={{position: 'absolute', bottom: -4, width: 7, height: 7, borderRadius: 4, backgroundColor: t.signal, shadowColor: t.signal, shadowOpacity: 1, shadowRadius: 8, shadowOffset: {width: 0, height: 0}}} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** Выключатель: узел едет по нити и загорается. */
export function Toggle({
  value,
  onValueChange,
  label,
  disabled,
  testID,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{checked: value, disabled: !!disabled}}
      onPress={disabled ? undefined : () => onValueChange(!value)}
      style={{minHeight: 44, minWidth: 48, justifyContent: 'center', opacity: disabled ? 0.45 : 1}}>
      <View style={{width: 48, height: 24, justifyContent: 'center', alignItems: value ? 'flex-end' : 'flex-start'}}>
        <View style={{position: 'absolute', left: 4, right: 4, height: 2, borderRadius: 1, backgroundColor: value ? t.signal : t.goldLine}} />
        <View
          style={{
            width: 22,
            height: 22,
            borderRadius: 11,
            borderWidth: 1,
            borderColor: value ? '#ff8d86' : t.goldLine,
            backgroundColor: value ? t.signal : t.surfaceAlt,
            shadowColor: t.signal,
            shadowOpacity: value ? 0.9 : 0,
            shadowRadius: 10,
            shadowOffset: {width: 0, height: 0},
          }}
        />
      </View>
    </Pressable>
  );
}

export function Empty({text}: {text: string}) {
  return (
    <View style={{paddingVertical: 20, alignItems: 'center'}}>
      <Body muted>{text}</Body>
    </View>
  );
}

export function KV({k, v, mono}: {k: string; v: string; mono?: boolean}) {
  return (
    <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 4}}>
      <Body muted>{sentence(k)}</Body>
      <Body mono={mono} style={{flexShrink: 1, textAlign: 'right'}}>
        {v}
      </Body>
    </View>
  );
}

/** Дата посреди списка, как в мессенджерах: тонкая черта, по центру маленькая дата. */
export function DayDivider({label, testID}: {label: string; testID?: string}) {
  const t = useTheme();
  return (
    <View testID={testID} style={{flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4}}>
      <View style={{flex: 1, height: 1, backgroundColor: t.border}} />
      <Text style={{color: t.muted, fontFamily: t.font.sans, fontSize: 13}}>{label}</Text>
      <View style={{flex: 1, height: 1, backgroundColor: t.border}} />
    </View>
  );
}

/**
 * Экран со своей прокруткой, отступом под вырез и вытягиванием для обновления.
 * Сверху название экрана; без title - сразу содержимое (раздел и так подписан в нижнем меню). back - экран внутри раздела: слева стрелка, системная «назад» ведёт туда же.
 */
export function Page({
  title,
  right,
  back,
  children,
  refreshing,
  onRefresh,
}: {
  title?: string;
  right?: ReactNode;
  back?: () => void;
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const goBack = useRef(back);
  goBack.current = back;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      goBack.current?.();
      return !!goBack.current;
    });
    return () => sub.remove();
  }, []);
  return (
    <View style={{flex: 1, backgroundColor: t.bg, paddingTop: insets.top}}>
      <NightBackdrop />
      <ScrollView
        contentContainerStyle={styles.pageBody}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={t.muted} /> : undefined}>
        {title ? <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, minHeight: 72, marginBottom: 20}}>
          {back ? (
            <View style={{flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: -14}}>
              <Pressable testID="page-back" onPress={back} accessibilityRole="button" accessibilityLabel="Назад" style={({pressed}) => ({width: 44, height: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1})}>
                <Icon name="back" size={24} color={t.text} />
              </Pressable>
              <Heading size={26} style={{flexShrink: 1}}>{title}</Heading>
            </View>
          ) : (
            <Heading>{title}</Heading>
          )}
          {right}
        </View> : <View style={{height: 28}} />}
        <View style={{gap: 28}}>{children}</View>
      </ScrollView>
    </View>
  );
}

export function Sheet({
  visible,
  onClose,
  onBack,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  /** Окно из двух шагов: стрелка назад перед заголовком; кнопка «назад» телефона делает то же. */
  onBack?: () => void;
  title: string;
  children: ReactNode;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onBack ?? onClose}>
      <KeyboardAvoidingView behavior="padding" style={{flex: 1}}>
        <Pressable style={{flex: 1, backgroundColor: t.backdrop}} onPress={onClose} />
        <View
          style={{
            backgroundColor: t.dark ? '#111115' : t.bg,
            borderTopWidth: 1,
            borderColor: t.goldLine,
            maxHeight: '88%',
            paddingBottom: insets.bottom + 12,
            // на планшете окно шириной с приложение, а не на весь экран
            width: '100%',
            maxWidth: PHONE_WIDTH,
            alignSelf: 'center',
          }}>
          <View style={styles.sheetHead}>
            {onBack ? (
              <Pressable onPress={onBack} testID="sheet-back" accessibilityRole="button" accessibilityLabel="назад" style={{width: 48, height: 48, marginLeft: -16, alignItems: 'center', justifyContent: 'center'}}>
                <Icon name="back" size={22} color={t.text} />
              </Pressable>
            ) : null}
            <Heading size={23} style={{flexShrink: 1, flexGrow: 1}}>{title}</Heading>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="закрыть" style={{width: 48, height: 48, marginRight: -12, alignItems: 'center', justifyContent: 'center'}}>
              <Icon name="close" size={22} color={t.muted} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pageBody: {
    paddingHorizontal: 24,
    paddingBottom: 40,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 14,
    paddingBottom: 8,
  },
  sheetBody: {
    paddingHorizontal: 24,
    paddingBottom: 12,
    gap: 16,
  },
});
