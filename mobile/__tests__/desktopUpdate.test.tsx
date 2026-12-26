import {act, create, type ReactTestRenderer} from 'react-test-renderer';

import {DesktopUpdate} from '../src/DesktopUpdate';
import {getNativeVampnDesktop} from '../specs/NativeVampnDesktop';

jest.mock('../specs/NativeVampnDesktop', () => ({getNativeVampnDesktop: jest.fn()}));

const updateOffer = jest.fn();
const updateNow = jest.fn(async () => undefined);
let tree: ReactTestRenderer;

const draw = async (offer: string | null) => {
  updateOffer.mockResolvedValue(offer);
  await act(async () => {
    tree = create(<DesktopUpdate />);
  });
  return tree.root.findAll(n => n.props.testID === 'desktop-update' && !!n.props.onPress);
};

beforeEach(() => {
  jest.useFakeTimers();
  updateNow.mockClear();
  (getNativeVampnDesktop as jest.Mock).mockReturnValue({openPage: jest.fn(), updateOffer, updateNow});
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

test('новой версии нет - ничего не видно', async () => {
  expect(await draw(null)).toHaveLength(0);
});

test('вышла новая версия: нажатие ставит её', async () => {
  const [button] = await draw('{"version":"0.2.3","progress":null}');
  expect(button.props.accessibilityLabel).toBe('Обновить до версии 0.2.3');
  await act(async () => button.props.onPress());
  expect(updateNow).toHaveBeenCalledTimes(1);
});

test('пока качается - проценты, нажать нельзя', async () => {
  const [button] = await draw('{"version":"0.2.3","progress":40}');
  expect(button.props.disabled).toBe(true);
  expect(JSON.stringify(tree.toJSON())).toContain('40');
});

test('на телефоне квадратика нет', async () => {
  (getNativeVampnDesktop as jest.Mock).mockReturnValue(null);
  expect(await draw('{"version":"0.2.3","progress":null}')).toHaveLength(0);
});
