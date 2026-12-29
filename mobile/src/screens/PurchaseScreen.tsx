import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {AppState, Linking, Text, TextInput, View} from 'react-native';

import {ApiError, type IncomingKey, type Order, type Plan, type SessionUser} from '../api';
import {AccessCodeField, isSharedKey} from '../accessCode';
import {useAuth} from '../auth';
import {describeError} from '../format';
import {DEFAULT_PLANS, monthsLabel, rub, subscriptionInfo, withoutKey} from '../purchase';
import {usePasteKey} from '../pasteKey';
import {useSky} from '../sky/Sky';
import {Ask, StepError, StepFrame} from '../sky/StepFrame';
import {useTheme} from '../theme';
import {tunnelAvailable} from '../tunnel';
import {askConnect, switchToNewKey} from '../tunnelSession';
import {NodeBtn, TextBtn} from '../ui';
import {PhaseBtn} from '../PhaseBtn';

/** Окно оплаты поверх приложения: срок, страница банка, «пришли ли деньги». Тут же код доступа, который даёт владелец vampn. */
type Step = 'plans' | 'code' | 'pay' | 'done' | 'paste' | 'got';
/** Как часто спрашивать, пришли ли деньги, пока человек платит. */
const CHECK_MS = 4000;
const MOON: Record<Step, number> = {plans: 1, code: 1, pay: 0.5, done: 1, paste: 1, got: 1};

export function PurchaseScreen({account, term, onClose}: {account?: string; /** Срок выбран до открытия окна. */ term?: number; onClose?: () => void}) {
  const t = useTheme();
  const auth = useAuth();
  const sky = useSky();
  const {api, user, applyUser, refreshUser} = auth;
  /** Ключа ещё нет: после оплаты сразу подключаемся. */
  const [first] = useState(() => !!withoutKey(user));
  const [plans, setPlans] = useState<Plan[]>(DEFAULT_PLANS);
  /** Бесплатные дни идут или ещё впереди, а срок не выбран: пришли ввести код доступа, а не платить. */
  const [onlyCode] = useState(() => !term && (subscriptionInfo(user)?.state === 'free' || !!user?.trial_days));
  const [step, setStep] = useState<Step>(onlyCode ? 'code' : 'plans');
  const [months, setMonths] = useState<number | null>(term ?? null);
  const [order, setOrder] = useState<Order | null>(null);
  const [paid, setPaid] = useState<{user: SessionUser; note: string; free?: boolean} | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'' | 'order' | 'check' | 'redeem' | 'open'>(term ? 'order' : '');
  const [error, setError] = useState('');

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
      setError(!closed ? describeError(e) : 'Оплата пока не работает. Попробуйте позже');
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

  /** Ключ есть: открыть приложение и сразу включить VPN. */
  const open = async () => {
    if (first) {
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
      auth.closePaywall();
      onClose?.();
    } catch (e) {
      setError(describeError(e));
      setBusy('');
    }
  };

  const best = useMemo(() => Math.min(...plans.map(p => p.per_month)), [plans]);
  const backTo: Partial<Record<Step, Step>> = {
    ...(onlyCode ? {} : {code: 'plans'}),
    pay: 'plans',
    paste: 'code',
  };
  const previous = busy ? undefined : backTo[step];
  const left =
    busy === 'redeem' || step === 'done' || step === 'got'
      ? undefined
      : backTo[step]
      ? {title: 'Назад', onPress: () => go(backTo[step] as Step), disabled: !!busy, testID: 'purchase-back'}
      : {title: 'Закрыть', onPress: () => onClose?.(), disabled: !!busy, testID: 'purchase-close'};

  const node = (child: ReactNode) => <View style={{marginTop: 26}}>{child}</View>;

  return (
    <StepFrame
      testID="purchase-screen"
      goal={busy === 'redeem' ? 0.85 : MOON[step]}
      busy={!!busy || friend.busy || step === 'pay'}
      left={left}
      back={previous ? () => go(previous) : undefined}>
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
          <TextBtn title="Ввести код доступа" onPress={() => go('code')} disabled={!!busy} testID="plans-code" />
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
          <Ask title={first ? 'Ключ готов' : paid?.free ? 'Доступ открыт, платить не нужно' : onlyCode ? 'Доступ открыт' : 'Подписка продлена'} note={paid?.note ? paid.note.charAt(0).toUpperCase() + paid.note.slice(1) : undefined} />
          {node(
            <PhaseBtn
              testID="purchase-done"
              title={first && tunnelAvailable() ? 'Подключиться' : 'Готово'}
              onPress={open}
            />,
          )}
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
