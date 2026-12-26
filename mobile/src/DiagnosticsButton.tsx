import {useState} from 'react';
import {Alert, Text} from 'react-native';
import {getNativeVampnFiles} from '../specs/NativeVampnFiles';
import {clearJournal, report} from './diagnostics';
import {useTheme} from './theme';
import {Body, Btn, Notice, Sheet} from './ui';

export function DiagnosticsButton() {
  const theme = useTheme();
  const [visible, show] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  async function load(clear = false) {
    setText('');
    setError('');
    try {
      if (clear) await clearJournal();
      setText(await report());
    } catch {
      setError('Не удалось открыть журнал. Попробуйте ещё раз.');
    }
  }

  async function share() {
    setError('');
    try {
      if (await getNativeVampnFiles()?.shareFile('vampn-diagnostics.txt', text, 'text/plain', 'Диагностика vampn')) return;
    } catch {
      // The preview stays selectable if the share sheet is unavailable.
    }
    setError('Не удалось открыть меню отправки. Скопируйте текст ниже.');
  }

  function confirm() {
    Alert.alert('Очистить журнал?', 'История событий на этом устройстве будет удалена. Сведения об установке останутся.', [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Очистить', style: 'destructive', onPress: () => load(true)},
    ]);
  }

  return (
    <>
      <Btn small kind="ghost" title="диагностика" testID="diagnostics" onPress={() => {show(true); load();}} />
      {visible && (
        <Sheet visible title="Диагностика" onClose={() => show(false)}>
          <Body muted>Журнал хранится на устройстве. Проверьте текст ниже перед отправкой. В файл попадёт только этот текст.</Body>
          <Btn title="поделиться журналом" testID="diagnostics-export" disabled={!text} onPress={share} />
          <Btn small kind="ghost" title="очистить журнал" disabled={!text} onPress={confirm} />
          {error ? <Notice kind="error" text={error} /> : null}
          <Text selectable style={{color: theme.text, fontFamily: theme.font.mono, fontSize: 13}}>{text}</Text>
        </Sheet>
      )}
    </>
  );
}
