import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {AppState, Linking, Text, TextInput, View} from 'react-native';

import {ApiError, type IncomingKey, type Order, type Plan, type SessionUser} from '../api';
import {AccessCodeField, heldCode, holdCode, isSharedKey} from '../accessCode';
import {useAuth} from '../auth';
import {describeError} from '../format';
import {DEFAULT_PLANS, monthsLabel, rub, subscriptionInfo} from '../purchase';
import {usePasteKey} from '../pasteKey';
import {useSky} from '../sky/Sky';
import {Ask, Hint, StepError, StepFrame, StepHead} from '../sky/StepFrame';
import {useTheme} from '../theme';
import {tunnelAvailable} from '../tunnel';
import {askConnect, switchToNewKey} from '../tunnelSession';
import {NodeBtn, TextBtn} from '../ui';
import {PhaseBtn} from '../PhaseBtn';

/**
 * forced - почта подтверждена, а ключа ещё нет: выбор «подписка или ключ друга», приложение откроется,
 *          когда ключ появится;
 * renew - вошедший человек продлевает (из настроек или после ответа 402).
 */
type Mode = 'forced' | 'renew';
type Step = 'pick' | 'plans' | 'code' | 'pay' | 'done' | 'friend' | 'paste' | 'got';
/** Как часто спрашивать, пришли ли деньги, пока человек платит. */
const CHECK_MS = 4000;
const MOON: Record<Step, number> = {pick: 1, plans: 1, code: 1, pay: 0.5, done: 1, friend: 1, paste: 1, got: 1};

