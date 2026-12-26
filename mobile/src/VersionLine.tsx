import {useEffect, useState} from 'react';

import {getNativeVampnDesktop} from '../specs/NativeVampnDesktop';
import {useAppUpdate} from './appUpdate';
import {Body} from './ui';

/** Какая версия vampn стоит: номер ставит сборка, руками его нигде не пишут. */
export function VersionLine() {
  const phone = useAppUpdate()?.installed?.version;
  const [computer, setComputer] = useState<string>();
  useEffect(() => {
    getNativeVampnDesktop()?.version().then(setComputer, () => undefined);
  }, []);
  const version = computer ?? phone;
  return version ? (
    <Body muted selectable testID="version" style={{fontSize: 14, textAlign: 'center'}}>
      Версия {version}
    </Body>
  ) : null;
}
