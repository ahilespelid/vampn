import Clipboard from '@react-native-clipboard/clipboard';
import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Image, Pressable, Text, TextInput, View} from 'react-native';

import {ApiError, type IncomingKey, type Order, type PayKind, type Plan, type SessionUser} from '../api';
import {AccessCodeField, heldCode, holdCode, isSharedKey} from '../accessCode';
import {useAuth} from '../auth';
import {describeError} from '../format';
import {Icon} from '../icons';
import {DEFAULT_PLANS, formatCard, formatPhone, monthsLabel, rub, subscriptionInfo} from '../purchase';
import {usePasteKey} from '../pasteKey';
import {pickReceipt, type PickedReceipt} from '../receiptPicker';
import {useSky} from '../sky/Sky';
import {Ask, Hint, StepError, StepFrame, StepHead} from '../sky/StepFrame';
import {useTheme} from '../theme';
import {tunnelAvailable} from '../tunnel';
import {askConnect} from '../tunnelSession';
import {NodeBtn, Segmented, TextBtn} from '../ui';
import {FangBtn} from '../FangBtn';

/**
 * forced - почта подтверждена, а ключа ещё нет: выбор «подписка или ключ друга», приложение откроется,
 *          когда ключ появится;
 * renew - вошедший человек продлевает (из настроек или после ответа 402).
 */
type Mode = 'forced' | 'renew';
type Step = 'pick' | 'plans' | 'code' | 'pay' | 'shot' | 'done' | 'friend' | 'paste' | 'got';
/** Как платить: по телефону, на карту или на Alipay. transfer - перевод, реквизиты которого ещё не знаем. */
type Way = 'sbp' | 'card' | 'alipay' | 'transfer';

const WAY_LABEL: Record<Way, string> = {sbp: 'СБП', card: 'Карта', alipay: 'Alipay', transfer: 'Карта или СБП'};
const MOON: Record<Step, number> = {pick: 1, plans: 1, code: 1, pay: 0.5, shot: 0.75, done: 1, friend: 1, paste: 1, got: 1};

/** Переводом платить нельзя - сразу другой способ. */
const payKind = (methods: PayKind[]): PayKind => (methods.length && !methods.includes('transfer') ? methods[0] : 'transfer');

/** Реквизит: нажатие копирует. */
function Requisite({value, copy, testID}: {value: string; copy: string; testID: string}) {
  const t = useTheme();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) {
      return undefined;
    }
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Pressable
      testID={`${testID}-copy`}
      accessibilityRole="button"
      accessibilityLabel={`Скопировать ${value}`}
      onPress={() => {
        Clipboard.setString(copy);
        setCopied(true);
      }}
      style={{minHeight: 62, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: t.goldLine}}>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
        <Text testID={testID} numberOfLines={1} adjustsFontSizeToFit style={{color: t.text, fontFamily: t.font.sans, fontSize: 23, lineHeight: 30, flexShrink: 1}}>
          {value}
        </Text>
        <Icon name={copied ? 'check' : 'copy'} size={20} color={copied ? t.ok : t.signalSoft} />
      </View>
    </Pressable>
  );
}

