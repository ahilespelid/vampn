import {Pressable, Text} from 'react-native';

import {ThreadEnd, type ThreadTone} from '../sky/Sky';
import {fontStyle, useTheme} from '../theme';
import {DeviceArt} from './DeviceArt';
import {Pointer} from './Frame';
import type {DeviceKind, DeviceLook} from './model';

const TONE: Record<DeviceLook, ThreadTone> = {on: 'on', idle: 'still', off: 'cut', lent: 'still', busy: 'busy', free: 'free'};

/** Одно место: устройство на нити, под ним чьё оно и на связи ли. tag - нить от шара (нет - без нити). */
export function DeviceTile({kind, look, title, text, gift, wide, chosen, tag, onPress, disabled, testID}: {
  kind: DeviceKind;
  look: DeviceLook;
  title: string;
  text?: string;
  gift?: boolean;
  /** Сколько плашек в ряду. */
  wide?: number;
  chosen?: boolean;
  tag?: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const t = useTheme();
  const small = (wide ?? 3) > 3;
  const art = <DeviceArt kind={kind} look={look} gift={gift} chosen={chosen} />;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[title, text].filter(Boolean).join(', ')}
      accessibilityState={{selected: !!chosen, disabled: !!disabled}}
      onPress={disabled ? undefined : onPress}
      style={({pressed}) => ({width: `${100 / Math.max(3, wide ?? 3)}%` as const, alignItems: 'center', paddingHorizontal: 1, paddingBottom: 14, opacity: pressed ? 0.7 : 1})}>
      {tag ? (
        <ThreadEnd tag={tag} tone={TONE[look]}>
          {art}
        </ThreadEnd>
      ) : (
        art
      )}
      <Text numberOfLines={2} style={{color: chosen ? t.text : t.muted, ...fontStyle(t, 'sans', chosen ? '600' : '400'), fontSize: small ? 14 : 15, lineHeight: 19, textAlign: 'center'}}>
        {title}
      </Text>
      {text ? (
        <Text style={{color: look === 'on' ? t.live : look === 'off' ? t.signalSoft : t.muted, fontFamily: t.font.sans, fontSize: small ? 12 : 13, lineHeight: 18, textAlign: 'center'}}>{text.charAt(0).toUpperCase() + text.slice(1)}</Text>
      ) : null}
      {chosen ? <Pointer /> : null}
    </Pressable>
  );
}
