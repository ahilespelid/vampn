import {useEffect, useRef, useState} from 'react';
import {Pressable, Text, View} from 'react-native';

import {useAuth} from './auth';
import {choices, loadPlaces, placesOf, savePlaces, type Place} from './countries';
import {confList} from './failover';
import {Flag} from './Flag';
import {describeError} from './format';
import {Icon} from './icons';
import {loadKeyCells, onKeyCellChange, saveKeyCell} from './keyCells';
import {frameBg} from './keys/Frame';
import {fontStyle, useTheme} from './theme';
import {Body, Notice, Sheet} from './ui';

const FLAG = 30;

function Mark({country, width = FLAG}: {country: string | null; width?: number}) {
  const t = useTheme();
  return country ? (
    <Flag code={country} width={width} />
  ) : (
    <View style={{width: width === FLAG ? FLAG : undefined, alignItems: 'center'}}>
      <Icon name="globe" size={width === FLAG ? 22 : 18} color={t.gold} />
    </View>
  );
}

/**
 * Страна подключения: маленькая кнопка в правом верхнем углу и список. «Авто» - сервер выбирается сам. Выбор хранится там же, где выбор
 * сервера у ключа (keyCells), и действует на этом устройстве; включённый VPN переподключается сам.
 * shareId - ключ передал другой человек: его серверы берутся через передачу.
 */
export function CountryPicker({name, shareId}: {name: string; shareId?: number}) {
  const t = useTheme();
  const {api} = useAuth();
  const [places, setPlaces] = useState<Place[]>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const current = useRef(name);
  current.current = name;

  useEffect(() => {
    let active = true;
    const read = () =>
      loadKeyCells().then(cells => {
        if (active) {
          setChosen(cells[name] ?? null);
        }
      });
    read();
    setPlaces([]);
    loadPlaces(name).then(list => {
      if (active) {
        setPlaces(now => (now.length ? now : list));
      }
    });
    const off = onKeyCellChange(changed => {
      if (changed === name) {
        read();
      }
    });
    return () => {
      active = false;
      off();
    };
  }, [name]);

  const show = async () => {
    setOpen(true);
    setError('');
    setLoading(true);
    try {
      const known = await loadPlaces(name);
      if (known.length && current.current === name) {
        setPlaces(known);
      }
      const fresh = placesOf(confList(shareId === undefined ? await api.keyLink(name) : await api.shareConf(shareId)));
      if (current.current === name) {
        setPlaces(fresh);
      }
      await savePlaces(name, fresh);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  };

  const pick = async (cell: number | null) => {
    setOpen(false);
    if (cell !== chosen) {
      setChosen(cell);
      await saveKeyCell(name, cell);
    }
  };

  const list = choices(places);
  const now = chosen === null ? null : list.find(c => c.cells.includes(chosen)) ?? {title: `Сервер ${chosen}`, country: null};
  const title = now ? now.title : 'Авто';

  const option = (id: string, label: string, mark: string | null, selected: boolean, cell: number | null, note?: string) => (
    <Pressable
      key={id}
      testID={`country-${id}`}
      accessibilityRole="radio"
      accessibilityState={{selected}}
      accessibilityLabel={label}
      onPress={() => pick(cell)}
      style={({pressed}) => ({minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 14, borderBottomWidth: 1, borderBottomColor: t.border, opacity: pressed ? 0.6 : 1})}>
      <Mark country={mark} />
      <View style={{flex: 1, paddingVertical: 8}}>
        <Text style={{color: t.text, ...fontStyle(t, 'sans', selected ? '600' : '400'), fontSize: 17, lineHeight: 23}}>{label}</Text>
        {note ? <Body muted style={{fontSize: 14, lineHeight: 19}}>{note}</Body> : null}
      </View>
      {selected ? <Icon name="check" size={20} color={t.signalSoft} /> : null}
    </Pressable>
  );

  return (
    <>
      <Pressable
        testID="home-country"
        accessibilityRole="button"
        accessibilityLabel={`Страна: ${title}. Выбрать другую`}
        onPress={show}
        hitSlop={6}
        style={({pressed}) => ({
          alignSelf: 'flex-end',
          marginRight: 16,
          maxWidth: '60%',
          minHeight: 36,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingLeft: 10,
          paddingRight: 7,
          borderWidth: 1,
          borderColor: t.goldLine,
          borderRadius: 11,
          backgroundColor: `${frameBg(t)}d9`,
          opacity: pressed ? 0.7 : 1,
        })}>
        <Mark country={now?.country ?? null} width={22} />
        <Text numberOfLines={1} style={{flexShrink: 1, color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 14, lineHeight: 19}}>{title}</Text>
        <Icon name="next" size={14} color={t.muted} />
      </Pressable>

      <Sheet visible={open} onClose={() => setOpen(false)} title="Страна">
        <View accessibilityRole="radiogroup">
          {option('auto', 'Авто', null, chosen === null, null, 'Сами подберём рабочий сервер')}
          {list.map(c => option(c.id, c.title, c.country, chosen !== null && c.cells.includes(chosen), chosen !== null && c.cells.includes(chosen) ? chosen : c.cells[0]))}
        </View>
        {loading && !list.length ? <Body muted>Загружаем страны…</Body> : null}
        {error && !list.length ? <Notice kind="error" text={error} /> : null}
      </Sheet>
    </>
  );
}
