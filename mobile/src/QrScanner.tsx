import {useCallback, useEffect, useRef, useState} from 'react';
import {PermissionsAndroid, Platform, View} from 'react-native';
import {Camera, CameraType} from 'react-native-camera-kit';

import {getNativeVampnDesktop} from '../specs/NativeVampnDesktop';
import type {IncomingKey} from './api';
import {useAuth} from './auth';
import {describeError} from './format';
import {shareCodeFrom} from './keysModel';
import {useTheme} from './theme';
import {Body, Btn, Field, Notice, Sheet} from './ui';

/** Разрешение на камеру: на Android спрашиваем сами, на iOS спросит камера при первом запуске. */
async function cameraAllowed(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }
  try {
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
      title: 'Камера для QR-кода',
      message: 'Камера нужна, чтобы отсканировать QR-код ключа.',
      buttonPositive: 'Разрешить',
      buttonNegative: 'Не сейчас',
    });
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

/** Приём ключа друга: камера или код из сообщения; сервер сразу отдаёт ключ этому человеку. */
export function useFriendKey(active: boolean, onAccepted: (key: IncomingKey) => void) {
  const {api} = useAuth();
  const [camera, setCamera] = useState<'ask' | 'on' | 'denied'>('ask');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const handled = useRef(false);
  const done = useRef(onAccepted);
  done.current = onAccepted;

  useEffect(() => {
    if (!active) {
      setCamera('ask');
      setTyped('');
      setError('');
      handled.current = false;
      return undefined;
    }
    let alive = true;
    cameraAllowed().then(ok => {
      if (alive) {
        setCamera(ok ? 'on' : 'denied');
      }
    });
    return () => {
      alive = false;
    };
  }, [active]);

  const redeem = useCallback(
    async (raw: string) => {
      const code = shareCodeFrom(raw);
      if (!code) {
        setError('Это не QR-код ключа vampn');
        handled.current = false;
        return;
      }
      setBusy(true);
      setError('');
      try {
        done.current(await api.redeemShare(code));
      } catch (e) {
        setError(describeError(e));
        handled.current = false;
      } finally {
        setBusy(false);
      }
    },
    [api],
  );

  const onRead = useCallback(
    (value: string) => {
      if (!handled.current) {
        handled.current = true;
        redeem(value);
      }
    },
    [redeem],
  );

  const type = useCallback((value: string) => {
    setTyped(value);
    setError('');
  }, []);

  return {camera, typed, type, busy, error, redeem, onRead};
}

/** Глазок камеры: читает QR-код. */
export function QrEye({onRead, frame = false}: {onRead: (value: string) => void; frame?: boolean}) {
  const t = useTheme();
  return (
    <Camera
      style={{flex: 1}}
      cameraType={CameraType.Back}
      scanBarcode
      showFrame={frame}
      laserColor={t.signal}
      frameColor={t.ok}
      allowedBarcodeTypes={['qr']}
      onReadCode={event => onRead(event.nativeEvent.codeStringValue)}
    />
  );
}

/** Принять ключ друга из приложения (вкладка «ключи»). */
export function QrScanner({visible, onClose, onAccepted}: {visible: boolean; onClose: () => void; onAccepted: (key: IncomingKey) => void}) {
  const t = useTheme();
  const {refreshUser} = useAuth();
  const friend = useFriendKey(visible, async key => {
    await refreshUser().catch(() => undefined);
    onAccepted(key);
    onClose();
  });

  return (
    <Sheet visible={visible} onClose={onClose} title="Добавить ключ">
      <Body muted>{getNativeVampnDesktop() ? 'Откройте картинку с QR-кодом ключа' : 'Наведите камеру на QR-код ключа'}</Body>
      {friend.camera === 'on' && !friend.busy ? (
        <View style={{height: getNativeVampnDesktop() ? 120 : 280, borderWidth: 1, borderColor: t.goldLine, overflow: 'hidden', backgroundColor: '#000'}} testID="qr-camera">
          <QrEye onRead={friend.onRead} frame />
        </View>
      ) : null}
      {friend.camera === 'denied' ? <Notice kind="error" text="Камера закрыта. Разрешите её для vampn в настройках телефона или вставьте код." /> : null}
      {friend.busy ? <Body muted>Принимаю ключ…</Body> : null}
      {friend.error ? <Notice kind="error" text={friend.error} /> : null}
      <Field testID="share-code" label="или вставьте код" value={friend.typed} onChangeText={friend.type} placeholder="vampn://share/…" />
      <Btn
        testID="share-code-send"
        kind="ghost"
        icon="check"
        title="принять по коду"
        onPress={() => friend.redeem(friend.typed)}
        busy={friend.busy}
        disabled={friend.busy || !friend.typed.trim()}
      />
    </Sheet>
  );
}
