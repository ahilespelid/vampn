import {launchImageLibrary} from 'react-native-image-picker';

export type PickedReceipt = {base64: string; mime: string; uri: string; size: number};

/**
 * Скриншот чека из галереи: системный выбор фото (без запроса доступа ко всей галерее),
 * уменьшенный до 1800 px и в JPEG (на iPhone HEIC превращается в JPEG). null - человек передумал.
 */
export async function pickReceipt(): Promise<PickedReceipt | null> {
  const res = await launchImageLibrary({
    mediaType: 'photo',
    includeBase64: true,
    maxWidth: 1800,
    maxHeight: 1800,
    quality: 0.8,
    selectionLimit: 1,
    assetRepresentationMode: 'compatible',
  });
  if (res.didCancel) {
    return null;
  }
  if (res.errorCode) {
    throw new Error(res.errorMessage || 'Не удалось открыть галерею');
  }
  const asset = res.assets?.[0];
  if (!asset?.base64) {
    throw new Error('Картинка не прочиталась, выберите другую');
  }
  return {base64: asset.base64, mime: asset.type || 'image/jpeg', uri: asset.uri || '', size: asset.fileSize || 0};
}
