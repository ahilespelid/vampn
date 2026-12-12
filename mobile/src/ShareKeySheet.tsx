import {useCallback, useEffect, useMemo, useState} from 'react';
import {Share, View} from 'react-native';

import {useAuth} from './auth';
import {describeError, validEmail} from './format';
import {QrCode} from './QrCode';
import {tryQrMatrix} from './qr';
import {Body, Btn, Field, Notice, Segmented, Sheet} from './ui';

/** Сколько осталось жить QR-коду: «9:41». */
export function leftLabel(expiresAt: string | null, now: number): string {
  const ms = expiresAt ? new Date(expiresAt).getTime() - now : 0;
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0:00';
  }
  const total = Math.ceil(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Передать ключ другу: QR-кодом (друг сканирует его в своём приложении vampn) или по почте (друг уже есть в приложении).
 * Ключ уходит к другу целиком: пока он у друга, сам владелец его не включает.
 */
export function ShareKeySheet({
  name,
  title,
  visible,
  onClose,
  onChanged,
}: {
  name: string;
  /** Как ключ называется в приложении (vampn1-anna); по умолчанию - имя. */
  title?: string;
  visible: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const {api} = useAuth();
  const [mode, setMode] = useState<'qr' | 'email'>('qr');
  const [qr, setQr] = useState<{text: string; expiresAt: string | null} | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{kind: 'error' | 'info'; text: string} | null>(null);
  const [now, setNow] = useState(Date.now());
  const rows = useMemo(() => (qr ? tryQrMatrix(qr.text) : null), [qr]);
  const expired = !!qr && leftLabel(qr.expiresAt, now) === '0:00';

  const makeQr = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      const out = await api.shareKey(name, {qr: true});
      setQr(out.qr ? {text: out.qr, expiresAt: out.expires_at} : null);
      onChanged();
    } catch (e) {
      setQr(null);
      setMessage({kind: 'error', text: describeError(e)});
    } finally {
      setBusy(false);
    }
  }, [api, name, onChanged]);

  useEffect(() => {
    if (!visible) {
      setQr(null);
      setMessage(null);
      setEmail('');
      setMode('qr');
      return;
    }
    if (mode === 'qr') {
      makeQr();
    }
    // makeQr меняется вместе с name: новый QR нужен только при открытии и при переключении на QR
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, mode]);

  // пока QR на экране: отсчёт времени и проверка, не отсканировал ли его друг
  useEffect(() => {
    if (!visible || mode !== 'qr' || !qr) {
      return undefined;
    }
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => {
      api
        .myKeys()
        .then(out => {
          const key = out.keys.find(k => k.name === name);
          if (key?.share?.status === 'accepted') {
            setQr(null);
            setMessage({kind: 'info', text: `Ключ у друга: ${key.share.to_email ?? ''}. Забрать его можно в любой момент.`});
            onChanged();
          }
        })
        .catch(() => undefined);
    }, 4000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [api, mode, name, onChanged, qr, visible]);

  const sendEmail = async () => {
    if (!validEmail(email)) {
      setMessage({kind: 'error', text: 'Введите почту друга целиком, например name@example.com'});
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await api.shareKey(name, {email: email.trim()});
      setMessage({kind: 'info', text: 'Готово: другу пришло письмо и уведомление. Ключ станет его, когда он примет его в приложении.'});
      onChanged();
    } catch (e) {
      setMessage({kind: 'error', text: describeError(e)});
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={`Поделиться ключом ${title || name}`}>
      <Body muted>
        Ключ работает только на одном устройстве: пока он у друга, вы им не пользуетесь. Забрать ключ можно в любой момент, тогда он перевыпустится.
      </Body>
      <Segmented
        value={mode}
        onChange={setMode}
        options={[
          {value: 'qr', label: 'QR-код'},
          {value: 'email', label: 'по почте'},
        ]}
      />
      {message ? <Notice kind={message.kind} text={message.text} /> : null}
      {mode === 'qr' ? (
        <View style={{gap: 12}}>
          {qr && rows && !expired ? (
            <>
              <Body muted>Друг открывает vampn → «ключи» → «ключ друга» и сканирует этот код. Код одноразовый, действует {leftLabel(qr.expiresAt, now)}.</Body>
              <QrCode rows={rows} />
              <Btn
                kind="ghost"
                small
                title="отправить код сообщением"
                onPress={() =>
                  Share.share({message: `Ключ VPN vampn: откройте приложение vampn → «ключи» → «ключ друга» и вставьте код ${qr.text}`}).catch(
                    () => undefined,
                  )
                }
                testID="share-code-send-text"
              />
            </>
          ) : null}
          {expired ? <Notice kind="info" text="Код устарел: покажите новый." /> : null}
          {!qr || expired ? <Btn title="показать новый QR-код" onPress={makeQr} busy={busy} disabled={busy} testID="share-qr-new" /> : null}
        </View>
      ) : (
        <View style={{gap: 12}}>
          <Field
            testID="share-email"
            label="Почта друга (он уже есть в приложении vampn)"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            returnKeyType="send"
            onSubmitEditing={sendEmail}
          />
          <Btn title="передать ключ" onPress={sendEmail} busy={busy} disabled={busy} testID="share-email-send" />
        </View>
      )}
    </Sheet>
  );
}
