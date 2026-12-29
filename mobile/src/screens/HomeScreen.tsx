import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {RefreshControl, ScrollView, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useAuth} from '../auth';
import {BatFace} from '../BatFace';
import {Chip} from '../Chip';
import {ToyIcon} from '../ToyIcon';
import {CountryPicker} from '../CountryPicker';
import {PhaseBtn} from '../PhaseBtn';
import {elsewhere, isGuest, keyTitle, powerKeys, receivedKeys} from '../keysModel';
import {tellDevice} from '../keys/model';
import {KeyForHere, NoKey} from '../NoKey';
import {withoutKey} from '../purchase';
import {parseStatus} from '../serviceStatus';
import {BatSpot, SkyStage, useSky} from '../sky/Sky';
import {fontStyle, useTheme} from '../theme';
import {formatBytes, tunnelAvailable} from '../tunnel';
import {PowerButton, useTunnelPower} from '../TunnelPower';
import {takeConnect} from '../tunnelSession';
import {Body, Heading, Notice, Pill, Row, Sheet, TextBtn} from '../ui';
import {UpdateSquare} from '../UpdateSquare';
import {useReconnect} from '../useReconnect';

const TITLE = {off: 'VPN выключен', starting: 'Подключаем', on: 'VPN включён', stopping: 'Отключаем'} as const;

/**
 * Сколько прошло через VPN с момента включения: слева и справа от нити, над кнопкой.
 * Там свободно, поэтому крупный шрифт телефона ничего не сдвигает и не наезжает на подпись под кнопкой.
 */
function Traffic({down, up}: {down: number; up: number}) {
  const t = useTheme();
  const part = (value: number, word: string) => (
    <View style={{flex: 1, alignItems: 'center', paddingHorizontal: 12}}>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 18, lineHeight: 24}}>{formatBytes(value)}</Text>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={{color: t.muted, fontFamily: t.font.sans, fontSize: 14, lineHeight: 19}}>{word}</Text>
    </View>
  );
  return (
    <View testID="home-traffic" pointerEvents="none" style={{position: 'absolute', left: 0, right: 0, bottom: 10, flexDirection: 'row'}}>
      {part(down, 'Скачано')}
      <View style={{width: 40}} />
      {part(up, 'Отправлено')}
    </View>
  );
}

