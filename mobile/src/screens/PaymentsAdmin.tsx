import {useCallback, useEffect, useState} from 'react';
import {View} from 'react-native';

import type {Order} from '../api';
import {useAuth} from '../auth';
import {describeError, formatDate} from '../format';
import {monthsLabel, ORDER_STATUS, rub} from '../purchase';
import {Body, Card, Empty, ErrorNote, Label} from '../ui';

/** Оплаты для суперадмина: деньги приходят через Т-Банк сами, проверять нечего. */
export function PaymentsAdmin() {
  const {api} = useAuth();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const out = await api.adminOrders();
      setOrders(out.orders.filter(o => o.status !== 'created' && o.status !== 'cancelled'));
    } catch (e) {
      setError(describeError(e));
    }
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <View style={{gap: 12}} testID="payments-admin">
      {error ? <ErrorNote text={error} /> : null}
      <Label>оплаты</Label>
      {orders?.length === 0 ? <Empty text="Оплат пока нет" /> : null}
      {orders?.map(o => (
        <Card key={o.id} style={{gap: 4}}>
          <View testID={`order-${o.id}`} style={{flexDirection: 'row', justifyContent: 'space-between', gap: 8}}>
            <Body weight="700" style={{flex: 1}}>
              {o.email ?? o.account ?? '—'}
            </Body>
            <Body weight="700">{rub(o.amount)}</Body>
          </View>
          <Body muted style={{fontSize: 14, lineHeight: 20}}>
            {[monthsLabel(o.months), ORDER_STATUS[o.status], formatDate(o.checked_at ?? o.created_at)].join(', ')}
          </Body>
        </Card>
      ))}
    </View>
  );
}
