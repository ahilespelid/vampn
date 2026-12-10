import {useCallback, useEffect, useState} from 'react';
import {Alert, Image, Pressable, View} from 'react-native';

import type {Order, OrderStatus, PayKind, PaymentMethod, PaymentMethodInput} from '../api';
import {useAuth} from '../auth';
import {describeError, formatDate} from '../format';
import {formatCard, formatPhone, monthsLabel, ORDER_STATUS, rub} from '../purchase';
import {useTheme} from '../theme';
import {Body, Btn, Card, Empty, ErrorNote, Field, KV, Label, Notice, Pill, Segmented, Sheet, Toggle} from '../ui';

type Filter = OrderStatus | 'all';

function OrderDetail({order, onChanged}: {order: Order; onChanged: () => void}) {
  const {api} = useAuth();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'' | 'verify' | 'reject'>('');
  const [error, setError] = useState('');
  const [imageFailed, setImageFailed] = useState(false);

  const verify = async () => {
    setBusy('verify');
    setError('');
    try {
      await api.adminVerifyOrder(order.id);
      onChanged();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy('');
    }
  };

  const reject = () =>
    Alert.alert(
      `Отклонить заказ № ${order.id}?`,
      `Срок этого заказа снимется. Если другого оплаченного срока нет, ключ «${order.account}» отключится, а человек при действиях с ключом попадёт на оплату.`,
      [
        {text: 'Отмена', style: 'cancel'},
        {
          text: 'Отклонить',
          style: 'destructive',
          onPress: async () => {
            setBusy('reject');
            setError('');
            try {
              await api.adminRejectOrder(order.id, reason.trim());
              onChanged();
            } catch (e) {
              setError(describeError(e));
            } finally {
              setBusy('');
            }
          },
        },
      ],
    );

  return (
    <View style={{gap: 12}}>
      <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
        <Pill text={ORDER_STATUS[order.status]} tone={order.status === 'receipt_uploaded' ? 'signal' : order.status === 'verified' ? 'ok' : 'muted'} />
      </View>
      {error ? <Notice kind="error" text={error} /> : null}
      {order.receipt ? (
        imageFailed ? (
          <Notice kind="error" text="Чек не загрузился: проверьте связь и откройте заказ ещё раз." />
        ) : (
          <Image
            source={api.receiptSource(order.id)}
            style={{width: '100%', height: 440, borderRadius: 12}}
            resizeMode="contain"
            onError={() => setImageFailed(true)}
            testID="order-receipt"
          />
        )
      ) : (
        <Body muted>Чек ещё не загружен.</Body>
      )}
      <KV k="сумма по счёту" v={rub(order.amount)} mono />
      <KV k="срок" v={monthsLabel(order.months)} />
      <KV k="ключ" v={order.account ?? '—'} mono />
      <KV k="почта" v={order.email ?? '—'} />
      <KV
        k="перевод на"
        v={
          (order.requisites.kind === 'alipay'
            ? ['Alipay', order.requisites.alipay]
            : [order.requisites.bank, formatPhone(order.requisites.phone), formatCard(order.requisites.card)]
          )
            .filter(Boolean)
            .join(' · ') || '—'
        }
      />
      <KV k="получатель" v={order.requisites.holder ?? '—'} />
      <KV k="счёт выставлен" v={formatDate(order.created_at)} />
      <KV k="чек загружен" v={formatDate(order.receipt_at)} />
      {order.period_until ? <KV k="оплачено до" v={formatDate(order.period_until)} /> : null}
      {order.checked_at ? <KV k="проверен" v={`${formatDate(order.checked_at)} · ${order.checked_by ?? ''}`} /> : null}
      {order.reject_reason ? <KV k="причина" v={order.reject_reason} /> : null}
      {order.status === 'receipt_uploaded' ? (
        <Btn title="чек сходится: подтвердить" onPress={verify} busy={busy === 'verify'} disabled={!!busy} testID="order-verify" />
      ) : null}
      {order.status === 'receipt_uploaded' || order.status === 'verified' ? (
        <>
          <Field label="Причина отказа (уйдёт в письме)" value={reason} onChangeText={setReason} placeholder="например, перевода нет" />
          <Btn kind="signal" title="отклонить и отозвать ключ" onPress={reject} busy={busy === 'reject'} disabled={!!busy} testID="order-reject" />
        </>
      ) : null}
    </View>
  );
}

