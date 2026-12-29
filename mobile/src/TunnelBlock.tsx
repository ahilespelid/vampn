import {useEffect, useState} from 'react';
import {Share, View} from 'react-native';

import {formatBytes, handshakeAge, tunnelWarning} from './tunnel';
import {useTunnel} from './useTunnel';
import {Body, Btn, Card, KV, Label, Notice} from './ui';
import {useAwake} from './awake';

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
  const awake = useAwake();
  const {available, status, busy, error, connect, disconnect, upSince, log, logBusy, loadLog, hideLog} = useTunnel();
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!awake || status.state !== 'up') {
      return undefined;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status.state, awake]);

  if (!available) {
    return (
      <Body muted>
        Подключение прямо в приложении есть только в собранной версии (APK или IPA), в Expo Go его нет.
      </Body>
    );
  }

  const up = status.state === 'up';
  const starting = busy === 'connect' || status.state === 'connecting';
  const stopping = busy === 'disconnect' || status.state === 'disconnecting';
  const problem = error || (status.state === 'error' ? status.error : '');
  const warning = problem ? '' : tunnelWarning(status, upSince, now);

  return (
    <View style={{gap: 10, marginTop: 6}} testID="tunnel-block">
      <Label>подключение в приложении</Label>
      <Body muted>VPN работает внутри этого приложения, другое не нужно.</Body>
      {up ? (
        <Card>
          <KV k="состояние" v={status.name ? `подключено: ${status.name}` : 'подключено'} />
          <KV k="рукопожатие" v={handshakeAge(status.handshakeAt, now)} />
          <KV k="принято / передано" v={`${formatBytes(status.rx)} / ${formatBytes(status.tx)}`} />
        </Card>
      ) : null}
      {problem ? <Notice kind="error" text={problem} /> : null}
      {warning ? <Notice kind="error" text={warning} /> : null}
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
      {log === null ? (
        <Btn kind="ghost" small title="журнал туннеля" onPress={loadLog} busy={logBusy} disabled={logBusy} testID="tunnel-log" />
      ) : (
        <View style={{gap: 8}} testID="tunnel-log-view">
          <Card>
            <Body mono selectable style={{fontSize: 11, lineHeight: 15}}>
              {log}
            </Body>
          </Card>
          <Btn kind="ghost" small title="обновить журнал" onPress={loadLog} busy={logBusy} disabled={logBusy} testID="tunnel-log-refresh" />
          <Btn kind="ghost" small title="поделиться журналом" onPress={() => Share.share({message: log}).catch(() => undefined)} testID="tunnel-log-share" />
          <Btn kind="ghost" small title="скрыть журнал" onPress={hideLog} testID="tunnel-log-hide" />
        </View>
      )}
    </View>
  );
}
