import {useEffect, useRef, useState, type RefObject} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance} from 'react-native';

import {AccessCodeField, codeLooksWhole, heldCode, holdCode, isSharedKey} from '../accessCode';
import {ApiError, DEFAULT_API_URL} from '../api';
import {useAuth} from '../auth';
import {DiagnosticsButton} from '../DiagnosticsButton';
import {record} from '../diagnostics';
import {cleanCode, describeError, passwordProblem, validEmail} from '../format';
import {Icon} from '../icons';
import {ServerUrlEditor} from '../ServerUrlEditor';
import {BatPick, useSky} from '../sky/Sky';
import {Ask, Hint, StepError, StepFrame, StepHead} from '../sky/StepFrame';
import {fontStyle, useTheme} from '../theme';
import {Body, Sheet, TextBtn} from '../ui';
import {PhaseBtn} from '../PhaseBtn';

const CODE_LENGTH = 4;

/** Четыре точки вместо поля: цифры встают на их место. Настоящее поле ввода лежит поверх невидимым. */
function CodeField({value, onChange, disabled}: {value: string; onChange: (v: string) => void; disabled: boolean}) {
  const t = useTheme();
  return (
    <View style={{height: 88, alignItems: 'center', justifyContent: 'center'}}>
      <View pointerEvents="none" style={{flexDirection: 'row'}}>
        {Array.from({length: CODE_LENGTH}, (_, i) => (
          <View key={i} style={{width: 66, height: 88, alignItems: 'center', justifyContent: 'center'}}>
            {value[i] ? (
              <Text style={{color: t.text, ...fontStyle(t, 'display', '700'), fontSize: 78, lineHeight: 86}}>{value[i]}</Text>
            ) : (
              <View style={{width: 12, height: 12, borderRadius: 6, backgroundColor: i === value.length ? t.signal : t.goldLine}} />
            )}
          </View>
        ))}
      </View>
      <TextInput
        testID="login-code"
        accessibilityLabel="Код из 4 цифр"
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        autoFocus
        caretHidden
        keyboardType="number-pad"
        maxLength={CODE_LENGTH}
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        style={[StyleSheet.absoluteFill, {opacity: 0.011, fontSize: 20, textAlign: 'center'}]}
      />
    </View>
  );
}

/** Строка пароля: как почта, но с глазом справа. */
function PasswordField({value, onChange, onSubmit, placeholder, fresh, field}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder: string;
  fresh: boolean;
  field: RefObject<TextInputInstance | null>;
}) {
  const t = useTheme();
  const [shown, setShown] = useState(false);
  return (
    <View>
      <TextInput
        ref={field}
        testID="login-password"
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={t.dark ? '#85838d' : '#85858f'}
        secureTextEntry={!shown}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={128}
        textContentType={fresh ? 'newPassword' : 'password'}
        autoComplete={fresh ? 'new-password' : 'current-password'}
        returnKeyType="go"
        onSubmitEditing={onSubmit}
        style={{color: t.text, fontFamily: t.font.sans, fontSize: 22, height: 60, paddingVertical: 0, paddingHorizontal: 48, textAlign: 'center', borderBottomWidth: 1, borderBottomColor: t.goldLine}}
      />
      <Pressable
        testID="login-eye"
        accessibilityRole="button"
        accessibilityLabel={shown ? 'Скрыть пароль' : 'Показать пароль'}
        onPress={() => setShown(v => !v)}
        style={{position: 'absolute', right: 0, top: 6, width: 48, height: 48, alignItems: 'center', justifyContent: 'center'}}>
        <Icon name={shown ? 'eyeOff' : 'eye'} size={22} color={t.muted} />
      </Pressable>
    </View>
  );
}

const TITLE = {fresh: 'Регистрация', enter: 'Вход', reset: 'Новый пароль'};
const PASSWORD_HINT = {fresh: 'Придумайте пароль', enter: 'Пароль', reset: 'Новый пароль'};

/** Ждать до следующего письма: секунды, а от минуты - минуты. */
const waitText = (s: number) => (s < 60 ? `${s} с` : `${Math.ceil(s / 60)} мин`);

/**
 * Встречает всех мальчик. Новый человек первым делом выбирает своего персонажа (шаг who): девочка сверху, мальчик снизу, обоих можно покрутить.
 * Вход - почта и пароль, без письма. Регистрация и «Забыли пароль?» - почта, новый пароль и код из письма.
 * Код нужен ещё в двух случаях: суперадмину после пароля и на старом сервере, который пароля не знает.
 */
