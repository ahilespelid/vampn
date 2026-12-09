import {useCallback, useEffect, useState} from 'react';
import {Alert, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {Order, Plan} from '../api';
import {useAuth} from '../auth';
import {cleanCode, describeError, validEmail} from '../format';
import {DEFAULT_PLANS, formatCard, formatPhone, monthsLabel, rub, setDraftMonths, takeDraftMonths} from '../purchase';
import {pickReceipt, type PickedReceipt} from '../receiptPicker';
import {fontStyle, useTheme} from '../theme';
import {Body, Btn, Card, Field, Heading, KV, Label, Logo, Notice} from '../ui';

/**
 * guest - с экрана входа: тариф, почта и код, затем оплата;
 * forced - почта подтверждена, а ключа ещё нет: оплата до загрузки чека, приложение откроется после неё;
 * renew - вошедший пользователь продлевает (окно оплаты из личного кабинета или после ответа 402).
 */
type Mode = 'guest' | 'forced' | 'renew';
type Step = 'plans' | 'email' | 'code' | 'pay';

const RESEND_COOLDOWN = 30;

function PlanCard({plan, best, onPress}: {plan: Plan; best: boolean; onPress: () => void}) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={`plan-${plan.months}`}>
      {({pressed}) => (
        <Card style={{gap: 6, opacity: pressed ? 0.85 : 1, borderColor: best ? t.signal : t.border}}>
          <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}}>
            <Body weight="700">{monthsLabel(plan.months)}</Body>
            {best ? <Text style={{color: t.signal, fontFamily: t.font.mono, fontSize: 12, letterSpacing: 1.5, textTransform: 'uppercase'}}>выгоднее всего</Text> : null}
          </View>
          <Text style={{color: t.text, ...fontStyle(t, 'mono', '700'), fontSize: 26}}>
            {rub(plan.per_month)}
            <Text style={{color: t.muted, ...fontStyle(t, 'mono'), fontSize: 14}}> / мес</Text>
          </Text>
          <Body muted>{plan.months > 1 ? `итого ${rub(plan.total)}` : 'оплата за один месяц'}</Body>
        </Card>
      )}
    </Pressable>
  );
}

function Requisite({label, value, testID}: {label: string; value: string; testID: string}) {
  const t = useTheme();
  return (
    <View style={{gap: 2}}>
      <Label>{label}</Label>
      <Text selectable testID={testID} style={{color: t.text, ...fontStyle(t, 'mono', '600'), fontSize: 20}}>
        {value}
      </Text>
    </View>
  );
}

