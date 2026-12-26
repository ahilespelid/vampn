import introHtml from '../src/intro/introHtml';
import {festiveJs} from '../src/sky/festive';
import {puppetJs} from '../src/sky/puppet';
import {skyHtml} from '../src/sky/skyHtml';

const {season} = new Function(`${festiveJs}; return festive;`)() as {season: (d: Date) => boolean};

test('наряд надет с 15 декабря по 14 января', () => {
  const on = (month: number, day: number) => season(new Date(2026, month - 1, day));
  expect([on(12, 14), on(12, 15), on(12, 31), on(1, 1), on(1, 14), on(1, 15), on(7, 1)]).toEqual([false, true, true, true, true, false, false]);
});

test.each([['нарядом', festiveJs], ['крыланом', puppetJs]])('заставка собрана с теми же %s, что на шаре', (_name, js) => {
  const code = js.replace(/\r\n/g, '\n');
  expect(skyHtml.replace(/\r\n/g, '\n')).toContain(code);
  expect(introHtml).toContain(code);
});
