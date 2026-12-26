// Вместо камеры - картинка с QR-кодом: снимок экрана или сохранённый файл.
// @ts-nocheck
import {useState} from 'react';
import {Pressable, Text, View} from 'react-native-web';
import {call} from './host';

export const CameraType = {Back: 'back', Front: 'front'};

export function Camera({style, onReadCode}) {
  const [note, setNote] = useState('');
  const pick = async () => {
    setNote('');
    try {
      const text = await call('qr.pick');
      if (text) onReadCode?.({nativeEvent: {codeStringValue: text}});
    } catch (e) {
      setNote(e.message);
    }
  };
  return (
    <View style={[style, {alignItems: 'center', justifyContent: 'center', gap: 10, padding: 20}]}>
      <Pressable onPress={pick} accessibilityRole="button" style={{minHeight: 48, paddingHorizontal: 22, justifyContent: 'center', borderWidth: 1, borderColor: '#d9b45b88'}}>
        <Text style={{color: '#e6c777', fontSize: 16}}>Выбрать картинку</Text>
      </Pressable>
      {note ? <Text style={{color: '#ff8a8d', textAlign: 'center'}}>{note}</Text> : null}
    </View>
  );
}
