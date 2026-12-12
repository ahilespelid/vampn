import React from 'react';
import {Text} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';

import {EpigraphCard, epigraphRows} from '../src/EpigraphCard';

const epigraph = {
  title: 'Название',
  author: 'Рама IIII',
  lines: ['первая строка', 'вторая строка', 'третья строка', '', 'четвёртая строка', 'последняя'],
  updated_at: null,
};

const texts = (r: ReactTestRenderer.ReactTestRenderer) =>
  r.root.findAll(n => (n.type as unknown) === Text || String(n.type).includes('Text')).map(n => [n.props.children].flat().join(''));

describe('EpigraphCard', () => {
  it('разбивает строки: строфы, номера строк, последняя строка', () => {
    const rows = epigraphRows(epigraph.lines);
    expect(rows.filter(r => r.gap)).toHaveLength(1);
    expect(rows.filter(r => !r.gap).map(r => r.index)).toEqual([0, 1, 2, 3, 4]);
    expect(rows.find(r => r.last)?.text).toBe('последняя');
  });

  it('свёрнута - первые строки; «читать целиком» раскрывает все, «свернуть» сворачивает', async () => {
    let r!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      r = ReactTestRenderer.create(<EpigraphCard epigraph={epigraph} />);
    });
    let all = texts(r).join('|');
    expect(all).toContain('Название');
    expect(all).toContain('Рама IIII');
    expect(all).toContain('вторая строка');
    expect(all).not.toContain('последняя');
    expect(all).toContain('читать целиком');

    await act(async () => {
      r.root.findByProps({testID: 'epigraph-toggle'}).props.onPress();
    });
    all = texts(r).join('|');
    expect(all).toContain('четвёртая строка');
    expect(all).toContain('последняя');
    expect(all).toContain('свернуть');

    await act(async () => {
      r.root.findByProps({testID: 'epigraph-toggle'}).props.onPress();
    });
    expect(texts(r).join('|')).not.toContain('последняя');
  });
});
