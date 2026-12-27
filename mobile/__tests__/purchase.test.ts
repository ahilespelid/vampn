import {canPay, DEFAULT_PLANS, formatCard, formatPhone, monthsLabel, mustPayFirst, planNote, rub, subscriptionInfo, subscriptionLabel} from '../src/purchase';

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


describe('подписка человека словами', () => {
  const now = new Date('2026-12-27T09:00:00Z').getTime();
  const user = (...accounts: never[]) => ({email: 'a', role: 'user', accounts}) as never;

  test('бесплатный доступ и суперадмин: платить нечего', () => {
    expect(subscriptionInfo(user(acc('exempt'), acc('exempt')), now)).toEqual({state: 'exempt', title: 'Бесплатный доступ', note: 'Без срока, платить ничего не нужно', due: false});
    expect(subscriptionInfo(user(acc('admin')), now)?.pay).toBeUndefined();
    expect(subscriptionInfo(null, now)).toBeNull();
  });

  test('оплачена: до какого числа, сколько осталось, когда пора платить', () => {
    expect(subscriptionInfo(user(acc('active', '2027-03-15T09:00:00Z')), now)).toMatchObject({title: 'Оплачена до 15 марта 2027', note: 'Осталось 78 дней', pay: 'k', due: false});
    expect(subscriptionInfo(user(acc('active', '2026-12-30T09:00:00Z')), now)).toMatchObject({note: 'Осталось 3 дня', due: true});
    expect(subscriptionInfo(user(acc('active', '2026-12-27T15:00:00Z')), now)?.note).toBe('Заканчивается сегодня');
  });

  test('главным показывается ключ, который требует оплаты', () => {
    expect(subscriptionInfo(user(acc('active', '2027-03-15T09:00:00Z'), acc('suspended')), now)).toMatchObject({title: 'Ключи отключены', due: true});
    expect(subscriptionInfo(user(acc('unpaid', '2026-12-01T09:00:00Z')), now)).toMatchObject({title: 'Срок закончился', note: 'Была оплачена до 1 декабря 2026'});
  });

  test('выгода срока против помесячной оплаты', () => {
    expect(DEFAULT_PLANS.map(p => planNote(p, DEFAULT_PLANS))).toEqual([undefined, '200 ₽ в месяц, дешевле на 150 ₽', '180 ₽ в месяц, дешевле на 840 ₽']);
  });
});

describe('бесплатный ключ при регистрации', () => {
  const user = {email: 'new@example.com', role: 'user', accounts: [{name: 'amber-fox', role: 'user', subscription: {state: 'free', paid_until: null, exempt: false}}]} as never;

  it('приложение открывается сразу, без экрана оплаты', () => {
    expect(mustPayFirst(user)).toBe(false);
  });

  it('подписка называется бесплатной и ничего не требует', () => {
    expect(subscriptionInfo(user)).toMatchObject({state: 'free', title: 'Бесплатный доступ', due: false, pay: 'amber-fox'});
  });
});