/** Главный экран: включить и выключить VPN. Остальное появляется, только когда нужно человеку. */
export function HomeScreen({onHelp, onKeys}: {onHelp: () => void; onKeys: (paste?: boolean) => void}) {
  const t = useTheme();
  const {api, user, refreshUser} = useAuth();
  const keys = useMemo(() => powerKeys(user), [user]);
  const power = useTunnelPower(keys.names, !!user, keys.foreign, user?.lent ?? []);
  const {phase} = power;
  const [serverDown, setServerDown] = useState(false);
  /** Человек потянул экран вниз: только тогда виден кружок загрузки. */
  const [pulled, setPulled] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const insets = useSafeAreaInsets();
  const sky = useSky();
  const [height, setHeight] = useState(0);

  // Нажатие: от кнопки вверх по нити уходит заряд и бьёт в шар. Выключение: волна сверху вниз, свет стекает обратно в кнопку.
  const {visible: canConnect, press: pressPower} = power;
  const toggle = useCallback(() => {
    if (phase !== 'stopping') {
      sky.act({charge: phase === 'off' ? 1 : -1});
    }
    pressPower();
  }, [phase, pressPower, sky]);

  // Включился: от шара расходится защитный круг, крылан пролетает навстречу. Не вышло - крылан пугается.
  const before = useRef(phase);
  useEffect(() => {
    if (before.current === 'starting' && phase === 'on') {
      sky.act({flash: true, fly: 'swoop', shield: true});
    } else if (before.current === 'starting' && phase === 'off' && power.error) {
      sky.act({fly: 'scare'});
    }
    before.current = phase;
  }, [phase, power.error, sky]);

  // VPN держится: сервер запоминает, на каком устройстве стоит ключ (видно в «Ключах»)
  const {keyName} = power;
  useEffect(() => {
    if (phase !== 'on' || !keyName) {
      return undefined;
    }
    const timer = setTimeout(() => tellDevice(api, keyName), 5000);
    return () => clearTimeout(timer);
  }, [api, keyName, phase]);

  // только что получил ключ и нажал «Подключиться»
  useEffect(() => {
    if (canConnect && phase === 'off' && takeConnect()) {
      toggle();
    }
  }, [canConnect, phase, toggle]);

  const load = useCallback(async () => {
    try {
      // заодно перечитываем «мои ключи»: без ключей большая кнопка VPN пропадает
      refreshUser().catch(() => undefined);
      setServerDown(parseStatus((await api.status()).text).state === 'down');
    } catch {
      // о пропавшей связи говорит плашка над меню
    }
  }, [api, refreshUser]);

  useEffect(() => {
    load();
  }, [load]);

  useReconnect(load);

  /** Включать нечем: здесь же бесплатные дни, оплата и чужой ключ. */
  const none = withoutKey(user);
  const away = elsewhere(user);
  const known = [...(user?.accounts ?? []), ...receivedKeys(user)];
  const titleOf = (name: string) => keyTitle(known.find(k => k.name === name) ?? {name});
  const soundOn = sky.sound !== false;
  const held = receivedKeys(user).find(k => k.name === power.keyName && k.status === 'accepted');
  const several = keys.names.length > 1;
  const keyLine = power.keyName ? titleOf(power.keyName) : '';

  const title = !power.visible
    ? !tunnelAvailable()
      ? 'VPN недоступен в этой сборке'
      : (none ?? away)?.title ?? 'Ключа пока нет'
    : power.stalled
    ? 'Нет связи с сервером VPN'
    : TITLE[phase];
  const trouble = power.visible && (!!power.error || power.stalled || (serverDown && phase !== 'on'));

  return (
    <View style={{flex: 1}} onLayout={e => setHeight(e.nativeEvent.layout.height)}>
      <ScrollView
        contentContainerStyle={{minHeight: height}}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={pulled}
            onRefresh={() => {
              setPulled(true);
              load().finally(() => setPulled(false));
            }}
            tintColor={t.muted}
            progressViewOffset={insets.top}
          />
        }>
        {/* ключ слева, работа, звук и страна справа; шар начинается ниже: они его не закрывают при любых названиях */}
        <View style={{paddingTop: Math.max(12, insets.top), marginBottom: -36, zIndex: 1, flexDirection: 'row', justifyContent: 'space-between', gap: 6, paddingHorizontal: 10}}>
          {power.keyName ? (
            <BatSpot name="perchKey">
              <Chip
                testID="home-key"
                mark={<ToyIcon name="key" size={17} />}
                title={keyLine}
                label={several ? `Ключ ${keyLine}. Выбрать другой` : `Ключ ${keyLine}`}
                onPress={several ? () => setChoosing(true) : undefined}
              />
            </BatSpot>
          ) : (
            <View />
          )}
          <View style={{flexDirection: 'row', flexShrink: 1, gap: 6}}>
            {/* кому крылан мешает, отправляет его работать на серверы: он улетает и не показывается, пока не позовут */}
            <Chip
              testID="home-work"
              mark={<BatFace size={22} faded={sky.working} />}
              label={sky.working ? 'Позвать крылана с планеты' : 'Отправить крылана на планету'}
              onPress={() => sky.setWorking(!sky.working)}
            />
            {/* в узком окне сжимаются названия, а не значок */}
            <View style={{flexShrink: 0}}>
              <BatSpot name="perchSound">
                <Chip
                  testID="home-sound"
                  mark={<ToyIcon name={soundOn ? 'sound' : 'mute'} size={18} />}
                  label={soundOn ? 'Выключить звук' : 'Включить звук'}
                  onPress={() => sky.setSound(!soundOn)}
                />
              </BatSpot>
            </View>
            {power.visible && power.keyName ? (
              <BatSpot name="perch">
                <CountryPicker name={power.keyName} shareId={keys.foreign.find(f => f.name === power.keyName)?.id} />
              </BatSpot>
            ) : null}
          </View>
        </View>
        <SkyStage
          goal={phase === 'on' ? 0.42 : phase === 'off' ? 1 : 0.7}
          busy={phase === 'starting' || phase === 'stopping'}
          flow={phase === 'stopping' ? -1 : 1}
          live={phase === 'on'}
          idle={phase === 'off'}
          style={{flexGrow: 1, minHeight: 210}}>
          {serverDown && phase !== 'on' ? (
            <View pointerEvents="none" style={{paddingTop: 32, alignItems: 'center'}}>
              <View>
                <Pill text="Сервер сейчас не отвечает" tone="signal" />
              </View>
            </View>
          ) : null}
          {power.visible && phase === 'on' && power.rx + power.tx > 0 ? <Traffic down={power.rx} up={power.tx} /> : null}
        </SkyStage>

        <View style={{alignItems: 'center', paddingHorizontal: 24, paddingTop: 34, paddingBottom: 14}}>
          {power.visible ? <PowerButton phase={phase} onPress={toggle} /> : null}
          <View testID="tunnel-power-pill" accessibilityLiveRegion="polite" style={{marginTop: 14}}>
            <BatSpot name="word">
              <Heading size={25} style={{textAlign: 'center', color: phase === 'off' ? t.idle : phase === 'on' ? t.shield : t.text}}>
                {title}
              </Heading>
            </BatSpot>
          </View>

          {phase === 'on' && power.server ? <Body muted>Страна: {power.server}</Body> : null}


          {!power.visible && tunnelAvailable() && !isGuest(user) ? (
            <View style={{alignSelf: 'stretch', marginTop: 18}}>
              {user?.offers ? (
                <PhaseBtn title="Принять ключ" note="вам передали" onPress={() => onKeys()} testID="home-offer" />
              ) : none ? (
                <NoKey state={none} onPaste={() => onKeys(true)} />
              ) : away ? (
                <KeyForHere create={away.create} onKeys={() => onKeys()} onPaste={() => onKeys(true)} />
              ) : (
                <PhaseBtn title="Получить ключ" onPress={() => onKeys()} testID="home-get-key" />
              )}
            </View>
          ) : null}

          {power.visible && (power.error || power.notice || (held && !held.active)) ? (
            <View style={{alignSelf: 'stretch', marginTop: 12, gap: 10}}>
              {held && !held.active ? <Notice kind="error" text="Ключ отключён: он заработает, когда владелец продлит подписку." /> : null}
              {power.error ? <Notice kind="error" text={power.error} /> : power.notice ? <Notice kind="info" text={power.notice} /> : null}
            </View>
          ) : null}
          {trouble ? <TextBtn title="Что делать?" onPress={onHelp} testID="home-help" /> : null}
        </View>
      </ScrollView>
      <UpdateSquare />

      <Sheet visible={choosing} onClose={() => setChoosing(false)} title="Выбор ключа">
        <View>
          {keys.names.map(name => {
            const friend = receivedKeys(user).find(k => k.name === name && k.status === 'accepted');
            return (
              <Row
                key={name}
                title={titleOf(name)}
                note={friend && !user?.accounts.some(a => a.name === name) ? `владелец ${friend.owner_email}` : undefined}
                mark={name === power.keyName}
                onPress={() => {
                  setChoosing(false);
                  if (name !== power.keyName) {
                    power.choose(name);
                  }
                }}
                testID={`choose-${name}`}
              />
            );
          })}
        </View>
        <Body muted>Если VPN включён, он сам переподключится выбранным ключом.</Body>
      </Sheet>
    </View>
  );
}