export function LoginScreen() {
  const t = useTheme();
  const auth = useAuth();
  const sky = useSky();
  const [step, setStep] = useState<'start' | 'invite' | 'who' | 'form' | 'code'>('start');
  const [invite, setInvite] = useState(heldCode);
  const [mode, setMode] = useState<'fresh' | 'enter' | 'reset'>('fresh');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [serverOpen, setServerOpen] = useState(false);
  const passwordField = useRef<TextInputInstance>(null);
  /** Старый свой сервер не знает пароля (вход) или новых людей (регистрация): тогда прежний вход, по списку и коду. */
  const listOnly = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) {
      return undefined;
    }
    const timer = setTimeout(() => setCooldown(value => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  /** Просит письмо с кодом тем путём, который подходит этому входу; возвращает, через сколько секунд можно ещё раз. */
  const askCode = async () => {
    listOnly.current = false;
    if (mode === 'reset') {
      return auth.requestCode(email);
    }
    try {
      if (mode === 'fresh') {
        return await auth.buyRequest(email);
      }
      return await auth.passwordLogin(email, password);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'http_404')) {
        throw e;
      }
      listOnly.current = true;
      return auth.requestCode(email);
    }
  };

  const send = async () => {
    if (busy) {
      return;
    }
    if (!validEmail(email)) {
      setError('Проверьте адрес, например name@mail.ru');
      return;
    }
    const weak = mode === 'enter' ? (password ? '' : 'Введите пароль') : passwordProblem(password, email);
    if (weak) {
      setError(weak);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const wait = await askCode();
      if (wait === null) {
        sky.act({flash: true}); // пароль подошёл, вход открыт: экран сейчас сменится
        return;
      }
      setStep('code');
      setCode('');
      setCooldown(wait);
      sky.act({ripple: 1});
    } catch (e) {
      record('requestCode', e);
      if (e instanceof ApiError && e.code === 'locked' && /запросов кода/.test(e.message)) {
        // старый сервер новых кодов пока не даст, но письма уже ушли (почта бывает медленной): последний код ещё можно ввести
        setStep('code');
        setCode('');
        setError('Новый код можно будет запросить позже. Введите код из последнего письма.');
      } else {
        setError(describeError(e));
      }
    }
    setBusy(false);
  };

  const submit = async (value: string) => {
    setBusy(true);
    try {
      if (listOnly.current) {
        await auth.verifyCode(email, value);
      } else if (mode === 'enter') {
        await auth.passwordLogin(email, password, value);
      } else {
        await (mode === 'fresh' ? auth.buyVerify : auth.verifyCode)(email, value, password);
      }
      sky.act({flash: true});
    } catch (e) {
      record('login', e);
      setError(describeError(e));
      setCode('');
      setBusy(false);
      if (e instanceof ApiError && (e.code === 'weak_password' || e.code === 'invalid_password')) {
        setStep('form'); // дело в пароле, а не в коде: код ещё действует
      }
    }
  };

  const typeCode = (raw: string) => {
    const value = cleanCode(raw);
    setCode(value);
    if (value) {
      setError('');
      sky.act({ripple: 0.55});
    }
    // четвёртая цифра - сразу проверка, отдельной кнопки нет
    if (value.length === CODE_LENGTH && !busy) {
      submit(value);
    }
  };

  const begin = (next: typeof mode) => {
    setMode(next);
    setStep(next === 'fresh' ? 'who' : 'form');
    setPassword('');
    setError('');
    if (next !== 'fresh' && !email) {
      setEmail(auth.lastEmail); // на этом телефоне уже входили: почту вспоминать не нужно
    }
    sky.act({ripple: 0.8});
  };

  const back = () => {
    if (step === 'form' && mode === 'reset') {
      begin('enter');
      return;
    }
    setStep(step === 'code' ? 'form' : step === 'form' && mode === 'fresh' ? 'who' : step === 'who' && heldCode() ? 'invite' : 'start');
    setCode('');
    setError('');
  };

  /** С первого экрана без кода доступа: введённый раньше и брошенный код не должен сработать сам. */
  const beginClean = (next: typeof mode) => {
    holdCode('');
    setInvite('');
    begin(next);
  };

  /** Код доступа проверит сервер, когда почта подтверждена; здесь - только что он дописан. */
  const keepInvite = () => {
    if (!codeLooksWhole(invite) && !isSharedKey(invite)) {
      setError('Проверьте код: он выглядит как VAMP-7K2M-9QXD');
      return;
    }
    holdCode(invite.trim());
    begin('fresh');
  };

  const type = (set: (v: string) => void) => (value: string) => {
    set(value);
    setError('');
    sky.act({ripple: 0.4});
  };

  return (
    <StepFrame
      goal={step !== 'code' ? 0.26 : 0.36 + code.length * 0.16}
      busy={busy}
      stage={step === 'who' ? <BatPick /> : undefined}
      back={step === 'start' ? undefined : busy ? () => undefined : back}
      left={step === 'start' ? undefined : {title: 'Назад', onPress: back, disabled: busy, testID: 'login-prev'}}
      head={step === 'start' ? (
        // свой сервер до входа: долгое нажатие на приветствие
        <Pressable testID="login-hello" accessible={false} delayLongPress={1200} onLongPress={() => setServerOpen(true)}>
          <StepHead title="Добро пожаловать" size={30} />
        </Pressable>
      ) : step === 'who' ? (
        <View style={{paddingTop: 44, paddingHorizontal: 20}}>
          <Ask title="Выберите Крылана" />
        </View>
      ) : step === 'invite' ? undefined : <StepHead title={TITLE[mode]} now={mode !== 'fresh' ? undefined : step === 'form' ? 0 : 1} />}
      right={
        // обычному человеку адрес сервера ни к чему; кнопка видна только тому, кто уже перешёл на свой сервер, чтобы было как вернуться
        auth.apiUrl === DEFAULT_API_URL ? undefined : <Pressable
          testID="login-server"
          accessibilityRole="button"
          accessibilityLabel="Свой сервер"
          onPress={() => setServerOpen(true)}
          style={{width: 48, height: 48, alignItems: 'center', justifyContent: 'center'}}>
          <Icon name="sliders" size={22} color={t.muted} />
        </Pressable>
      }>
      {step === 'start' ? (
        <>
          <View style={{flexDirection: 'row', justifyContent: 'center', gap: 14}}>
            <PhaseBtn testID="login-new" half title="Регистрация" onPress={() => beginClean('fresh')} />
            <PhaseBtn testID="login-have" half side title="Вход" onPress={() => beginClean('enter')} />
          </View>
          <View style={{marginTop: 14}}>
            <TextBtn
              testID="login-invite"
              title="У меня есть код доступа"
              onPress={() => {
                setError('');
                setStep('invite');
              }}
            />
          </View>
        </>
      ) : step === 'invite' ? (
        <>
          <Ask title="Введите код доступа" note="Его даёт тот, кто вас пригласил" />
          <AccessCodeField value={invite} onChange={type(setInvite)} onSubmit={keepInvite} />
          <StepError text={error} />
          <View style={{marginTop: 26}}>
            <PhaseBtn testID="access-code-next" title="Дальше" onPress={keepInvite} disabled={!invite.trim()} />
          </View>
        </>
      ) : step === 'who' ? (
        <>
          <PhaseBtn testID="login-who-next" title="Дальше" onPress={() => setStep('form')} />
        </>
      ) : step === 'form' ? (
        <>
          {mode === 'enter' ? null : <Hint text={mode === 'fresh' && heldCode() ? 'Подтвердите почту, и доступ откроется' : 'Введите почту, пришлём на неё код'} />}
          <TextInput
            testID="login-email"
            accessibilityLabel="Почта"
            value={email}
            onChangeText={type(setEmail)}
            placeholder="name@mail.ru"
            placeholderTextColor={t.dark ? '#85838d' : '#85858f'}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
            autoComplete="email"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => passwordField.current?.focus()}
            style={{color: t.text, fontFamily: t.font.sans, fontSize: 22, height: 60, padding: 0, textAlign: 'center', borderBottomWidth: 1, borderBottomColor: t.goldLine}}
          />
          <PasswordField
            key={mode}
            field={passwordField}
            value={password}
            onChange={type(setPassword)}
            onSubmit={send}
            placeholder={PASSWORD_HINT[mode]}
            fresh={mode !== 'enter'}
          />
          <StepError text={error} />
          <View style={{marginTop: 26}}>
            <PhaseBtn
              testID="login-send"
              title={mode === 'enter' ? (busy ? 'Входим' : 'Войти') : busy ? 'Отправляем' : 'Получить код'}
              onPress={send}
              busy={busy}
            />
          </View>
          {mode === 'enter' ? (
            <View style={{marginTop: 4}}>
              <TextBtn testID="login-forgot" title="Забыли пароль?" onPress={() => begin('reset')} disabled={busy} />
              <TextBtn testID="login-to-new" title="Нет аккаунта? Регистрация" onPress={() => begin('fresh')} disabled={busy} />
            </View>
          ) : mode === 'fresh' ? (
            <View style={{marginTop: 4}}>
              <TextBtn testID="login-to-enter" title="Уже есть аккаунт? Войти" onPress={() => begin('enter')} disabled={busy} />
            </View>
          ) : null}
        </>
      ) : (
        <>
          <Hint text={busy && mode === 'fresh' && code.length === CODE_LENGTH ? 'Готовим ваш ключ' : 'Введите код из письма'} />
          <TextBtn title={email.trim()} icon="edit" onPress={back} disabled={busy} testID="login-back" />
          <CodeField value={code} onChange={typeCode} disabled={busy} />
          <StepError text={error} />
          <View style={{marginTop: 10}}>
            <TextBtn
              testID="login-again"
              title={cooldown > 0 ? `Отправить ещё раз через ${waitText(cooldown)}` : 'Отправить ещё раз'}
              onPress={send}
              disabled={busy || cooldown > 0}
            />
          </View>
          {cooldown > 0 || error ? null : (
            <Text style={{color: t.muted, fontFamily: t.font.sans, fontSize: 15, lineHeight: 21, textAlign: 'center'}}>Письма нет? Проверьте адрес и «Спам»</Text>
          )}
        </>
      )}
      <Sheet visible={serverOpen} onClose={() => setServerOpen(false)} title="Свой сервер">
        <Body muted>Меняйте, только если он у вас есть.</Body>
        <ServerUrlEditor onSaved={() => setServerOpen(false)} />
        {/* войти не получается: журнал можно отправить поддержке и до входа */}
        <DiagnosticsButton />
      </Sheet>
    </StepFrame>
  );
}
