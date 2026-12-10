import {useEffect, useRef, useState} from 'react';
import {PermissionsAndroid, Platform, View} from 'react-native';
import {Camera, CameraType} from 'react-native-camera-kit';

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
      message: 'Камера нужна, чтобы отсканировать QR-код ключа, который показывает друг.',
      buttonPositive: 'Разрешить',
      buttonNegative: 'Не сейчас',
    });
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

/**
 * Принять ключ друга: камера читает QR-код на его телефоне (или код вставляется из сообщения),
 * сервер сразу отдаёт ключ этому человеку.
 */
export function QrScanner({visible, onClose, onAccepted}: {visible: boolean; onClose: () => void; onAccepted: (key: IncomingKey) => void}) {
  const t = useTheme();
  const {api, refreshUser} = useAuth();
  const [camera, setCamera] = useState<'ask' | 'on' | 'denied'>('ask');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const handled = useRef(false);

  useEffect(() => {
    if (!visible) {
      setCamera('ask');
      setTyped('');
      setError('');
      handled.current = false;
      return;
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
  }, [visible]);

  const redeem = async (raw: string) => {
    const code = shareCodeFrom(raw);
    if (!code) {
      setError('Это не QR-код ключа vampn. Попросите друга открыть «поделиться» у ключа и показать QR-код.');
      handled.current = false;
      return;
    }
    setBusy(true);
    setError('');
    try {
      const key = await api.redeemShare(code);
      await refreshUser().catch(() => undefined);
      onAccepted(key);
      onClose();
    } catch (e) {
      setError(describeError(e));
      handled.current = false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Ключ друга">
      <Body muted>Наведите камеру на QR-код, который показывает друг в своём приложении vampn: ключ сразу появится у вас.</Body>
      {camera === 'on' && !busy ? (
        <View style={{height: 280, borderRadius: t.radius.card, overflow: 'hidden', backgroundColor: '#000'}} testID="qr-camera">
          <Camera
            style={{flex: 1}}
            cameraType={CameraType.Back}
            scanBarcode
            showFrame
            laserColor={t.signal}
            frameColor={t.ok}
            allowedBarcodeTypes={['qr']}
            onReadCode={event => {
              if (handled.current) {
                return;
              }
              handled.current = true;
              redeem(event.nativeEvent.codeStringValue);
            }}
          />
        </View>
      ) : null}
      {camera === 'denied' ? (
        <Notice kind="error" text="Нет доступа к камере. Разрешите камеру для vampn в настройках телефона или вставьте код из сообщения друга." />
      ) : null}
      {busy ? <Body muted>Принимаю ключ…</Body> : null}
      {error ? <Notice kind="error" text={error} /> : null}
      <Field
        testID="share-code"
        label="или код из сообщения друга"
        value={typed}
        onChangeText={setTyped}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="vampn://share/…"
      />
      <Btn testID="share-code-send" kind="ghost" title="принять по коду" onPress={() => redeem(typed)} busy={busy} disabled={busy || !typed.trim()} />
    </Sheet>
  );
}
