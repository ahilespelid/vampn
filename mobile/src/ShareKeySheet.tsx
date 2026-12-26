import {useCallback, useEffect, useMemo, useState} from 'react';
import {Share, View} from 'react-native';

import type {VampnFile} from './api';
import {useAuth} from './auth';
import {shareMessage, shareVampnFile, shareWebLink} from './files';
import {describeError, formatDate, validEmail} from './format';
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
 * Передать ключ на другую почту: QR-кодом (получатель сканирует его в своём приложении vampn), файлом .vampn или ссылкой (переслать
 * в мессенджере; живёт 7 дней) или по почте (получатель уже есть в приложении).
 * Ключ уходит целиком: пока он передан, сам владелец его не включает.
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
  const [mode, setMode] = useState<'qr' | 'file' | 'email'>('qr');
  const [file, setFile] = useState<{file: VampnFile; filename: string} | null>(null);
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

  // файл .vampn: тот же одноразовый код, что у QR, но на 7 дней - можно переслать в мессенджере или по почте
  const sendFile = useCallback(
    async (how: 'file' | 'link') => {
      setBusy(true);
      setMessage(null);
      try {
        let made = file;
        if (!made || (made.file.expires_at && new Date(made.file.expires_at).getTime() <= Date.now())) {
          const out = await api.shareKey(name, {file: true});
          if (!out.file) {
            throw new Error('Сервер пока не умеет передавать ключ файлом: обновите сервер vampn.');
          }
          made = {file: out.file, filename: out.filename || `${title || name}.vampn`};
          setFile(made);
          onChanged();
        }
        if (how === 'file') {
          await shareVampnFile(made.file, made.filename);
        } else {
          await Share.share({message: shareMessage(made.file)});
        }
      } catch (e) {
        setMessage({kind: 'error', text: describeError(e)});
      } finally {
        setBusy(false);
      }
    },
    [api, file, name, onChanged, title],
  );

  useEffect(() => {
    if (!visible) {
      setQr(null);
      setFile(null);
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

  // пока QR на экране: отсчёт времени и проверка, не отсканировали ли его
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
            setMessage({kind: 'info', text: `Ключ передан: ${key.share.to_email ?? ''}`});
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
      setMessage({kind: 'error', text: 'Введите почту целиком, например name@example.com'});
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await api.shareKey(name, {email: email.trim()});
      setMessage({kind: 'info', text: 'Готово: письмо отправлено. Ключ перейдёт, когда его примут в приложении vampn.'});
      onChanged();
    } catch (e) {
      setMessage({kind: 'error', text: describeError(e)});
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={`Передать «${title || name}»`}>
      <Body muted>
        На этом устройстве ключ перестанет работать. Забрать его обратно можно в любой момент.
      </Body>
      <Segmented
        value={mode}
        onChange={setMode}
        options={[
          {value: 'qr', label: 'QR-код'},
          {value: 'file', label: 'ссылкой'},
          {value: 'email', label: 'по почте'},
        ]}
      />
      {message ? <Notice kind={message.kind} text={message.text} /> : null}
      {mode === 'qr' ? (
        <View style={{gap: 12}}>
          {qr && rows && !expired ? (
            <>
              <Body muted>На другом устройстве откройте в vampn «Ключи», «Добавить по коду». Код действует {leftLabel(qr.expiresAt, now)}.</Body>
              <QrCode rows={rows} />
              <Btn
                kind="ghost"
                small
                title="отправить код сообщением"
                onPress={() =>
                  Share.share({message: `Ключ VPN vampn. Откройте в приложении vampn «Ключи», «Добавить по коду» и вставьте: ${qr.text}`}).catch(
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
      ) : mode === 'file' ? (
        <View style={{gap: 12}}>
          <Body muted>
            Ключ получит тот, кто первым откроет файл или ссылку. Действует 7 дней{file?.file.expires_at ? ` (до ${formatDate(file.file.expires_at)})` : ''}.
          </Body>
          <Btn title="отправить файл .vampn" icon="key" onPress={() => sendFile('file')} busy={busy} disabled={busy} testID="share-file-send" />
          <Btn kind="ghost" small title="отправить ссылкой" onPress={() => sendFile('link')} disabled={busy} testID="share-link-send" />
          {file ? (
            <Body muted mono selectable style={{fontSize: 12, lineHeight: 17}}>
              {shareWebLink(file.file)}
            </Body>
          ) : null}
        </View>
      ) : (
        <View style={{gap: 12}}>
          <Field
            testID="share-email"
            label="Почта, с которой входят в vampn"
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
