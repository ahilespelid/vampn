import {useCallback, useEffect, useState} from 'react';
import {Pressable, View} from 'react-native';

import type {KeyConf} from './api';
import {useAuth} from './auth';
import {confList} from './failover';
import {describeError} from './format';
import {cellTitle, loadKeyCells, onKeyCellChange, saveKeyCell} from './keyCells';
import {useTheme} from './theme';
import {tunnelAvailable} from './tunnel';
import {Body, Btn, Notice, Sheet} from './ui';

/**
 * Кнопка «ячейка: авто» у ключа и окно выбора: «авто» (основная первой, при сбое - запасные) или одна ячейка.
 * Выбор - только на этом устройстве: им пользуется встроенный туннель (на сервере ничего не меняется).
 * shareId - принятый от друга ключ: список ячеек берётся через передачу.
 */
export function KeyCellButton({name, title, shareId}: {name: string; title?: string; shareId?: number}) {
  const t = useTheme();
  const {api} = useAuth();
  const [chosen, setChosen] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [confs, setConfs] = useState<KeyConf[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(() => {
    loadKeyCells().then(all => setChosen(all[name] ?? null));
  }, [name]);

  useEffect(() => {
    refresh();
    return onKeyCellChange(changed => {
      if (changed === name) {
        refresh();
      }
    });
  }, [name, refresh]);

  const show = async () => {
    setOpen(true);
    setError('');
    setLoading(true);
    try {
      const token = shareId !== undefined ? await api.shareConf(shareId) : await api.keyLink(name);
      setConfs(confList(token).filter(c => c.cell > 0));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  };

  const pick = async (cell: number | null) => {
    setChosen(cell);
    await saveKeyCell(name, cell);
    setOpen(false);
  };

  if (!tunnelAvailable()) {
    return null;
  }
  const label = chosen === null ? 'авто' : cellTitle(confs.find(c => c.cell === chosen) ?? {cell: chosen, name: null});
  return (
    <>
      <Btn small kind="ghost" icon="globe" title={`ячейка: ${label}`} onPress={show} testID={`key-cell-${name}`} />
      <Sheet visible={open} onClose={() => setOpen(false)} title={`Ячейка ключа ${title || name}`}>
        <Body muted>
          Через какую ячейку (сервер) идёт VPN этим ключом на этом телефоне. «Авто» - основная первой, а если она не отвечает,
          приложение само переходит на запасные. Выбранная ячейка - только она, без перехода. На сервере и на других устройствах
          ничего не меняется; включённый VPN переподключится сам.
        </Body>
        {error ? <Notice kind="error" text={error} /> : null}
        <CellOption
          title="авто"
          subtitle="основная первой, при сбое - запасные"
          selected={chosen === null}
          onPress={() => pick(null)}
          testID="key-cell-auto"
          tone={t.text}
        />
        {loading ? <Body muted>Загружаю ячейки ключа…</Body> : null}
        {confs.map(c => (
          <CellOption
            key={c.cell}
            title={cellTitle(c)}
            subtitle={`${c.primary ? 'основная' : 'запасная'}${c.ip ? ` · ${c.ip}` : ''}`}
            selected={chosen === c.cell}
            onPress={() => pick(c.cell)}
            testID={`key-cell-pick-${c.cell}`}
            tone={t.text}
          />
        ))}
        {!loading && !error && confs.length === 0 ? (
          <Notice kind="info" text="Сервер не прислал список ячеек этого ключа: пока работает только «авто»." />
        ) : null}
        {chosen !== null && !loading && confs.length > 0 && !confs.some(c => c.cell === chosen) ? (
          <Notice kind="info" text={`Ячейки ${chosen} сейчас нет в списке (сервер не отвечает или её убрали): VPN подключится автоматически.`} />
        ) : null}
      </Sheet>
    </>
  );
}

function CellOption({
  title,
  subtitle,
  selected,
  onPress,
  testID,
  tone,
}: {
  title: string;
  subtitle: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
  tone: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{selected}}
      style={({pressed}) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: t.radius.m,
        borderWidth: 1,
        borderColor: selected ? t.goldLine : t.border,
        backgroundColor: selected ? `${t.gold}14` : t.surface,
        opacity: pressed ? 0.85 : 1,
      })}>
      <View
        style={{
          width: 18,
          height: 18,
          borderRadius: 9,
          borderWidth: 2,
          borderColor: selected ? t.gold : t.muted,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {selected ? <View style={{width: 8, height: 8, borderRadius: 4, backgroundColor: t.gold}} /> : null}
      </View>
      <View style={{flex: 1}}>
        <Body weight="700" style={{color: tone}}>
          {title}
        </Body>
        <Body muted style={{fontSize: 12, lineHeight: 17}}>
          {subtitle}
        </Body>
      </View>
    </Pressable>
  );
}
