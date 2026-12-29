import {Platform, Share} from 'react-native';

import {getNativeVampnFiles} from '../specs/NativeVampnFiles';
import type {VampnFile} from './api';
import {qrPng} from './qrPng';

/** Ссылка на ключ: с vampn на Android откроет приложение, без него - кабинет на сайте. */
export function shareWebLink(file: Pick<VampnFile, 'server' | 'code'>): string {
  const code = file.code.replace(/^vampn:\/\/share\//, '');
  return `${file.server.replace(/\/+$/, '')}/share/${code}`;
}

/** Текст сообщения с ключом (для мессенджера, если файлом не вышло). */
export function shareMessage(file: Pick<VampnFile, 'server' | 'code' | 'expires_at'>): string {
  const until = file.expires_at ? new Date(file.expires_at).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long'}) : '';
  return `Ключ VPN vampn для вас: ${shareWebLink(file)}\nОткройте ссылку или в приложении vampn нажмите «Ключи», «Мне прислали» и вставьте ${file.code}${until ? `, она действует до ${until}` : ''}.`;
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

const pictureName = (title: string) => `vampn-${title.replace(/[\\/:*?"<>|\s]+/g, '-')}.png`;

/** Скачать картинку с QR-кодом: в телефоне - в «Фото», на компьютере - куда скажет человек. false - передумали. */
export async function saveQrPicture(rows: boolean[][], title: string): Promise<boolean> {
  return (await getNativeVampnFiles()?.saveImage(pictureName(title), qrPng(rows))) ?? false;
}

/** Отправить картинку с QR-кодом через меню «Поделиться» (телефон). */
export async function shareQrPicture(rows: boolean[][], title: string): Promise<boolean> {
  return (await getNativeVampnFiles()?.shareFile(pictureName(title), qrPng(rows), 'image/png', 'QR-код ключа')) ?? false;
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

/** Есть ли сканер QR-кода: пока только Android (на iPhone и компьютере кнопки нет). */
export function canScanQr(): boolean {
  return Platform.OS === 'android' && getNativeVampnFiles() !== null;
}

/** Отсканировать QR-код: его текст или null (закрыли). Ошибка - сканера на телефоне нет. */
export async function scanQr(): Promise<string | null> {
  const native = getNativeVampnFiles();
  return native ? native.scanQr() : null;
}
