import {useEffect, useRef, useState} from 'react';
import {Animated, Pressable, View} from 'react-native';

import {getNativeVampnDesktop} from '../specs/NativeVampnDesktop';
import {useAppUpdate} from './appUpdate';
import {Icon} from './icons';
import {useTheme} from './theme';
import {Body} from './ui';
import {useLoop, useUpdate} from './UpdateSquare';

/** Сколько виден ответ проверки. */
export const ANSWER_MS = 4000;

/**
 * Какая версия vampn стоит (номер ставит сборка, руками его нигде не пишут) и значок рядом: нажали - проверяем, нет ли новой.
 * Есть - на его месте «Обновить до ...», нажатие сразу ставит её.
 */
export function VersionLine() {
  const t = useTheme();
  const installed = useAppUpdate()?.installed?.version;
  const update = useUpdate();
  const [computer, setComputer] = useState<string>();
  const [state, setState] = useState<'rest' | 'busy' | 'latest' | 'fail'>('rest');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const spin = useLoop(900, state === 'busy');
  useEffect(() => {
    getNativeVampnDesktop()?.version().then(setComputer, () => undefined);
    return () => clearTimeout(timer.current);
  }, []);
  const version = computer ?? installed;
  if (!version) {
    return null;
  }

  const check = async () => {
    clearTimeout(timer.current);
    setState('busy');
    const answer = await update.check();
    setState(answer === 'latest' || answer === 'fail' ? answer : 'rest');
    timer.current = setTimeout(() => setState('rest'), ANSWER_MS);
  };
  const look = update.look?.step === 'done' ? null : update.look;
  const works = look?.step === 'load' || look?.step === 'install';
  const text =
    look?.step === 'load'
      ? `Скачиваем ${look.version}${look.progress === null ? '' : `, ${look.progress}%`}`
      : look?.step === 'install'
        ? `Ставим ${look.version}`
        : look || state === 'rest'
          ? `Версия ${version}`
          : state === 'busy'
            ? 'Проверяем'
            : state === 'latest'
              ? `Версия ${version}, последняя`
              : 'Не получилось проверить';
  return (
    <View style={{flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', minHeight: 44}}>
      <Body muted selectable testID="version" style={{fontSize: 14}}>
        {text}
      </Body>
      {works ? null : look ? (
        <Pressable
          testID="version-update"
          accessibilityRole="button"
          onPress={update.press}
          style={({pressed}) => ({flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingLeft: 14, opacity: pressed ? 0.6 : 1})}>
          <Body weight="600" style={{fontSize: 14, color: t.signal}}>{`Обновить до ${look.version}`}</Body>
          <Icon name="download" size={16} color={t.signal} />
        </Pressable>
      ) : (
        <Pressable
          testID="version-check"
          accessibilityRole="button"
          accessibilityLabel="Проверить обновление"
          disabled={state === 'busy'}
          onPress={check}
          style={({pressed}) => ({width: 44, height: 44, marginRight: -44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1})}>
          <Animated.View style={state === 'busy' ? {transform: [{rotate: spin.interpolate({inputRange: [0, 1], outputRange: ['0deg', '360deg']})}]} : undefined}>
            <Icon name={state === 'latest' ? 'check' : 'refresh'} size={17} color={state === 'latest' ? t.signal : t.muted} />
          </Animated.View>
        </Pressable>
      )}
    </View>
  );
}
