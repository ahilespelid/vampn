import {useCallback, useEffect, useState} from 'react';
import {Pressable, Text, View} from 'react-native';

import type {Order, Plan} from '../api';
import {useAuth} from '../auth';
import {PhaseBtn} from '../PhaseBtn';
import {Icon} from '../icons';
import {Frame, frameBg} from '../keys/Frame';
import {KEY_LIMIT} from '../keysModel';
import {DEFAULT_PLANS, formatDay, monthsLabel, ORDER_STATUS, planNote, rub, subscriptionInfo} from '../purchase';
import {fontStyle, useTheme} from '../theme';
import {Body, Heading, Label, Notice, Page, Row} from '../ui';

const INCLUDED = ['VPN-серверы vampn, страну выбираете сами', `До ${KEY_LIMIT} ключей: себе и близким`, 'Работает на телефоне и компьютере'];

/** Срок: одна из плиток в ряд, выбранная обведена. */
function Term({plan, on, onPress}: {plan: Plan; on: boolean; onPress: () => void}) {
  const t = useTheme();
  return (
    <Pressable
      testID={`subscribe-${plan.months}`}
      accessibilityRole="radio"
      accessibilityLabel={`${monthsLabel(plan.months)}, ${rub(plan.total)}`}
      accessibilityState={{checked: on}}
      onPress={onPress}
      style={({pressed}) => ({flex: 1, minHeight: 84, alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: 16, borderWidth: on ? 2 : 1, borderColor: on ? t.signal : t.border, backgroundColor: frameBg(t), opacity: pressed ? 0.7 : 1})}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={{color: on ? t.text : t.muted, fontFamily: t.font.sans, fontSize: 15, lineHeight: 20}}>
        {monthsLabel(plan.months)}
      </Text>
      <Text numberOfLines={1} adjustsFontSizeToFit style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 18, lineHeight: 24}}>
        {rub(plan.total)}
      </Text>
    </Pressable>
  );
}

/** Платёж: когда, за что, сколько; отметка - только если с ним ещё не всё в порядке. */
function Payment({order}: {order: Order}) {
  const t = useTheme();
  const trouble = order.status === 'rejected';
  const until = order.period_until ? `до ${formatDay(order.period_until)}` : '';
  return (
    <View testID={`payment-${order.id}`} style={{flexDirection: 'row', gap: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: t.border}}>
      <View style={{flex: 1}}>
        <Body style={{fontSize: 16}}>{formatDay(order.created_at)}</Body>
        <Body muted>{[monthsLabel(order.months), trouble ? '' : until].filter(Boolean).join(', ')}</Body>
        {order.status === 'verified' ? null : <Body style={{fontSize: 14, color: trouble ? t.signalSoft : t.muted}}>{ORDER_STATUS[order.status]}</Body>}
      </View>
      <Body style={{fontSize: 16}}>{rub(order.amount)}</Body>
    </View>
  );
}

/** Подписка и оплата на одной странице: до какого числа, продлить, чем платить и прошлые платежи. */
export function SubscriptionScreen({onBack}: {onBack: () => void}) {
  const t = useTheme();
  const {api, user, openPaywall, paywall} = useAuth();
  const info = subscriptionInfo(user);
  const payable = !!info?.pay;
  const [plans, setPlans] = useState<Plan[]>(DEFAULT_PLANS);
  /** null - сервер ещё не ответил или не умеет отвечать, чем платить. */
  const [methods, setMethods] = useState<string[] | null>(null);
  /** null - ещё не загрузились. */
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [term, setTerm] = useState<number | null>(null);
  const closed = !!methods && !methods.includes('tbank');
  // бесплатные дни идут или ещё впереди: пока платить нечем, тарифы не показываем
  const free = info?.state === 'free' || !!(info?.state === 'pending' && user?.trial_days);
  const offer = payable && (!free || (!!methods && !closed));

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
      .then(out => {
        // брошенные счета - не платежи
        setOrders(out.orders.filter(o => o.status !== 'cancelled' && o.status !== 'created'));
        setOrdersFailed(false);
      })
      .catch(() => setOrdersFailed(true));
  }, [api, payable]);
  // окно оплаты закрылось: там мог появиться новый платёж
  const paying = !!paywall;
  useEffect(() => {
    if (!paying) {
      load();
    }
  }, [load, paying]);

  // срок - как в прошлый раз, пока человек не выбрал другой
  const last = orders?.[0];
  const plan = plans.find(p => p.months === (term ?? last?.months)) ?? plans[Math.floor(plans.length / 2)];

  return (
    <Page title="Подписка и оплата" back={onBack}>
      {info ? (
        <Frame testID="subscription-state">
          <View style={{gap: 4, paddingVertical: 8, paddingHorizontal: 4}}>
            <Heading size={23}>{info.title}</Heading>
            {info.note ? <Body muted>{info.note}</Body> : null}
          </View>
        </Frame>
      ) : null}

      {info?.pay && offer ? (
        <View style={{gap: 12}}>
          <Label>{info.state === 'active' ? 'продлить на срок' : 'выберите срок'}</Label>
          <View accessibilityRole="radiogroup" style={{flexDirection: 'row', gap: 10}}>
            {plans.map(p => (
              <Term key={p.months} plan={p} on={p.months === plan.months} onPress={() => setTerm(p.months)} />
            ))}
          </View>
          <Body muted style={{textAlign: 'center', minHeight: 21}}>{planNote(plan, plans) ?? ''}</Body>
        </View>
      ) : null}

      {offer && !closed ? (
        <View testID="pay-way" style={{gap: 4}}>
          <Label>способ оплаты</Label>
          <Body style={{fontSize: 17}}>Карта, СБП или QR</Body>
          <Body muted>Платёж на странице Т-Банка. Данные карты к нам не попадают.</Body>
        </View>
      ) : null}

      {info?.pay && offer ? (
        closed ? (
          <Notice kind="info" text="Оплата пока не работает. Попробуйте позже" />
        ) : (
          <View style={{gap: 12}}>
            <PhaseBtn loose title={`${info.state === 'active' ? 'Продлить' : 'Оплатить'} за ${rub(plan.total)}`} onPress={() => openPaywall(info.pay, plan.months)} testID="subscription-pay" />
            <Body muted style={{textAlign: 'center'}}>Сами деньги не списываем: каждый раз платите вы.</Body>
          </View>
        )
      ) : null}

      {free ? <Row title="Ввести код доступа" onPress={() => openPaywall(info?.pay)} testID="subscription-code" /> : null}

      {offer && info?.state !== 'active' ? (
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
      ) : null}

      {orders?.length || payable ? (
        <View testID="subscription-orders">
          <Label>платежи</Label>
          {orders?.map(o => <Payment key={o.id} order={o} />)}
          {orders?.length ? null : <Body muted style={{paddingVertical: 12}}>{orders ? 'Здесь появятся ваши платежи' : ordersFailed ? 'Не удалось загрузить платежи' : 'Загрузка…'}</Body>}
        </View>
      ) : null}
    </Page>
  );
}
