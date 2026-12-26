import Clipboard from '@react-native-clipboard/clipboard';
import {useEffect, useRef, useState} from 'react';
import {View} from 'react-native';

import type {VampnFile} from './api';
import {useAuth} from './auth';
import {FangBtn} from './FangBtn';
import {describeError, formatDate, validEmail} from './format';
import {Body, Field, Notice, Sheet, TextBtn} from './ui';

/**
 * Окно открывается кнопкой «Скопировать ключ» и сразу копирует: дальше его отправляют как угодно, получатель вставит в своём vampn. Ключ одноразовый, живёт 7 дней.
 * Второй путь - по почте, если получатель уже есть в приложении.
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
  const [byMail, setByMail] = useState(false);
  const [made, setMade] = useState<VampnFile | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{kind: 'error' | 'info'; text: string} | null>(null);

  useEffect(() => {
    if (!visible) {
      setMade(null);
      setMessage(null);
      setEmail('');
      setByMail(false);
    }
  }, [visible]);

  // ключ отдан, но ещё не принят: ждём, пока его вставят
  useEffect(() => {
    if (!visible || !made) {
      return undefined;
    }
    const poll = setInterval(() => {
      api
        .myKeys()
        .then(out => {
          const share = out.keys.find(k => k.name === name)?.share;
          if (share?.status === 'accepted') {
            setMade(null);
            setMessage({kind: 'info', text: `Ключ передан: ${share.to_email ?? ''}`});
            onChanged();
          }
        })
        .catch(() => undefined);
    }, 4000);
    return () => clearInterval(poll);
  }, [api, made, name, onChanged, visible]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await job();
    } catch (e) {
      setMessage({kind: 'error', text: describeError(e)});
    } finally {
      setBusy(false);
    }
  };

  const copy = () =>
    run(async () => {
      let key = made;
      if (!key) {
        key = (await api.shareKey(name, {file: true})).file ?? null;
        if (!key) {
          throw new Error('Сервер пока не умеет передавать ключ так. Передайте по почте.');
        }
        setMade(key);
        onChanged();
      }
      Clipboard.setString(key.code);
      setMessage({kind: 'info', text: 'Скопировано. На другом устройстве нажмите «Есть ключ» и вставьте.'});
    });

  const copyNow = useRef(copy);
  copyNow.current = copy;
  useEffect(() => {
    if (visible) {
      copyNow.current();
    }
  }, [visible]);

  const sendEmail = () => {
    if (!validEmail(email)) {
      setMessage({kind: 'error', text: 'Введите почту целиком, например name@example.com'});
      return;
    }
    run(async () => {
      await api.shareKey(name, {email: email.trim()});
      setMade(null);
      setMessage({kind: 'info', text: 'Письмо отправлено. Осталось принять ключ в vampn.'});
      onChanged();
    });
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={`Ключ «${title || name}»`}>
      <Body muted>Когда ключ вставят, здесь он перестанет работать. Забрать его можно в любой момент.</Body>
      {byMail ? (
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
          <FangBtn loose title="Передать ключ" onPress={sendEmail} busy={busy} disabled={busy} testID="share-email-send" />
        </View>
      ) : (
        <View style={{gap: 12}}>
          {made ? (
            <>
              <Body mono selectable testID="share-key-text">{made.code}</Body>
              <Body muted>Подойдёт один раз{made.expires_at ? `, до ${formatDate(made.expires_at)}` : ''}</Body>
            </>
          ) : null}
          <FangBtn loose title={made ? 'Скопировать ещё раз' : 'Скопировать ключ'} onPress={copy} busy={busy} disabled={busy} testID="share-copy" />
        </View>
      )}
      {message ? <Notice kind={message.kind} text={message.text} /> : null}
      <TextBtn
        title={byMail ? 'Скопировать ключ' : 'Передать по почте'}
        disabled={busy}
        onPress={() => {
          setByMail(v => !v);
          setMessage(null);
        }}
        testID="share-way"
      />
    </Sheet>
  );
}
