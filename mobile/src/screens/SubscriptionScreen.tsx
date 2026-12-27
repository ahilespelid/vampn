import {useCallback, useEffect, useState} from 'react';
import {View} from 'react-native';

import type {Order, PayKind, Plan} from '../api';
import {useAuth} from '../auth';
import {Icon} from '../icons';
import {KEY_LIMIT} from '../keysModel';
import {DEFAULT_PLANS, formatDay, monthsLabel, ORDER_STATUS, planNote, rub, subscriptionInfo} from '../purchase';
import {useTheme} from '../theme';
import {Body, Heading, Label, Notice, Page, Row} from '../ui';

const INCLUDED = ['VPN-серверы vampn, страну выбираете сами', `До ${KEY_LIMIT} ключей: себе и близким`, 'Работает на телефоне и компьютере'];

/** «Перевод по карте или СБП, либо Alipay»: только то, что сервер сейчас принимает. */
function waysLabel(methods: PayKind[] | null): string {
  const ways = methods?.map(m => (m === 'alipay' ? 'через Alipay' : 'переводом по карте или СБП')) ?? [];
  return ways.length ? `Оплатить можно ${ways.join(' и ')}. ` : '';
}

/** Подписка человека: что с ней сейчас, продлить на срок, что она даёт и прошлые платежи. */
export function SubscriptionScreen({onBack}: {onBack: () => void}) {
  const t = useTheme();
  const {api, user, openPaywall, paywall} = useAuth();
  const info = subscriptionInfo(user);
  const payable = !!info?.pay;
  const [plans, setPlans] = useState<Plan[]>(DEFAULT_PLANS);
  /** null - сервер ещё не ответил или не умеет отвечать, чем платить. */
  const [methods, setMethods] = useState<PayKind[] | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const closed = methods?.length === 0;
  // бесплатный ключ: пока платить нечем, тарифы не показываем
  const free = info?.state === 'free';
  const offer = payable && (!free || !!methods?.length);

  const load = useCallback(() => {
    if (payable) {
      api
        .plans()
        .then(out => {
          if (out.plans.length) {
            setPlans(out.plans);
          }
          setMethods(out.methods ?? null);
        })
        .catch(() => undefined);
    }
    api
      .myOrders()
      .then(out => setOrders(out.orders.filter(o => o.receipt && o.status !== 'cancelled')))
      .catch(() => undefined);
  }, [api, payable]);
  // окно оплаты закрылось: там мог появиться новый платёж
  const paying = !!paywall;
  useEffect(() => {
    if (!paying) {
      load();
    }
  }, [load, paying]);

  return (
    <Page title="Подписка" back={onBack}>
      {info ? (
        <View testID="subscription-state" style={{gap: 4}}>
          <Heading size={23}>{info.title}</Heading>
          {info.note ? <Body muted>{info.note}</Body> : null}
        </View>
      ) : null}

      {info?.pay && offer ? (
        <View>
          <Label>{info.state === 'active' ? 'продлить на срок' : 'выберите срок'}</Label>
          {plans.map(p => (
            <Row key={p.months} title={monthsLabel(p.months)} note={planNote(p, plans)} value={rub(p.total)} disabled={closed} onPress={() => openPaywall(info.pay, p.months)} testID={`subscribe-${p.months}`} />
          ))}
          <View style={{marginTop: 14}}>
            {closed ? (
              <Notice kind="info" text="Оплата пока не работает. Попробуйте позже" />
            ) : (
              <Body muted>{waysLabel(methods)}Срок прибавится сразу, как загрузите чек. Сами деньги не списываем.</Body>
            )}
          </View>
        </View>
      ) : null}

      {free ? <Row title="Ввести код доступа" onPress={() => openPaywall(info?.pay)} testID="subscription-code" /> : null}

      {free && !offer ? null : (
        <View style={{gap: 12}}>
          <Label>что входит</Label>
          {INCLUDED.map(line => (
            <View key={line} style={{flexDirection: 'row', gap: 12}}>
              <View style={{paddingTop: 1}}>
                <Icon name="check" size={20} color={t.signalSoft} />
              </View>
              <Body style={{flex: 1, fontSize: 16}}>{line}</Body>
            </View>
          ))}
        </View>
      )}

      {orders.length ? (
        <View testID="subscription-orders" style={{gap: 14}}>
          <Label>платежи</Label>
          {orders.map(o => (
            <View key={o.id} style={{flexDirection: 'row', gap: 16}}>
              <View style={{flex: 1}}>
                <Body style={{fontSize: 16}}>{monthsLabel(o.months)}</Body>
                <Body muted>{[formatDay(o.created_at), ORDER_STATUS[o.status]].filter(Boolean).join(', ')}</Body>
              </View>
              <Body style={{fontSize: 16}}>{rub(o.amount)}</Body>
            </View>
          ))}
        </View>
      ) : null}
    </Page>
  );
}