function MethodForm({method, onDone}: {method: PaymentMethod | null; onDone: () => void}) {
  const {api} = useAuth();
  // вид реквизитов выбирается только при добавлении: перевод по карте/СБП или Alipay (из Т-Банка и Сбера)
  const [kind, setKind] = useState<PayKind>(method?.kind ?? 'transfer');
  const [bank, setBank] = useState(method?.bank ?? '');
  const [holder, setHolder] = useState(method?.holder_name ?? '');
  const [card, setCard] = useState(method?.card_number ?? '');
  const [phone, setPhone] = useState(method?.sbp_phone ?? '');
  const [alipay, setAlipay] = useState(method?.alipay_account ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (kind === 'alipay' ? !holder.trim() || !alipay.trim() : !bank.trim() || !holder.trim() || (!card.trim() && !phone.trim())) {
      setError(kind === 'alipay' ? 'Нужны имя получателя и счёт Alipay' : 'Нужны банк, получатель и номер карты или телефон для СБП');
      return;
    }
    setBusy(true);
    setError('');
    const body: PaymentMethodInput =
      kind === 'alipay'
        ? {holder_name: holder.trim(), alipay_account: alipay.trim()}
        : {bank: bank.trim(), holder_name: holder.trim(), card_number: card.trim() || null, sbp_phone: phone.trim() || null};
    try {
      if (method) {
        await api.patchPaymentMethod(method.id, body);
      } else {
        await api.createPaymentMethod({...body, kind, active: true});
      }
      onDone();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{gap: 12}}>
      {error ? <Notice kind="error" text={error} /> : null}
      {method ? null : (
        <Segmented<PayKind>
          value={kind}
          onChange={setKind}
          options={[
            {value: 'transfer', label: 'карта или СБП'},
            {value: 'alipay', label: 'Alipay'},
          ]}
        />
      )}
      {kind === 'alipay' ? (
        <>
          <Body muted>Покупатель переводит рубли из Т-Банка или Сбера на этот Alipay: банк сам меняет их на юани по своему курсу.</Body>
          <Field label="Счёт Alipay: телефон с кодом страны, почта или ID" value={alipay} onChangeText={setAlipay} placeholder="+86 138 0000 0000" testID="pm-alipay" />
          <Field label="Имя получателя (как в Alipay)" value={holder} onChangeText={setHolder} placeholder="ZHANG SAN" testID="pm-holder" />
        </>
      ) : (
        <>
          <Field label="Банк" value={bank} onChangeText={setBank} placeholder="Т-Банк" testID="pm-bank" />
          <Field label="Получатель (как видно при переводе)" value={holder} onChangeText={setHolder} placeholder="Анна П." testID="pm-holder" />
          <Field label="Телефон для СБП" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+7 900 000-00-00" testID="pm-phone" />
          <Field label="Номер карты" value={card} onChangeText={setCard} keyboardType="number-pad" placeholder="2200 0000 0000 0000" testID="pm-card" />
        </>
      )}
      <Btn title={method ? 'сохранить' : 'добавить реквизиты'} onPress={save} busy={busy} testID="pm-save" />
    </View>
  );
}

