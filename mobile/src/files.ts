import {Share} from 'react-native';

import {getNativeVampnFiles} from '../specs/NativeVampnFiles';
import type {VampnFile} from './api';

/** Ссылка на ключ: с vampn на Android откроет приложение, без него - кабинет на сайте. */
export function shareWebLink(file: Pick<VampnFile, 'server' | 'code'>): string {
  const code = file.code.replace(/^vampn:\/\/share\//, '');
  return `${file.server.replace(/\/+$/, '')}/share/${code}`;
}

/** Текст сообщения с ключом (для мессенджера, если файлом не вышло). */
export function shareMessage(file: Pick<VampnFile, 'server' | 'code' | 'expires_at'>): string {
  const until = file.expires_at ? new Date(file.expires_at).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long'}) : '';
  return `Ключ VPN vampn для вас: ${shareWebLink(file)}\nОткройте ссылку или в приложении vampn нажмите «Ключи», «Добавить по коду» и вставьте ${file.code}${until ? `, она действует до ${until}` : ''}.`;
}

/**
 * Отправить файл ключа .vampn через «Поделиться». Без нативного модуля (Expo Go) - ссылкой и кодом в сообщении.
 * true - меню показано.
 */
export async function shareVampnFile(file: VampnFile, filename: string): Promise<boolean> {
  const native = getNativeVampnFiles();
  if (native) {
    return native.shareFile(filename, JSON.stringify(file, null, 2), 'application/json', 'Ключ vampn');
  }
  await Share.share({message: shareMessage(file)});
  return true;
}

/** Выгрузить .conf для AmneziaVPN файлом (или текстом, если файлом нельзя). */
export async function shareConfFile(title: string, conf: string): Promise<boolean> {
  const native = getNativeVampnFiles();
  const name = `${title.replace(/[^\p{L}\p{N}._-]+/gu, '-') || 'vampn'}.conf`;
  if (native) {
    return native.shareFile(name, conf.endsWith('\n') ? conf : `${conf}\n`, 'text/plain', 'Ключ для AmneziaVPN');
  }
  await Share.share({message: conf});
  return true;
}

/** Выбрать файл .vampn: его текст или null (отменили, или нет нативного модуля). */
export async function pickKeyFile(): Promise<string | null> {
  const native = getNativeVampnFiles();
  return native ? native.pickFile() : null;
}

export function canPickFiles(): boolean {
  return getNativeVampnFiles() !== null;
}

/** С чем открыли приложение (ссылка на ключ, файл .vampn, текст из «Поделиться»); null - ни с чем. */
export async function takeIncoming(): Promise<string | null> {
  const native = getNativeVampnFiles();
  if (!native) {
    return null;
  }
  try {
    return await native.takeIncoming();
  } catch {
    return null;
  }
}
