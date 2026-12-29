import {Pressable, Text, View} from 'react-native';

import {PhaseBtn} from '../PhaseBtn';
import {useTheme} from '../theme';
import {Field, Label, Segmented, Sheet} from '../ui';
import {DeviceArt} from './DeviceArt';
import {KINDS, type DeviceKind} from './model';

/** Имя и устройство ключа. name пусто - ключ ещё не выпущен; cell - на каком своём сервере его выпустить (null - на обычном). */
export type Naming = {name: string | null; text: string; kind: DeviceKind; cell?: number | null};

const IDEAS: {text: string; kind: DeviceKind}[] = [
  {text: 'Мой телефон', kind: 'phone'},
  {text: 'Мой ноутбук', kind: 'laptop'},
  {text: 'Планшет', kind: 'tablet'},
];

/** Одно окно на два случая: выпустить ключ сразу с именем и переименовать старый. */
export function NameSheet({value, onChange, onClose, onSave, busy, targets = []}: {
  value: Naming | null;
  onChange: (next: Naming) => void;
  onClose: () => void;
  onSave: () => void;
  busy: boolean;
  /** Серверы, на которых есть место. */
  targets?: (number | null)[];
}) {
  const t = useTheme();
  const fresh = value?.name === null;
  return (
    <Sheet visible={!!value} onClose={onClose} title={fresh ? 'Новый ключ' : 'Имя ключа'}>
      {value ? (
        <>
          <View>
            <Field
              testID="label-text"
              label="Имя"
              value={value.text}
              onChangeText={text => onChange({...value, text: text.slice(0, 40)})}
              placeholder="Мой телефон"
              maxLength={40}
              autoCapitalize="sentences"
              returnKeyType="done"
            />
            <View style={{flexDirection: 'row', flexWrap: 'wrap', columnGap: 20}}>
              {IDEAS.map(idea => (
                <Pressable
                  key={idea.text}
                  accessibilityRole="button"
                  onPress={() => onChange({...value, ...idea})}
                  style={({pressed}) => ({minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1})}>
                  <Text style={{color: idea.text === value.text ? t.text : t.signalSoft, fontFamily: t.font.sans, fontSize: 15}}>{idea.text}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          <View style={{gap: 10}}>
            <Label>Устройство</Label>
            <View accessibilityRole="radiogroup" style={{flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: -14}}>
              {KINDS.map(k => {
                const chosen = k.id === value.kind;
                return (
                  <Pressable
                    key={k.id}
                    testID={`kind-${k.id}`}
                    accessibilityRole="radio"
                    accessibilityLabel={k.label}
                    accessibilityState={{selected: chosen}}
                    onPress={() => onChange({...value, kind: k.id})}
                    style={{flex: 1, alignItems: 'center', gap: 2, opacity: 1}}>
                    <DeviceArt kind={k.id} look="idle" chosen={chosen} size={48} />
                    <Text numberOfLines={1} adjustsFontSizeToFit style={{color: chosen ? t.text : t.muted, fontFamily: t.font.sans, fontSize: 13, lineHeight: 17}}>
                      {k.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          {fresh && targets.length > 1 ? (
            <View style={{gap: 4}}>
              <Label>Сервер</Label>
              <Segmented
                value={String(value.cell ?? '')}
                onChange={v => onChange({...value, cell: v ? Number(v) : null})}
                options={targets.map(n => ({value: String(n ?? ''), label: n === null ? 'vampn' : targets.filter(x => x !== null).length > 1 ? `свой ${n}` : 'свой'}))}
              />
            </View>
          ) : null}
          <View style={{marginTop: 8}}>
            <PhaseBtn loose title={fresh ? 'Создать' : 'Сохранить'} onPress={onSave} busy={busy} disabled={busy} testID="label-save" />
          </View>
        </>
      ) : null}
    </Sheet>
  );
}
