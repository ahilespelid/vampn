import Clipboard from '@react-native-clipboard/clipboard';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, Platform, Pressable, Text, View} from 'react-native';

import type {VampnFile} from './api';
import {useAuth} from './auth';
import {FangBtn} from './FangBtn';
import {canPickFiles, shareQrPicture, shareWebLink} from './files';
import {describeError, validEmail} from './format';
import {tryQrMatrix} from './qr';
import {QrCode} from './QrCode';
import {useTheme} from './theme';
import {ToyIcon} from './ToyIcon';
import {Field, Notice, Sheet, TextBtn} from './ui';

const PHONE = Platform.OS === 'ios' || Platform.OS === 'android';

/**
 * Передать ключ: QR-код, сам ключ с копированием, картинка с QR-кодом; второй путь - по почте.
 * Ключ одноразовый: кто первым откроет его в vampn, у того он и работает. Не взяли за 7 дней - остаётся у владельца.
 * В QR-коде ссылка: её читает любая камера, на Android она сразу открывает vampn.
 */
export function ShareKeySheet({name, title, start, onClose, onChanged}: {
  name: string;
  /** Как ключ называется в приложении (vampn1-anna); по умолчанию - имя. */
  title?: string;
  /** С чего открыть; null - окно закрыто. */
  start: 'qr' | 'mail' | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useTheme();
  const {api} = useAuth();
  const [way, setWay] = useState(start);
  const [made, setMade] = useState<VampnFile | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  /** Ключ ушёл: больше делать нечего. */
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  /** Номер открытия: ответ для уже закрытого окна не показываем. */
  const turn = useRef(0);

  useEffect(() => {
    turn.current += 1;
    setWay(start);
    setMade(null);
    setEmail('');
    setBusy(false);
    setCopied(false);
    setDone('');
    setError('');
  }, [start, name]);

  const run = useCallback(async (job: (alive: () => boolean) => Promise<void>) => {
    const mine = turn.current;
    const alive = () => mine === turn.current;
    setBusy(true);
    setError('');
    try {
      await job(alive);
    } catch (e) {
      if (alive()) {
        setError(describeError(e));
      }
    } finally {
      if (alive()) {
        setBusy(false);
      }
    }
  }, []);

  const make = useCallback(
    () =>
      run(async alive => {
        const file = (await api.shareKey(name, {file: true})).file;
        if (!file) {
          throw new Error('Сервер пока не умеет передавать ключ так. Передайте по почте.');
        }
        if (alive()) {
          setMade(file);
        }
        onChanged();
      }),
    [api, name, onChanged, run],
  );

  useEffect(() => {
    if (start && way === 'qr' && !made && !done) {
      make();
    }
    // только при открытии и возврате из почты: после ошибки человек повторяет сам
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, name, way]);

  // ключ отдан, но ещё не принят: ждём, пока его откроют
  useEffect(() => {
    if (!start || !made) {
      return undefined;
    }
    const poll = setInterval(() => {
      api
        .myKeys()
        .then(out => {
          const share = out.keys.find(k => k.name === name)?.share;
          if (share?.status === 'accepted') {
            setMade(null);
            setDone(`Ключ передан: ${share.to_email ?? ''}`);
            onChanged();
          }
        })
        .catch(() => undefined);
    }, 4000);
    return () => clearInterval(poll);
  }, [api, made, name, onChanged, start]);

  useEffect(() => {
    if (!copied) {
      return undefined;
    }
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const rows = useMemo(() => (made ? tryQrMatrix(shareWebLink(made)) : null), [made]);

  const sendEmail = () => {
    if (!validEmail(email)) {
      setError('Введите почту целиком, например name@example.com');
      return;
    }
    run(async alive => {
      await api.shareKey(name, {email: email.trim()});
      if (alive()) {
        setMade(null);
        setDone('Письмо отправлено');
      }
      onChanged();
    });
  };

  const go = (to: 'qr' | 'mail') => {
    setError('');
    setWay(to);
  };
  const back = way !== 'mail' || done ? undefined : start === 'mail' ? onClose : () => go('qr');

  return (
    <Sheet visible={!!start} onClose={onClose} onBack={back} title={way === 'mail' ? 'Передать по почте' : title || name}>
      {done ? (
        <Notice kind="info" text={done} />
      ) : way === 'mail' ? (
        <View style={{gap: 12}}>
          <Field testID="share-email" label="Почта, с которой входят в vampn" value={email} onChangeText={setEmail} keyboardType="email-address" returnKeyType="send" onSubmitEditing={sendEmail} />
          <FangBtn loose title="Передать" onPress={sendEmail} busy={busy} disabled={busy} testID="share-email-send" />
        </View>
      ) : made ? (
        <>
          {rows ? <QrCode rows={rows} size={230} /> : null}
          <Pressable
            testID="share-copy"
            accessibilityRole="button"
            accessibilityLabel={copied ? 'Скопировано' : 'Скопировать ключ'}
            onPress={() => {
              Clipboard.setString(made.code);
              setCopied(true);
            }}
            style={({pressed}) => ({minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, borderRadius: 12, backgroundColor: t.surfaceAlt, opacity: pressed ? 0.7 : 1})}>
            <Text testID="share-key-text" numberOfLines={1} style={{flex: 1, color: t.text, fontFamily: t.font.mono, fontSize: 14, lineHeight: 20}}>{made.code}</Text>
            <ToyIcon name={copied ? 'done' : 'copy'} size={22} />
          </Pressable>
          {rows && canPickFiles() ? <FangBtn loose title={PHONE ? 'Отправить QR-код' : 'Скачать QR-код'} onPress={() => run(async () => {
            await shareQrPicture(rows, title || name);
          })} busy={busy} disabled={busy} testID="share-qr-file" /> : null}
        </>
      ) : busy ? (
        <View style={{height: 230, justifyContent: 'center'}}><ActivityIndicator color={t.text} /></View>
      ) : (
        <FangBtn loose title="Повторить" onPress={make} testID="share-retry" />
      )}
      {error ? <Notice kind="error" text={error} /> : null}
      {way === 'qr' && !done ? <TextBtn title="Передать по почте" disabled={busy} onPress={() => go('mail')} testID="share-way" /> : null}
    </Sheet>
  );
}
