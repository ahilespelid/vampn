import {useState, type ReactNode} from 'react';
import {Alert, Share, View} from 'react-native';

import {ApiError} from './api';
import {useAuth} from './auth';
import {describeError} from './format';
import {useTheme} from './theme';
import {TunnelBlock} from './TunnelBlock';
import {Body, Btn, Card, Notice, Row, Sheet} from './ui';


type Token = {
  name: string;
  /** Уведомление, из которого открыт ключ: при получении ключа оно отметится доставленным. */
  notificationId?: number;
  onChanged?: () => void;
  /** Как ключ называется в приложении (подпись или vampn1-anna); по умолчанию - имя. */
  title?: string;
  /** Принятый от друга ключ: настройки берутся через передачу (номер передачи), перевыпуск - только у владельца. */
  shareId?: number;
};
type Props = Token & {only?: 'link'; /** Другие действия с этим ключом: встают в тот же ряд. */ children?: ReactNode};

/** Действия с ключом: open - окно с ключом целиком (у суперадмина). */
export function useKeyToken({name, notificationId, onChanged, title, shareId}: Token) {
  const t = useTheme();
  const {api, applyUser} = useAuth();
  const [busy, setBusy] = useState<'' | 'link' | 'reissue'>('');
  const [link, setLink] = useState('');
  const [conf, setConf] = useState('');
  const [expert, setExpert] = useState(false);
  const [message, setMessage] = useState<{kind: 'error' | 'info'; text: string} | null>(null);

  const run = async (kind: 'link' | 'reissue', job: () => Promise<void>) => {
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

  // Перевыпуск = замена: вместо этого ключа выпускается новый (с новым именем), а этот уходит в историю отозванным.
  const reissue = () =>
    Alert.alert('Перевыпустить ключ?', `Ключ «${name}» будет заменён новым: он перестанет работать и останется в истории. Новый появится в приложении.`, [
      {text: 'Отмена', style: 'cancel'},
      {
        text: 'Перевыпустить',
        style: 'destructive',
        onPress: () =>
          run('reissue', async () => {
            try {
              const out = await api.newKey(name);
              applyUser(out.user);
              setMessage({kind: 'info', text: `Новый ключ «${out.name}» выпущен вместо «${name}», он уже в приложении.`});
            } catch (e) {
              if (!(e instanceof ApiError && e.code === 'http_404')) {
                throw e;
              }
              // старый сервер: перевыпуск того же ключа
              await api.keyReissue(name);
              setMessage({kind: 'info', text: 'Новый ключ выпущен, он уже в приложении.'});
            }
            onChanged?.();
          }),
      },
    ]);

  const sheet = (
      <Sheet
        visible={!!link || !!conf}
        onClose={() => {
          setLink('');
          setConf('');
          setExpert(false);
        }}
        title={`Ключ «${title || name}»`}>
        <Body muted>Один ключ работает на одном устройстве. Не показывайте его посторонним.</Body>
        <View>
          {link ? (
            <Row
              title="Отправить ключ в сообщении"
              onPress={() => Share.share({message: link}).catch(() => undefined)}
              testID={`key-send-${name}`}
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
  return {open: getLink, reissue, busy, message, sheet};
}

/** Ряд кнопок ключа (у суперадмина в «Людях»): показать ключ (токен vpn://), перевыпустить. */
export function KeyActions({only, children, ...token}: Props) {
  const {open, reissue, busy, message, sheet} = useKeyToken(token);
  return (
    <View style={{gap: 10}}>
      <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
        <Btn small half title="показать ключ" onPress={open} busy={busy === 'link'} disabled={!!busy} testID={`key-link-${token.name}`} />
        {only === 'link' ? null : (
          <>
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