export function PurchaseScreen({mode, account, term, onClose}: {mode: Mode; account?: string; /** Срок выбран до открытия окна. */ term?: number; onClose?: () => void}) {
  const t = useTheme();
  const auth = useAuth();
  const sky = useSky();
  const {api, user, applyUser, refreshUser} = auth;
  const [plans, setPlans] = useState<Plan[]>(DEFAULT_PLANS);
  /** Бесплатный ключ, срок не выбран: пришли ввести код доступа, а не платить. */
  const [onlyCode] = useState(() => mode === 'renew' && !term && subscriptionInfo(user)?.state === 'free');
  const [step, setStep] = useState<Step>(heldCode() || onlyCode ? 'code' : mode === 'forced' ? 'pick' : 'plans');
  const [months, setMonths] = useState<number | null>(term ?? null);
  const [order, setOrder] = useState<Order | null>(null);
  const [paid, setPaid] = useState<{user: SessionUser; note: string; free?: boolean} | null>(null);
  const [code, setCode] = useState(heldCode);
  const [codeFrom, setCodeFrom] = useState<Step>(mode === 'forced' ? 'pick' : 'plans');
  const [offers, setOffers] = useState<IncomingKey[]>([]);
  const [busy, setBusy] = useState<'' | 'order' | 'check' | 'redeem' | 'accept' | 'open'>(term ? 'order' : '');
  const [error, setError] = useState('');
  const offered = user?.offers ?? 0;

  const go = useCallback((next: Step) => {
    setError('');
    setStep(next);
  }, []);

  const orderNow = useRef<(m: number) => void>(() => undefined);
  const wanted = useRef(term);
  useEffect(() => {
    // срок выбрали на экране подписки: второй раз не спрашиваем
    if (wanted.current) {
      orderNow.current(wanted.current);
      wanted.current = undefined;
    }
    api
      .plans()
      .then(out => {
        if (out.plans.length) {
          setPlans(out.plans);
        }
      })
      .catch(() => undefined);
  }, [api]);

  // ключ, который друг передал на эту почту
  useEffect(() => {
    if (mode !== 'forced' || !offered) {
      setOffers([]);
      return;
    }
    api
      .myKeys()
      .then(out => setOffers(out.incoming.filter(k => k.status === 'offered')))
      .catch(() => undefined);
  }, [api, mode, offered]);

  const received = useCallback((key: IncomingKey) => {
    switchToNewKey(key.name);
    sky.act({flash: true, fly: 'swoop'});
    go('got');
  }, [go, sky]);
  const friend = usePasteKey(step === 'paste', received);

  /** Страница оплаты банка в браузере. Не открылась - кнопка остаётся на экране. */
  const openBank = (url?: string | null) => {
    if (url) {
      Linking.openURL(url).catch(() => setError('Страница банка не открылась, нажмите ещё раз'));
    }
  };

  const makeOrder = async (m: number) => {
    setMonths(m);
    setBusy('order');
    setError('');
    try {
      const created = await api.createOrder(m, account || undefined);
      setOrder(created);
      setStep('pay');
      openBank(created.pay_url);
    } catch (e) {
      // оплата ещё не подключена
      const closed = e instanceof ApiError && e.status === 409 && /реквизит/.test(e.message);
      setError(!closed ? describeError(e) : mode === 'forced' ? 'Оплата пока не работает. Нажмите «Назад», затем «Есть ключ»' : 'Оплата пока не работает. Попробуйте позже');
      setStep('plans');
    } finally {
      setBusy('');
    }
  };

  orderNow.current = makeOrder;

  /** Пришли ли деньги. asked - человек нажал сам: ответим и тогда, когда новостей нет. */
  const checking = useRef(false);
  const check = async (asked: boolean) => {
    if (!order || checking.current) {
      return;
    }
    checking.current = true;
    if (asked) {
      setBusy('check');
      setError('');
    }
    try {
      const now = await api.order(order.id);
      if (!alive.current) {
        return;
      }
      if (now.order.status === 'verified') {
        setPaid({user: now.user, note: now.note});
        sky.act({flash: true, fly: 'swoop'});
        go('done');
      } else if (now.order.status === 'cancelled') {
        go('plans');
        setError('Счёт устарел. Выберите срок ещё раз');
      } else if (asked) {
        setError('Банк ещё не сообщил об оплате. Обычно это занимает до минуты');
      }
    } catch (e) {
      if (asked && alive.current) {
        setError(describeError(e));
      }
    } finally {
      checking.current = false;
      if (asked && alive.current) {
        setBusy('');
      }
    }
  };

  // пока человек платит, спрашиваем сами, и сразу, как только он вернулся из банка
  const alive = useRef(true);
  const checkNow = useRef(check);
  checkNow.current = check;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (step !== 'pay') {
      return undefined;
    }
    const timer = setInterval(() => checkNow.current(false), CHECK_MS);
    const back = AppState.addEventListener('change', state => {
      if (state === 'active') {
        checkNow.current(false);
      }
    });
    return () => {
      clearInterval(timer);
      back.remove();
    };
  }, [step]);

  const askCode = () => {
    setCodeFrom(step);
    go('code');
  };

  const redeem = async () => {
    if (busy || !code.trim()) {
      return;
    }
    if (isSharedKey(code)) {
      friend.type(code);
      go('paste');
      friend.redeem(code);
      return;
    }
    setBusy('redeem');
    setError('');
    try {
      const result = await api.redeemCode(code.trim());
      setPaid({user: result.user, note: result.note, free: result.months === null});
      sky.act({flash: true, fly: 'swoop'});
      setStep('done');
    } catch (e) {
      // сервер без кодов доступа отвечает «нет такого адреса», а не «нет такого кода»
      const old = e instanceof ApiError && e.status === 404 && e.code !== 'not_found';
      setError(old ? 'Коды доступа пока не работают. Если вам прислали ссылку vampn://, вставьте её сюда' : describeError(e));
    } finally {
      setBusy('');
    }
  };

  // код ввели ещё до входа: почта подтверждена, открываем доступ сами
  const redeemNow = useRef(redeem);
  redeemNow.current = redeem;
  useEffect(() => {
    if (heldCode()) {
      holdCode('');
      redeemNow.current();
    }
  }, []);

  const accept = async (item: IncomingKey) => {
    setBusy('accept');
    setError('');
    try {
      await api.acceptShare(item.id);
      received(item);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy('');
    }
  };

  /** Ключ есть: открыть приложение и сразу включить VPN. */
  const open = async () => {
    if (mode === 'forced') {
      askConnect();
    }
    if (paid) {
      applyUser(paid.user);
      auth.closePaywall();
      onClose?.();
      return;
    }
    setBusy('open');
    setError('');
    try {
      await refreshUser();
      if (mode !== 'forced') {
        auth.closePaywall();
        onClose?.();
      }
    } catch (e) {
      setError(describeError(e));
      setBusy('');
    }
  };

  const best = useMemo(() => Math.min(...plans.map(p => p.per_month)), [plans]);
  const backTo: Partial<Record<Step, Step>> = {
    ...(mode === 'forced' ? {plans: 'pick'} : {}),
    ...(onlyCode ? {} : {code: codeFrom}),
    pay: 'plans',
    friend: 'pick',
    paste: offers.length ? 'friend' : mode === 'forced' ? 'pick' : onlyCode ? 'code' : 'plans',
  };
  const previous = busy ? undefined : backTo[step];
  const left =
    busy === 'redeem' || step === 'done' || step === 'got'
      ? undefined
      : backTo[step]
      ? {title: 'Назад', onPress: () => go(backTo[step] as Step), disabled: !!busy, testID: 'purchase-back'}
      : mode === 'forced'
      ? {title: 'Выйти', onPress: () => auth.signOut(), testID: 'purchase-logout'}
      : {title: 'Закрыть', onPress: () => onClose?.(), disabled: !!busy, testID: 'purchase-close'};

  const node = (child: ReactNode) => <View style={{marginTop: 26}}>{child}</View>;

  return (
    <StepFrame
      testID="purchase-screen"
      goal={busy === 'redeem' ? 0.85 : MOON[step]}
      busy={!!busy || friend.busy || step === 'pay'}
      left={left}
      head={step === 'pick' ? <StepHead title="Регистрация" now={2} /> : undefined}
      back={previous ? () => go(previous) : undefined}>
      {step === 'pick' ? (
        <>
          <Hint text="Выберите, как подключиться" />
          <View style={{flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 26}}>
            <PhaseBtn testID="pick-plans" half title="Подписка" note={`от ${rub(best)} в месяц`} onPress={() => go('plans')} />
            <PhaseBtn
              testID="pick-friend"
              half
              side={!offers.length}
              title="Есть ключ"
              note={offers.length ? 'вам передали ключ' : 'вставить ссылку'}
              onPress={() => go(offers.length ? 'friend' : 'paste')}
            />
          </View>
          <StepError text={error} />
          <TextBtn title="Ввести код доступа" onPress={askCode} testID="pick-code" />
        </>
      ) : null}

      {step === 'plans' ? (
        <>
          <View style={{flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginHorizontal: -12}}>
            {plans.map(p => (
              <NodeBtn
                key={p.months}
                testID={`plan-${p.months}`}
                size={88}
                side={p.per_month !== best}
                figure={String(p.months)}
                unit={monthsLabel(p.months).split(' ')[1]}
                title={rub(p.total)}
                note={`${rub(p.per_month)}/мес`}
                onPress={() => makeOrder(p.months)}
                busy={busy === 'order' && months === p.months}
                disabled={!!busy}
              />
            ))}
          </View>
          <StepError text={error} />
          <TextBtn title="Ввести код доступа" onPress={askCode} disabled={!!busy} testID="plans-code" />
        </>
      ) : null}

      {step === 'code' ? (
        busy === 'redeem' ? (
          <View style={{paddingBottom: 60}}>
            <Ask title="Открываем доступ" note="Это может занять до трёх минут" />
          </View>
        ) : (
          <>
            <Ask title="Введите код доступа" note="Его даёт тот, кто вас пригласил" />
            <AccessCodeField
              value={code}
              onChange={v => {
                setCode(v);
                setError('');
              }}
              onSubmit={redeem}
            />
            <StepError text={error} />
            {node(<PhaseBtn testID="access-code-send" title="Открыть доступ" onPress={redeem} disabled={!code.trim()} />)}
          </>
        )
      ) : null}

      {step === 'pay' && order ? (
        <>
          <Ask title="Оплатите на странице банка" note="Как только деньги придут, подписка включится сама" />
          <Text testID="pay-amount" style={{color: t.text, fontFamily: t.font.sans, fontSize: 46, lineHeight: 54, letterSpacing: -1.6, textAlign: 'center', marginTop: 8}}>
            {rub(order.amount)}
          </Text>
          <TextBtn title={monthsLabel(order.months)} icon="edit" onPress={() => go('plans')} disabled={!!busy} testID="pay-change" />
          <StepError text={error} />
          {node(<PhaseBtn testID="pay-open" title="Открыть страницу банка" onPress={() => openBank(order.pay_url)} disabled={!!busy} />)}
          <TextBtn title="Я оплатил" onPress={() => check(true)} disabled={!!busy} testID="pay-check" />
        </>
      ) : null}

      {step === 'done' ? (
        <>
          <Ask title={mode === 'forced' ? 'Ключ готов' : paid?.free ? 'Доступ открыт, платить не нужно' : onlyCode ? 'Доступ открыт' : 'Подписка продлена'} note={paid?.note ? paid.note.charAt(0).toUpperCase() + paid.note.slice(1) : undefined} />
          {node(
            <PhaseBtn
              testID="purchase-done"
              title={mode === 'forced' && tunnelAvailable() ? 'Подключиться' : 'Готово'}
              onPress={open}
            />,
          )}
        </>
      ) : null}

      {step === 'friend' ? (
        <>
          {offers.map(item => (
            <View key={item.id} style={{marginBottom: 16}}>
              <Ask title="Вам передают ключ" note={item.owner_email} />
              {node(<PhaseBtn testID={`friend-accept-${item.id}`} title="Принять" onPress={() => accept(item)} busy={busy === 'accept'} disabled={!!busy} />)}
            </View>
          ))}
          <StepError text={error} />
          <TextBtn title="Вставить другой ключ" onPress={() => go('paste')} disabled={!!busy} testID="friend-paste" />
        </>
      ) : null}

      {step === 'paste' ? (
        <>
          <Ask title={friend.busy ? 'Принимаем ключ' : 'Вставьте ключ'} note="Это ссылка vampn://, которую вам прислали" />
          <TextInput
            testID="share-code"
            accessibilityLabel="Ключ"
            value={friend.typed}
            onChangeText={friend.type}
            placeholder="vampn://share/…"
            placeholderTextColor={t.dark ? '#85838d' : '#85858f'}
            autoCapitalize="none"
            autoCorrect={false}
            style={{color: t.text, fontFamily: t.font.sans, fontSize: 19, height: 58, padding: 0, textAlign: 'center', borderBottomWidth: 1, borderBottomColor: t.goldLine}}
          />
          <StepError text={friend.error} />
          {node(
            friend.typed.trim() && !friend.wrong ? (
              <PhaseBtn testID="share-code-send" title="Принять" onPress={() => friend.redeem(friend.typed)} busy={friend.busy} />
            ) : (
              <PhaseBtn testID="share-code-paste" title="Вставить ключ" onPress={friend.paste} busy={friend.busy} />
            ),
          )}
        </>
      ) : null}

      {step === 'got' ? (
        <>
          <Ask title="Ключ у вас" note="Подписка не нужна" />
          <StepError text={error} />
          {node(
            <PhaseBtn
              testID="friend-open"
              title={tunnelAvailable() ? 'Подключиться' : 'Готово'}
              onPress={open}
              busy={busy === 'open'}
            />,
          )}
        </>
      ) : null}
    </StepFrame>
  );
}
