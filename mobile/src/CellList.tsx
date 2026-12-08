import {Pressable, View} from 'react-native';

import type {Cell} from './api';
import {cellChoice, cellTone} from './servers';
import {useTheme} from './theme';
import {Body, Empty, Pill} from './ui';

/** Значение «автоматически»: vampn сам выберет самую свободную из готовых ячеек. */
export const CELL_AUTO = 'auto';

type Props = {
  cells: Cell[];
  /** Номер выбранной ячейки строкой, CELL_AUTO или пустая строка, если ничего не выбрано. */
  value: string;
  onChange: (v: string) => void;
  /** Добавить первой строкой «автоматически». */
  auto?: boolean;
  /** Ячейка, где человек уже живёт: её выбрать нельзя. */
  exclude?: number | null;
  /** Из него складываются testID строк: `${testIDPrefix}-N` и `${testIDPrefix}-auto`. */
  testIDPrefix?: string;
};

/**
 * Список ячеек для выбора, куда положить нового пользователя или куда переносить: имя, адрес, сколько людей уже есть и сколько можно.
 * Ячейки, которые не готовы или заполнены, видны, но недоступны, и в строке сказано почему.
 */
export function CellList({cells, value, onChange, auto, exclude, testIDPrefix = 'cell-pick'}: Props) {
  const t = useTheme();
  if (cells.length === 0) {
    return <Empty text="Ячеек нет." />;
  }

  const row = (id: string, title: string, line: string, enabled: boolean, badge: {text: string; tone: 'ok' | 'signal' | 'muted'} | null) => {
    const on = id === value;
    return (
      <Pressable
        key={id}
        testID={`${testIDPrefix}-${id}`}
        accessibilityRole="radio"
        accessibilityLabel={title}
        accessibilityState={{selected: on, disabled: !enabled}}
        disabled={!enabled}
        onPress={enabled ? () => onChange(id) : undefined}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          minHeight: 56,
          padding: 12,
          borderRadius: t.radius.m,
          borderWidth: on ? 2 : 1,
          borderColor: on ? t.signal : t.border,
          backgroundColor: t.surface,
          opacity: enabled ? 1 : 0.5,
        }}>
        <View style={{flex: 1}}>
          <Body weight="700">{title}</Body>
          <Body muted style={{fontSize: 12, lineHeight: 18}}>
            {line}
          </Body>
        </View>
        {on ? <Pill text="выбрана" tone="signal" /> : badge ? <Pill text={badge.text} tone={badge.tone} /> : null}
      </Pressable>
    );
  };

  const anyFree = cells.some(c => cellChoice(c).ok && c.cell !== exclude);

  return (
    <View accessibilityRole="radiogroup" style={{gap: 8}}>
      {auto ? row(CELL_AUTO, 'Автоматически', 'самая свободная из готовых ячеек', anyFree, null) : null}
      {cells.map(c => {
        const choice = cellChoice(c);
        const here = c.cell === exclude;
        const enabled = choice.ok && !here;
        const line = `№${c.cell}${c.ip ? ` · ${c.ip}` : ''} · людей ${c.users} из ${c.limit}`;
        const badge = here ? {text: 'сейчас здесь', tone: 'muted' as const} : choice.ok ? null : {text: choice.reason, tone: cellTone(c.state) === 'signal' ? ('signal' as const) : ('muted' as const)};
        return row(String(c.cell), c.name, line, enabled, badge);
      })}
    </View>
  );
}
