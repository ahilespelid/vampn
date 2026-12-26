import {useMemo, useState, type ReactNode} from 'react';
import {Alert, Linking, Share, View} from 'react-native';

import {ApiError} from './api';
import {useAuth} from './auth';
import {shareConfFile} from './files';
import {describeError} from './format';
import {QrCode} from './QrCode';
import {tryQrMatrix} from './qr';
import {useTheme} from './theme';
import {TunnelBlock} from './TunnelBlock';
import {Body, Btn, Card, Notice, Row, Sheet} from './ui';

/** Официальный сайт AmneziaVPN: там программа для всех устройств. */
const CLIENT_URL = 'https://amnezia.org';

type Token = {
  name: string;
  /** Уведомление, из которого открыт ключ: при получении ключа оно отметится доставленным. */
  notificationId?: number;
  onChanged?: () => void;
  /** Как ключ называется в приложении (подпись или vampn1-anna); по умолчанию - имя. */
  title?: string;
  /** Принятый от друга ключ: настройки берутся через передачу (номер передачи), на почту и перевыпуск - только у владельца. */
  shareId?: number;
};
type Props = Token & {only?: 'link'; /** Другие действия с этим ключом: встают в тот же ряд. */ children?: ReactNode};

/** Действия с ключом и окно «поставить на устройство» (QR-код, ссылка, файл). open - открыть окно. */
export function useKeyToken({name, notificationId, onChanged, title, shareId}: Token) {
  const t = useTheme();
  const {api, applyUser} = useAuth();
  const [busy, setBusy] = useState<'' | 'link' | 'resend' | 'reissue'>('');
  const [link, setLink] = useState('');
  const [conf, setConf] = useState('');
  const [expert, setExpert] = useState(false);
  const qrRows = useMemo(() => (conf ? tryQrMatrix(conf) : null), [conf]);
  const [message, setMessage] = useState<{kind: 'error' | 'info'; text: string} | null>(null);

  const run = async (kind: 'link' | 'resend' | 'reissue', job: () => Promise<void>) => {
    setBusy(kind);
    setMessage(null);
    try {
      await job();
    } catch (error) {
      setMessage({kind: 'error', text: describeError(error)});
    } finally {
      setBusy('');
    }
  };

  const getLink = () =>
    run('link', async () => {
      const result = shareId !== undefined ? await api.shareConf(shareId) : await api.keyLink(name, notificationId);
      setLink(result.link ?? '');
      setConf(result.conf ?? '');
      onChanged?.();
    });

  const resend = () =>
    run('resend', async () => {
      await api.keyResend(name);
      setMessage({kind: 'info', text: 'Ключ отправлен на почту.'});
    });

  // Перевыпуск = замена: вместо этого ключа выпускается новый (с новым именем), а этот уходит в историю отозванным.
  const reissue = () =>
    Alert.alert('Перевыпустить ключ?', `Ключ «${name}» будет заменён новым: он перестанет работать и останется в истории. Новый придёт на почту и в приложение.`, [
      {text: 'Отмена', style: 'cancel'},
      {
        text: 'Перевыпустить',
        style: 'destructive',
        onPress: () =>
          run('reissue', async () => {
            try {
              const out = await api.newKey(name);
              applyUser(out.user);
              setMessage({kind: 'info', text: `Новый ключ «${out.name}» выпущен вместо «${name}», он придёт на почту и в уведомления.`});
            } catch (e) {
              if (!(e instanceof ApiError && e.code === 'http_404')) {
                throw e;
              }
              // старый сервер: перевыпуск того же ключа
              await api.keyReissue(name);
              setMessage({kind: 'info', text: 'Новый ключ выпущен, он придёт на почту и в уведомления.'});
            }
            onChanged?.();
          }),
      },
    ]);

  const openInClient = async () => {
    try {
      await Linking.openURL(link);
    } catch {
      setMessage({kind: 'error', text: 'Не нашлось приложения, которое открывает такие ключи. Используйте «поделиться ключом».'});
    }
  };

  const sheet = (
      <Sheet
        visible={!!link || !!conf}
        onClose={() => {
          setLink('');
          setConf('');
          setExpert(false);
        }}
        title={`Установить «${title || name}»`}>
        {conf ? (
          <>
            <Body>1. Поставьте на то устройство приложение AmneziaVPN.</Body>
            <Body>2. Нажмите в нём «Добавить» и наведите камеру на код.</Body>
            {qrRows ? <QrCode rows={qrRows} /> : <Notice kind="error" text="QR-код построить не удалось. Отправьте ключ сообщением." />}
          </>
        ) : null}
        <Body muted>Один ключ работает на одном устройстве. Не показывайте код посторонним.</Body>
        <View>
          {link ? (
            <Row
              title="Отправить ключ в сообщении"
              note="Вместе с подсказкой, что с ним делать"
              onPress={() => Share.share({message: `Это ключ для VPN. Поставьте приложение AmneziaVPN (${CLIENT_URL}), нажмите в нём «Добавить» и вставьте ключ:\n\n${link}`}).catch(() => undefined)}
              testID={`key-send-${name}`}
            />
          ) : null}
          {shareId ? null : <Row title="Прислать себе на почту" onPress={resend} busy={busy === 'resend'} disabled={!!busy} testID={`resend-${name}`} />}
          {link ? <Row title="Открыть в AmneziaVPN здесь" onPress={openInClient} /> : null}
          {conf ? (
            <Row
              title="Сохранить файлом"
              onPress={() => shareConfFile(title || name, conf).catch(e => setMessage({kind: 'error', text: describeError(e)}))}
              testID={`key-conf-file-${name}`}
            />
          ) : null}
          {expert ? null : <Row title="Для опытных" onPress={() => setExpert(true)} testID={`key-expert-${name}`} />}
        </View>
        {expert ? (
          <>
            <Card>
              <Body mono selectable style={{color: t.text}}>
                {link}
              </Body>
            </Card>
            <TunnelBlock name={name} conf={conf} />
          </>
        ) : null}
        {message ? <Notice kind={message.kind} text={message.text} /> : null}
      </Sheet>
  );
  return {open: getLink, resend, reissue, busy, message, sheet};
}

/** Ряд кнопок ключа (у суперадмина в «Людях»): показать ключ (токен vpn://) и QR-код, выслать на почту, перевыпустить. */
export function KeyActions({only, children, ...token}: Props) {
  const {open, resend, reissue, busy, message, sheet} = useKeyToken(token);
  return (
    <View style={{gap: 10}}>
      <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
        <Btn small half title="показать ключ" onPress={open} busy={busy === 'link'} disabled={!!busy} testID={`key-link-${token.name}`} />
        {only === 'link' ? null : (
          <>
            <Btn small half kind="ghost" title="на почту" onPress={resend} busy={busy === 'resend'} disabled={!!busy} />
            <Btn small half kind="ghost" title="перевыпустить" onPress={reissue} busy={busy === 'reissue'} disabled={!!busy} />
          </>
        )}
        {children}
      </View>
      {message ? <Notice kind={message.kind} text={message.text} /> : null}
      {sheet}
    </View>
  );
}