/** Оплаты для суперадмина: чеки на проверку и реквизиты, которые видит покупатель. */
export function PaymentsAdmin() {
  const t = useTheme();
  const {api} = useAuth();
  const [filter, setFilter] = useState<Filter>('receipt_uploaded');
  const [orders, setOrders] = useState<Order[]>([]);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState<PaymentMethod | 'new' | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [o, m] = await Promise.all([api.adminOrders(filter === 'all' ? undefined : filter), api.paymentMethods()]);
      setOrders(o.orders);
      setMethods(m.methods);
    } catch (e) {
      setError(describeError(e));
    }
  }, [api, filter]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleMethod = async (m: PaymentMethod) => {
    try {
      await api.patchPaymentMethod(m.id, {active: !m.active});
      load();
    } catch (e) {
      setError(describeError(e));
    }
  };

  const current = orders.find(o => o.id === selected) ?? null;
  const activeMethods = methods.filter(m => m.active).length;

  return (
    <View style={{gap: 12}} testID="payments-admin">
      {error ? <ErrorNote text={error} /> : null}
      <Label>чеки</Label>
      <Segmented<Filter>
        value={filter}
        onChange={setFilter}
        options={[
          {value: 'receipt_uploaded', label: 'на проверке'},
          {value: 'verified', label: 'проверены'},
          {value: 'rejected', label: 'отклонены'},
          {value: 'all', label: 'все'},
        ]}
      />
      {orders.length === 0 ? <Empty text={filter === 'receipt_uploaded' ? 'Новых чеков нет' : 'Заказов нет'} /> : null}
      {orders.map(o => (
        <Pressable key={o.id} onPress={() => setSelected(o.id)} accessibilityRole="button" testID={`order-${o.id}`}>
          <Card style={{gap: 4}}>
            <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 8}}>
              <Body mono weight="700">
                № {o.id} · {o.account ?? '—'}
              </Body>
              <Body mono weight="700">
                {rub(o.amount)}
              </Body>
            </View>
            <Body muted style={{fontSize: 12, lineHeight: 18}}>
              {monthsLabel(o.months)} · {ORDER_STATUS[o.status]} · {formatDate(o.receipt_at ?? o.created_at)}
            </Body>
            <Body muted style={{fontSize: 12, lineHeight: 18}}>
              {o.email}
            </Body>
          </Card>
        </Pressable>
      ))}

      <Label style={{marginTop: 12}}>реквизиты для оплаты · активных {activeMethods}</Label>
      {activeMethods === 0 ? <Notice kind="error" text="Нет активных реквизитов: покупатель не сможет оформить подписку." /> : null}
      {methods.map(m => (
        <Card key={m.id} style={{gap: 6, opacity: m.active ? 1 : 0.6}}>
          <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
            <View style={{flex: 1, gap: 2}}>
              <Body weight="700">
                {m.bank} · {m.holder_name}
              </Body>
              {m.alipay_account ? <Body mono>{m.alipay_account}</Body> : null}
              {m.sbp_phone ? <Body mono>{formatPhone(m.sbp_phone)}</Body> : null}
              {m.card_number ? <Body mono>{formatCard(m.card_number)}</Body> : null}
              <Body muted style={{fontSize: 12}}>
                {m.last_used_at ? `последний счёт ${formatDate(m.last_used_at)}` : 'ещё не выдавались'}
              </Body>
            </View>
            <Toggle value={m.active} onValueChange={() => toggleMethod(m)} label="показывать покупателям" testID={`pm-active-${m.id}`} />
          </View>
          <Btn small kind="ghost" title="изменить" onPress={() => setEditing(m)} />
        </Card>
      ))}
      <Btn small title="добавить реквизиты" onPress={() => setEditing('new')} testID="pm-add" />
      <Body muted style={{color: t.muted}}>
        Покупателю выдаются активные реквизиты выбранного им способа (карта или СБП, Alipay) по очереди: те, что дольше всех не выдавались. В счёте они сохраняются, поэтому правка не меняет уже выставленные счета.
      </Body>

      <Sheet visible={!!current} onClose={() => setSelected(null)} title={current ? `Заказ № ${current.id}` : ''}>
        {current ? (
          <OrderDetail
            key={current.id + current.status}
            order={current}
            onChanged={() => {
              setSelected(null);
              load();
            }}
          />
        ) : null}
      </Sheet>
      <Sheet visible={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Новые реквизиты' : 'Реквизиты'}>
        {editing ? (
          <MethodForm
            method={editing === 'new' ? null : editing}
            onDone={() => {
              setEditing(null);
              load();
            }}
          />
        ) : null}
      </Sheet>
    </View>
  );
}
