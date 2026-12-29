import {Image, View} from 'react-native';

import batArt from './sky/batArt';
import {useSky} from './sky/Sky';

/**
 * Мордочка нашего крылана - тот же рисунок, что живёт на шаре: девочка цветная, мальчик серый.
 * Стоит в аватарке «Настроек» и на кнопке «отправить крылана на планету» (faded - он на планете, бледный).
 */
export function BatFace({size, faded}: {size: number; faded?: boolean}) {
  const {bat} = useSky();
  const k = size / 52;
  return (
    <View style={{width: size, height: size, borderRadius: size / 2, overflow: 'hidden', opacity: faded ? 0.45 : 1}}>
      <Image
        source={{uri: batArt.still}}
        style={{position: 'absolute', width: 130 * k, height: 130 * k, left: -39 * k, top: -28 * k, filter: bat === 'she' && !faded ? undefined : 'grayscale(1) brightness(.75)'}}
      />
    </View>
  );
}
