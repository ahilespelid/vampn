import {getNativeVampnTunnel} from '../specs/NativeVampnTunnel';

import {deviceName} from './keys/model';

let known: string | null = null;

/** Заголовки, которыми приложение называет серверу своё устройство: один ключ работает на одном. В старой сборке их нет. */
export async function deviceHeaders(): Promise<Record<string, string>> {
  if (known === null) {
    try {
      known = (await getNativeVampnTunnel()?.deviceId?.()) || null;
    } catch {
      known = null;
    }
  }
  return known ? {'X-Vampn-Device': known, 'X-Vampn-Device-Name': encodeURIComponent(deviceName())} : {};
}