export function PurchaseScreen({mode, account, onClose}: {mode: Mode; account?: string; onClose?: () => void}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const auth = useAuth();
  const {api} = auth;
  const [plans, setPlans] = useState<Plan[]>(DEFAULT_PLANS);
  const [step, setStep] = useState<Step>('plans');
  const [months, setMonths] = useState<number | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [order, setOrder] = useState<Order | null>(null);
  const [picked, setPicked] = useState<PickedReceipt | null>(null);
  const [busy, setBusy] = useState<'' | 'code' | 'verify' | 'order' | 'pick' | 'upload'>('');
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .plans()
      .then(out => (out.plans.length ? setPlans(out.plans) : undefined))
      .catch(() => undefined);
  }, [api]);

  useEffect(() => {
    if (cooldown <= 0) {
      return undefined;
    }
    const timer = setTimeout(() => setCooldown(value => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const makeOrder = useCallback(
    async (m: number) => {
      setMonths(m);
      setBusy('order');
      setError('');
      try {
        const created = await api.createOrder(m, account || undefined);
        setOrder(created);
        setPicked(null);
        setStep('pay');
      } catch (e) {
        setError(describeError(e));
        setStep('plans');
      } finally {
        setBusy('');
      }
    },
    [account, api],
  );

  // после подтверждения почты (или из окна 402 с уже выбранным тарифом) сразу к оплате
  useEffect(() => {
    if (mode === 'guest') {
      return;
    }
    const draft = takeDraftMonths();
    if (draft) {
      makeOrder(draft);
    }
  }, [makeOrder, mode]);

  const choose = (m: number) => {
    if (mode === 'guest') {
      setMonths(m);
      setDraftMonths(m);
      setError('');
      setStep('email');
      return;
    }
    makeOrder(m);
  };

  const sendCode = async () => {
    if (!validEmail(email)) {
      setError('Введите почту целиком, например name@example.com');
      return;
    }
    setBusy('code');
    setError('');
    try {
      await auth.buyRequest(email);
      setStep('code');
      setCode('');
      setCooldown(RESEND_COOLDOWN);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy('');
    }
  };

  const verify = async () => {
    if (code.length !== 4) {
      setError('Код состоит из 4 цифр');
      return;
    }
    setBusy('verify');
    setError('');
    try {
      // после входа экран сменится: новый покупатель продолжит оплату, а уже знакомый - в окне продления
      await auth.buyVerify(email, code);
      auth.openPaywall();
    } catch (e) {
      setError(describeError(e));
      setCode('');
      setBusy('');
    }
  };

  const pick = async () => {
    setBusy('pick');
    setError('');
    try {
      const shot = await pickReceipt();
      if (shot) {
        setPicked(shot);
      }
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy('');
    }
  };

  const upload = async () => {
    if (!order || !picked) {
      return;
    }
    setBusy('upload');
    setError('');
    try {
      const result = await api.uploadReceipt(order.id, picked.base64, picked.mime);
      setBusy('');
      Alert.alert('Готово', `Подписка оформлена. ${result.note}`.trim());
      auth.applyUser(result.user);
      auth.closePaywall();
      onClose?.();
    } catch (e) {
      setError(describeError(e));
      setBusy('');
    }
  };

  const plansBest = plans.reduce((acc, p) => (p.per_month < acc ? p.per_month : acc), Number.POSITIVE_INFINITY);
  const lead =
    step === 'plans'
      ? mode === 'forced'
        ? 'Почта подтверждена. Выберите срок подписки: ключ придёт сразу после загрузки чека.'
        : 'Выберите срок подписки. Оплата переводом по СБП или на карту, ключ приходит сразу после загрузки чека.'
      : step === 'email'
      ? `Подписка на ${monthsLabel(months ?? 1)}. Введите почту: на неё придёт код, а потом ключ.`
      : step === 'code'
      ? `Код отправлен на ${email.trim()}. Он действует 10 минут.`
      : 'Переведите сумму по реквизитам и загрузите скриншот чека.';

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{flex: 1, backgroundColor: t.bg}}>
      <ScrollView
        testID="purchase-screen"
        contentContainerStyle={{flexGrow: 1, padding: 24, paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24, gap: 18}}
        keyboardShouldPersistTaps="handled">
        <View style={{gap: 14}}>
          <Logo />
          <Label>подписка vampn</Label>
          <Heading size={30}>{step === 'pay' ? 'Оплата.' : 'Доступ без лишних движений.'}</Heading>
          <Body muted>{lead}</Body>
        </View>

        {error ? <Notice kind="error" text={error} /> : null}

        {step === 'plans' ? (
          <View style={{gap: 12}}>
            {plans.map(p => (
              <PlanCard key={p.months} plan={p} best={p.per_month === plansBest && plans.length > 1} onPress={() => choose(p.months)} />
            ))}
            {busy === 'order' ? <Body muted>Готовим счёт…</Body> : null}
          </View>
        ) : null}

        {step === 'email' ? (
          <View style={{gap: 14}}>
            <Field
              testID="buy-email"
              label="Почта"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              textContentType="emailAddress"
              autoComplete="email"
              returnKeyType="go"
              onSubmitEditing={sendCode}
            />
            <Btn testID="buy-send" title="получить код" onPress={sendCode} busy={busy === 'code'} />
            <Btn kind="ghost" small title="другой срок" onPress={() => setStep('plans')} disabled={!!busy} />
          </View>
        ) : null}

        {step === 'code' ? (
          <View style={{gap: 14}}>
            <Field
              testID="buy-code"
              label="Код из письма"
              value={code}
              onChangeText={value => setCode(cleanCode(value))}
              keyboardType="number-pad"
              maxLength={4}
              textContentType="oneTimeCode"
              autoComplete="sms-otp"
              style={{fontFamily: t.font.mono, fontSize: 28, letterSpacing: 10, textAlign: 'center'}}
            />
            <Btn testID="buy-verify" title="подтвердить почту" onPress={verify} busy={busy === 'verify'} disabled={code.length !== 4} />
            <View style={{flexDirection: 'row', gap: 10}}>
              <View style={{flex: 1}}>
                <Btn kind="ghost" small title="другая почта" onPress={() => setStep('email')} disabled={!!busy} />
              </View>
              <View style={{flex: 1}}>
                <Btn
                  kind="ghost"
                  small
                  title={cooldown > 0 ? `код ещё раз · ${cooldown}` : 'код ещё раз'}
                  onPress={sendCode}
                  disabled={!!busy || cooldown > 0}
                />
              </View>
            </View>
          </View>
        ) : null}

        {step === 'pay' && order ? (
          <View style={{gap: 14}}>
            <Card hero style={{gap: 10}}>
              <Label>к оплате</Label>
              <Text testID="pay-amount" style={{color: t.text, ...fontStyle(t, 'mono', '700'), fontSize: 40, letterSpacing: -1}}>
                {rub(order.amount)}
              </Text>
              <KV k="срок" v={monthsLabel(order.months)} />
              {order.account ? <KV k="ключ" v={order.account} mono /> : null}
              <KV k="счёт" v={`№ ${order.id}`} mono />
            </Card>
            <Card style={{gap: 14}}>
              <Label>куда перевести</Label>
              {order.requisites.phone ? <Requisite label="телефон для СБП" value={formatPhone(order.requisites.phone)} testID="pay-phone" /> : null}
              {order.requisites.card ? <Requisite label="или на карту" value={formatCard(order.requisites.card)} testID="pay-card" /> : null}
              <KV k="банк" v={order.requisites.bank ?? '—'} />
              <KV k="получатель" v={order.requisites.holder ?? '—'} />
              <Body muted>Номер и карту можно выделить и скопировать долгим нажатием.</Body>
            </Card>
            <Body muted>
              {`1. Переведите ровно ${rub(order.amount)}.\n2. Сделайте скриншот чека в приложении банка.\n3. Загрузите его сюда: ключ придёт сразу.\nАдминистратор потом сверит чек со счётом. Если перевод не найдётся, ключ отключится.`}
            </Body>
            {picked ? (
              <Card style={{gap: 12, alignItems: 'center'}}>
                {picked.uri ? (
                  <Image source={{uri: picked.uri}} style={{width: 160, height: 240, borderRadius: 12}} resizeMode="contain" testID="receipt-preview" />
                ) : null}
                <Btn testID="receipt-upload" title="отправить чек" onPress={upload} busy={busy === 'upload'} disabled={!!busy} />
                <Btn kind="ghost" small title="другой скриншот" onPress={pick} disabled={!!busy} />
              </Card>
            ) : (
              <Btn testID="receipt-pick" kind="signal" title="загрузить скриншот чека" onPress={pick} busy={busy === 'pick'} disabled={!!busy} />
            )}
            {busy === 'upload' ? <Body muted>Отправляем чек и выдаём ключ… это может занять до трёх минут.</Body> : null}
            <Btn kind="ghost" small title="другой срок" onPress={() => setStep('plans')} disabled={!!busy} />
          </View>
        ) : null}

        <View style={{flex: 1}} />

        {mode === 'forced' ? (
          <Btn kind="ghost" small title="выйти" onPress={() => auth.signOut()} testID="purchase-logout" />
        ) : (
          <Btn
            kind="ghost"
            small
            title={mode === 'guest' ? 'назад ко входу' : 'закрыть'}
            onPress={() => {
              setDraftMonths(null);
              onClose?.();
            }}
            disabled={busy === 'upload'}
            testID="purchase-close"
          />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
