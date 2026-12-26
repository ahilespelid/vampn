import {useEffect, useState} from 'react';
import {Pressable, Text} from 'react-native';

import {getNativeVampnDesktop} from '../specs/NativeVampnDesktop';
import {Icon} from './icons';
import {fontStyle, useTheme} from './theme';

/** Новая версия программы: version - какая, progress - сколько скачано (null - не качается). */
export type UpdateOffer = {version: string; progress: number | null};

const LOOK_EVERY_MS = 2000;

/** Квадратик со стрелкой внизу главного экрана: вышла новая версия программы. Только на компьютере. */
export function DesktopUpdate() {
  const t = useTheme();
  const [offer, setOffer] = useState<UpdateOffer | null>(null);

  useEffect(() => {
    const desktop = getNativeVampnDesktop();
    if (!desktop) {
      return undefined;
    }
    let alive = true;
    const look = () =>
      desktop
        .updateOffer()
        .then(raw => alive && setOffer(raw ? (JSON.parse(raw) as UpdateOffer) : null))
        .catch(() => undefined);
    look();
    const timer = setInterval(look, LOOK_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!offer) {
    return null;
  }
  const loading = offer.progress !== null;
  return (
    <Pressable
      testID="desktop-update"
      accessibilityRole="button"
      accessibilityLabel={loading ? `Скачивается версия ${offer.version}, ${offer.progress}%` : `Обновить до версии ${offer.version}`}
      disabled={loading}
      onPress={() => {
        getNativeVampnDesktop()?.updateNow().catch(() => undefined);
      }}
      style={({pressed}) => ({
        position: 'absolute',
        right: 16,
        bottom: 16,
        width: 48,
        height: 48,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: loading ? t.surface : t.button,
        borderWidth: 1,
        borderColor: loading ? t.goldLine : t.button,
        opacity: pressed ? 0.8 : 1,
      })}>
      {loading ? (
        <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 13}}>{offer.progress}%</Text>
      ) : (
        <Icon name="download" size={22} color={t.buttonText} />
      )}
    </Pressable>
  );
}