export function PurchaseScreen({mode, account, term, onClose}: {mode: Mode; account?: string; /** Срок выбран до открытия окна. */ term?: number; onClose?: () => void}) {
  const t = useTheme();
  const auth = useAuth();
  const sky = useSky();
  const {api, user, applyUser, refreshUser} = auth;
  const [plans, setPlans] = useState<Plan[]>(DEFAULT_PLANS);
  const [methods, setMethods] = useState<PayKind[]>([]);
  /** Бесплатный ключ, срок не выбран: пришли ввести код доступа, а не платить. */
  const [onlyCode] = useState(() => mode === 'renew' && !term && subscriptionInfo(user)?.state === 'free');
  const [step, setStep] = useState<Step>(heldCode() || onlyCode ? 'code' : mode === 'forced' ? 'pick' : 'plans');
  const [months, setMonths] = useState<number | null>(term ?? null);
  const [way, setWay] = useState<Way>('sbp');
  const [transferWays, setTransferWays] = useState<Way[]>([]);
  const [order, setOrder] = useState<Order | null>(null);
  const [picked, setPicked] = useState<PickedReceipt | null>(null);
  const [paid, setPaid] = useState<{user: SessionUser; note: string; free?: boolean} | null>(null);
  const [code, setCode] = useState(heldCode);
  const [codeFrom, setCodeFrom] = useState<Step>(mode === 'forced' ? 'pick' : 'plans');
  const [offers, setOffers] = useState<IncomingKey[]>([]);
  const [busy, setBusy] = useState<'' | 'order' | 'pick' | 'upload' | 'redeem' | 'accept' | 'open'>(term ? 'order' : '');
  const [error, setError] = useState('');
  const offered = user?.offers ?? 0;

  const go = useCallback((next: Step) => {
    setError('');
    setStep(next);
  }, []);

  const orderNow = useRef<(m: number, kind: PayKind) => void>(() => undefined);
  const wanted = useRef(term);
  useEffect(() => {
    let kind: PayKind = 'transfer';
    api
      .plans()
      .then(out => {
        if (out.plans.length) {
          setPlans(out.plans);
        }
        setMethods(out.methods ?? []);
        kind = payKind(out.methods ?? []);
      })
      .catch(() => undefined)
      .then(() => {
        // срок выбрали на экране подписки: второй раз не спрашиваем
        if (wanted.current) {
          orderNow.current(wanted.current, kind);
          wanted.current = undefined;
        }
      });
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

  const received = useCallback(() => {
    sky.act({flash: true, fly: 'swoop'});
    go('got');
  }, [go, sky]);
  const friend = usePasteKey(step === 'paste', received);

  const makeOrder = async (m: number, kind: PayKind) => {
    setMonths(m);
    setBusy('order');
    setError('');
    try {
      const created = await api.createOrder(m, account || undefined, kind);
      setOrder(created);
      setPicked(null);
      if (created.requisites.kind === 'alipay') {
        setWay('alipay');
      } else {
        const ways: Way[] = [...(created.requisites.phone ? ['sbp' as const] : []), ...(created.requisites.card ? ['card' as const] : [])];
        setTransferWays(ways);
        setWay(ways[0] ?? 'transfer');
      }
      setStep('pay');
    } catch (e) {
      // сервер без реквизитов отвечает «напишите администратору» - новичку это ничего не говорит
      const closed = e instanceof ApiError && e.status === 409 && /реквизит/.test(e.message);
      setError(!closed ? describeError(e) : mode === 'forced' ? 'Оплата пока не работает. Нажмите «Назад», затем «Есть ключ»' : 'Оплата пока не работает. Попробуйте позже');
      setStep('plans');
    } finally {
      setBusy('');
    }
  };

  orderNow.current = makeOrder;

  const firstKind = payKind(methods);

  const switchWay = (next: Way) => {
    const kind: PayKind = next === 'alipay' ? 'alipay' : 'transfer';
    const current: PayKind = way === 'alipay' ? 'alipay' : 'transfer';
    if (kind !== current && months) {
      makeOrder(months, kind);
    } else {
      setWay(next);
    }
  };

  const pick = async () => {
    setBusy('pick');
    setError('');
    try {
      const shot = await pickReceipt();
      if (shot) {
        setPicked(shot);
        setStep('shot');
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
      setPaid({user: result.user, note: result.note});
      sky.act({flash: true, fly: 'swoop'});
      setStep('done');
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy('');
    }
  };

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
      received();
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
  const ways: Way[] = [
    ...(methods.length === 0 || methods.includes('transfer') || way !== 'alipay' ? (transferWays.length ? transferWays : (['transfer'] as Way[])) : []),
    ...(methods.includes('alipay') || way === 'alipay' ? (['alipay'] as Way[]) : []),
  ];

  const backTo: Partial<Record<Step, Step>> = {
    ...(mode === 'forced' ? {plans: 'pick'} : {}),
    ...(onlyCode ? {} : {code: codeFrom}),
    pay: 'plans',
    shot: 'pay',
    friend: 'pick',
    paste: offers.length ? 'friend' : mode === 'forced' ? 'pick' : onlyCode ? 'code' : 'plans',
  };
  const previous = busy ? undefined : backTo[step];
  const left =
    busy === 'upload' || busy === 'redeem' || step === 'done' || step === 'got'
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
      goal={busy === 'upload' || busy === 'redeem' ? 0.85 : MOON[step]}
      busy={!!busy || friend.busy}
      left={left}
      head={step === 'pick' ? <StepHead title="Регистрация" now={2} /> : undefined}
      back={previous ? () => go(previous) : undefined}>
      {step === 'pick' ? (
        <>
          <Hint text="Выберите, как подключиться" />
          <View style={{flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 26}}>
            <FangBtn testID="pick-plans" half title="Подписка" note={`от ${rub(best)} в месяц`} onPress={() => go('plans')} />
            <FangBtn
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
                onPress={() => makeOrder(p.months, firstKind)}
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
            {node(<FangBtn testID="access-code-send" title="Открыть доступ" onPress={redeem} disabled={!code.trim()} />)}
          </>
        )
      ) : null}

      {step === 'pay' && order ? (
        <>
          <Ask title="Переведите ровно" />
          <Text testID="pay-amount" style={{color: t.text, fontFamily: t.font.sans, fontSize: 46, lineHeight: 54, letterSpacing: -1.6, textAlign: 'center'}}>
            {rub(order.amount)}
          </Text>
          <TextBtn title={`${monthsLabel(order.months)}, ${mode === 'renew' && order.account ? `ключ ${order.account}, ` : ''}счёт № ${order.id}`} icon="edit" onPress={() => go('plans')} disabled={!!busy} testID="pay-change" />
          {ways.length > 1 ? <Segmented value={way} onChange={switchWay} options={ways.map(value => ({value, label: WAY_LABEL[value]}))} /> : null}
          {way === 'alipay' ? (
            <Requisite value={order.requisites.alipay ?? '—'} copy={order.requisites.alipay ?? ''} testID="pay-alipay" />
          ) : way === 'card' ? (
            <Requisite value={formatCard(order.requisites.card) || '—'} copy={order.requisites.card ?? ''} testID="pay-card" />
          ) : (
            <Requisite value={formatPhone(order.requisites.phone) || '—'} copy={order.requisites.phone ?? ''} testID="pay-phone" />
          )}
          <Text style={{color: t.muted, fontFamily: t.font.sans, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 10}}>
            {[order.requisites.bank, order.requisites.holder].filter(Boolean).join(', ')}
            {way === 'alipay' ? '\nВ приложении Т-Банка или СберБанк Онлайн выберите перевод за рубеж: Китай, на Alipay. Сумма к списанию - в рублях.' : ''}
          </Text>
          <StepError text={error} />
          {node(<FangBtn testID="receipt-pick" title="Загрузить чек" onPress={pick} busy={busy === 'pick'} disabled={!!busy} />)}
        </>
      ) : null}

      {step === 'shot' && picked ? (
        busy === 'upload' ? (
          <View style={{paddingBottom: 60}}>
            <Ask title="Готовим ваш ключ" note="Это может занять до трёх минут" />
          </View>
        ) : (
          <>
            {picked.uri ? (
              <Image
                source={{uri: picked.uri}}
                accessibilityLabel="Скриншот чека"
                style={{width: 120, height: 168, borderRadius: 10, alignSelf: 'center', marginBottom: 18}}
                resizeMode="contain"
                testID="receipt-preview"
              />
            ) : null}
            <Ask title="Это ваш чек?" note="Перевод проверим. Если он не найдётся, ключ отключится." />
            <StepError text={error} />
            {node(<FangBtn testID="receipt-upload" title="Отправить" onPress={upload} disabled={!!busy} />)}
            <TextBtn title="Другой скриншот" onPress={pick} disabled={!!busy} testID="receipt-other" />
          </>
        )
      ) : null}

      {step === 'done' ? (
        <>
          <Ask title={mode === 'forced' ? 'Ключ готов' : paid?.free ? 'Доступ открыт, платить не нужно' : onlyCode ? 'Доступ открыт' : 'Подписка продлена'} note={paid?.note ? paid.note.charAt(0).toUpperCase() + paid.note.slice(1) : undefined} />
          {node(
            <FangBtn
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
              {node(<FangBtn testID={`friend-accept-${item.id}`} title="Принять" onPress={() => accept(item)} busy={busy === 'accept'} disabled={!!busy} />)}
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
              <FangBtn testID="share-code-send" title="Принять" onPress={() => friend.redeem(friend.typed)} busy={friend.busy} />
            ) : (
              <FangBtn testID="share-code-paste" title="Вставить ключ" onPress={friend.paste} busy={friend.busy} />
            ),
          )}
        </>
      ) : null}

      {step === 'got' ? (
        <>
          <Ask title="Ключ у вас" note="Подписка не нужна" />
          <StepError text={error} />
          {node(
            <FangBtn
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
