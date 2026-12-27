import {useEffect, useRef, type ReactNode} from 'react';
import {BackHandler, KeyboardAvoidingView, ScrollView, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useTheme} from '../theme';
import {Heading, TextBtn} from '../ui';
import {useKeyboardOpen} from '../useKeyboardOpen';
import {SkyStage, useSkyHands} from './Sky';

type Corner = {title: string; onPress: () => void; testID?: string; disabled?: boolean};

/**
 * Экран одного шага (вход, подписка, оплата): сверху живой шар, снизу один вопрос и одно главное действие.
 * head - название и путь над шаром (StepHead); back - что делает системная кнопка «назад»; stage - то, что лежит поверх шара (камера).
 */
export function StepFrame({goal, busy, lens, left, right, head, back, stage, children, testID}: {
  goal: number;
  busy?: boolean;
  lens?: boolean;
  left?: Corner;
  right?: ReactNode;
  head?: ReactNode;
  back?: () => void;
  stage?: ReactNode;
  children: ReactNode;
  testID?: string;
}) {
  const insets = useSafeAreaInsets();
  const typing = useKeyboardOpen();
  const goBack = useRef(back);
  goBack.current = back;

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      goBack.current?.();
      return !!goBack.current;
    });
    return () => sub.remove();
  }, []);

  // на Android экран занимает всё окно (edge-to-edge), и система больше не сжимает его под клавиатуру: место отводим сами
  return (
    <KeyboardAvoidingView testID={testID} behavior="padding" style={{flex: 1}}>
      {head ? <View style={{paddingTop: insets.top + 8}}>{head}</View> : null}
      <SkyStage goal={goal} busy={busy} lens={lens} style={{flex: 1, minHeight: typing ? 24 : head ? 60 : 130, paddingTop: head ? 0 : insets.top}}>
        {stage}
      </SkyStage>
      <View pointerEvents="box-none" style={{position: 'absolute', top: insets.top + 8, left: 12, right: 12, flexDirection: 'row', justifyContent: 'space-between'}}>
        <View>{left ? <TextBtn {...left} /> : null}</View>
        <View>{right}</View>
      </View>
      <ScrollView
        style={{flexGrow: 0, flexShrink: 1}}
        contentContainerStyle={{paddingHorizontal: 28, paddingTop: 8, paddingBottom: typing ? 14 : insets.bottom + 28}}
        keyboardShouldPersistTaps="handled"
        bounces={false}
        showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Вопрос шага и строка под ним. */
export function Ask({title, note}: {title: string; note?: string}) {
  const t = useTheme();
  return (
    <View style={{alignItems: 'center', gap: 6}}>
      <Heading size={23} style={{textAlign: 'center'}}>
        {title}
      </Heading>
      {note ? <Text style={{color: t.muted, fontFamily: t.font.sans, fontSize: 16, lineHeight: 22, textAlign: 'center'}}>{note}</Text> : null}
    </View>
  );
}

/** Одна строка-подсказка над полем или кнопками. */
export function Hint({text}: {text: string}) {
  const t = useTheme();
  return <Text style={{color: t.text, fontFamily: t.font.sans, fontSize: 17, lineHeight: 24, textAlign: 'center'}}>{text}</Text>;
}

/** Верх экрана: что происходит и, для нового человека, на каком он шаге. Строка названия вровень с кнопками в углах. */
export function StepHead({title, now, size = 23}: {title: string; now?: number; size?: number}) {
  const typing = useKeyboardOpen();
  return (
    <View style={{alignItems: 'center', gap: 10}}>
      <View style={{height: 48, justifyContent: 'center'}}>
        <Heading size={size}>{title}</Heading>
      </View>
      {now === undefined || typing ? null : <StepPath now={now} />}
    </View>
  );
}

const PATH = ['Почта', 'Код', 'Подписка'];

/** Путь нового человека: где он сейчас и что впереди. now - номер шага с нуля. */
function StepPath({now}: {now: number}) {
  const t = useTheme();
  return (
    <View
      testID="step-path"
      accessible
      accessibilityLabel={`Шаг ${now + 1} из ${PATH.length}: ${PATH[now]}`}
      style={{flexDirection: 'row', justifyContent: 'center'}}>
      {PATH.map((name, i) => (
        <View key={name} style={{width: 92, alignItems: 'center', gap: 7}}>
          {i ? <View style={{position: 'absolute', top: 5, right: 56, width: 72, height: 1, backgroundColor: i <= now ? t.signal : t.goldLine}} /> : null}
          <View style={{width: 11, height: 11, borderRadius: 6, borderWidth: 1, borderColor: i <= now ? t.signal : t.goldLine, backgroundColor: i <= now ? t.signal : t.bg}} />
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.2} style={{alignSelf: 'stretch', textAlign: 'center', color: i === now ? t.text : t.muted, fontFamily: t.font.sans, fontSize: 14, lineHeight: 18}}>
            {name}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** Ошибка шага: крылан пугается, слова - под полем. */
export function StepError({text}: {text: string}) {
  const t = useTheme();
  const sky = useSkyHands();
  useEffect(() => {
    if (text) {
      sky.act({fly: 'scare'});
    }
  }, [sky, text]);
  return text ? (
    <Text accessibilityRole="alert" style={{color: t.signalSoft, fontFamily: t.font.sans, fontSize: 16, lineHeight: 22, textAlign: 'center', marginTop: 12}}>
      {text}
    </Text>
  ) : null;
}
