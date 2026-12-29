import type {ReactNode} from 'react';
import {useWindowDimensions, View} from 'react-native';

import {useTheme} from './theme';

/** Ширина приложения на планшете: как у большого телефона. На компьютере окно и так 500 точек. */
export const PHONE_WIDTH = 480;

/**
 * Приложение всегда как на телефоне: на широком экране (планшет) - колонка шириной с телефон по центру, по бокам тёмные поля.
 * Шар и крылан рисуются только в колонке, поэтому слабому планшету легче. На телефоне ничего не меняется.
 */
export function PhoneColumn({children}: {children: ReactNode}) {
  const t = useTheme();
  const {width} = useWindowDimensions();
  if (width <= PHONE_WIDTH + 40) {
    return <>{children}</>;
  }
  return (
    <View style={{flex: 1, alignItems: 'center', backgroundColor: t.dark ? '#050506' : '#d8d8dd'}}>
      <View style={{flex: 1, width: PHONE_WIDTH, overflow: 'hidden', backgroundColor: t.bg}}>{children}</View>
    </View>
  );
}
