import {ActivityIndicator, Pressable, Text, View, type StyleProp, type ViewStyle} from 'react-native';

import {useTheme} from '../theme';
import {ToyIcon, type ToyName} from '../ToyIcon';

/** Небольшая кнопка: значок и слово под ним. */
export function Way({icon, title, label, onPress, busy, disabled, testID, style}: {
  icon: ToyName;
  title: string;
  /** Чем действие кончится, для чтения вслух. */
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  testID: string;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{disabled: !!disabled, busy: !!busy}}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [
        {height: 46, alignItems: 'center', justifyContent: 'center', gap: 2, paddingHorizontal: 4, borderRadius: 10, backgroundColor: t.surfaceAlt, opacity: disabled && !busy ? 0.5 : pressed ? 0.7 : 1},
        style,
      ]}>
      <View style={{height: 18, justifyContent: 'center'}}>{busy ? <ActivityIndicator size="small" color={t.text} /> : <ToyIcon name={icon} size={17} />}</View>
      <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.15} style={{color: t.text, fontFamily: t.font.sans, fontSize: 12, lineHeight: 16}}>{title}</Text>
    </Pressable>
  );
}
