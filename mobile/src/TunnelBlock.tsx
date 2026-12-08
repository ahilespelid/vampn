import {useEffect, useState} from 'react';
import {View} from 'react-native';

import {formatBytes, handshakeAge} from './tunnel';
import {useTunnel} from './useTunnel';
import {Body, Btn, Card, KV, Label, Notice} from './ui';

type Props = {
  name: string;
  /** Текст .conf ключа (его отдаёт сервер вместе со ссылкой vpn://). */
  conf: string;
};

/**
 * Подключение прямо в этом приложении, без AmneziaVPN. Это вторая версия рядом
 * с кнопкой «открыть в VPN-клиенте»: можно пользоваться любой.
 */
export function TunnelBlock({name, conf}: Props) {
  const {available, status, busy, error, connect, disconnect} = useTunnel();
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (status.state !== 'up') {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status.state]);

  if (!available) {
    return (
      <Body muted>
        Подключение прямо в приложении есть только в собранной версии (APK или IPA), в Expo Go его нет. Используйте «открыть в VPN-клиенте».
      </Body>
    );
  }

  const up = status.state === 'up';
  const starting = busy === 'connect' || status.state === 'connecting';
  const stopping = busy === 'disconnect' || status.state === 'disconnecting';
  const problem = error || (status.state === 'error' ? status.error : '');

  return (
    <View style={{gap: 10, marginTop: 6}} testID="tunnel-block">
      <Label>подключение в приложении</Label>
      <Body muted>Туннель AmneziaWG работает внутри этого приложения, отдельное VPN-приложение не нужно.</Body>
      {up ? (
        <Card>
          <KV k="состояние" v={status.name ? `подключено: ${status.name}` : 'подключено'} />
          <KV k="рукопожатие" v={handshakeAge(status.handshakeAt, now)} />
          <KV k="принято / передано" v={`${formatBytes(status.rx)} / ${formatBytes(status.tx)}`} />
        </Card>
      ) : null}
      {problem ? <Notice kind="error" text={problem} /> : null}
      {up || stopping ? (
        <Btn kind="ghost" title="отключить" onPress={disconnect} busy={stopping} disabled={stopping} testID="tunnel-disconnect" />
      ) : (
        <Btn
          title={starting ? 'подключаю…' : 'подключить в приложении'}
          onPress={() => connect(name, conf)}
          busy={starting}
          disabled={starting || !conf}
          testID="tunnel-connect"
        />
      )}
    </View>
  );
}
