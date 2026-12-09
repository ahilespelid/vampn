import {canPay, formatCard, formatPhone, monthsLabel, mustPayFirst, rub, setDraftMonths, subscriptionLabel, takeDraftMonths} from '../src/purchase';

const acc = (state: string, paid: string | null = null) =>
  ({name: 'k', role: 'user', subscription: {state, paid_until: paid, exempt: state === 'exempt'}}) as never;

test('цены и сроки по-русски', () => {
  expect(rub(250)).toBe('250 ₽');
  expect(rub(2160)).toBe('2 160 ₽');
  expect([1, 3, 5, 12, 21, 22, 11].map(monthsLabel)).toEqual(['1 месяц', '3 месяца', '5 месяцев', '12 месяцев', '21 месяц', '22 месяца', '11 месяцев']);
});

test('реквизиты читаются: карта четвёрками, телефон с разделителями', () => {
  expect(formatCard('2200700012345678')).toBe('2200 7000 1234 5678');
  expect(formatPhone('+79123456789')).toBe('+7 912 345-67-89');
  expect(formatPhone(null)).toBe('');
});

test('состояние подписки ключа и кнопка оплаты', () => {
  expect(subscriptionLabel({state: 'active', paid_until: '2027-03-09T10:00:00Z', exempt: false})).toMatch(/^оплачено до \d\d\.0[23]\.2027$/);
  expect(subscriptionLabel({state: 'exempt', paid_until: null, exempt: true})).toBe('без подписки');
  expect(subscriptionLabel({state: 'unpaid', paid_until: null, exempt: false})).toBe('подписка не оплачена');
  expect(canPay(acc('admin'))).toBe(false);
  expect(canPay(acc('exempt'))).toBe(false);
  expect(canPay(acc('suspended'))).toBe(true);
  expect(canPay(acc('active', '2027-01-01T00:00:00Z'))).toBe(true);
});

test('приложение закрыто оплатой только для нового покупателя, у которого все ключи ждут чека', () => {
  expect(mustPayFirst(null)).toBe(false);
  expect(mustPayFirst({email: 'a', role: 'user', accounts: [acc('pending')]})).toBe(true);
  expect(mustPayFirst({email: 'a', role: 'user', accounts: [acc('pending'), acc('active', '2027-01-01T00:00:00Z')]})).toBe(false);
  expect(mustPayFirst({email: 'a', role: 'user', accounts: [acc('suspended')]})).toBe(false);
  expect(mustPayFirst({email: 'a', role: 'user', accounts: []})).toBe(false);
});

test('выбранный до входа тариф забирается один раз', () => {
  setDraftMonths(12);
  expect(takeDraftMonths()).toBe(12);
  expect(takeDraftMonths()).toBeNull();
});
