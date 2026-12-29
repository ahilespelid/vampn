import {type ReactNode, useCallback, useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, Image, Pressable, ScrollView, Text, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';

import {getNativeVampnDesktop} from '../../specs/NativeVampnDesktop';
import {useAuth} from '../auth';
import {PhaseBtn} from '../PhaseBtn';
import {Flag, countryName} from '../Flag';
import {describeError} from '../format';
import {keyTitle, receivedKeys} from '../keysModel';
import {phoneAsk} from '../phoneRoutes';
import {fontStyle, useTheme} from '../theme';
import {ToyIcon} from '../ToyIcon';
import {Body, Field, Label, Notice, Page, Row, Segmented, Sheet, TextBtn, Toggle} from '../ui';

/** Дорога: через VPN, напрямую или закрыто совсем. */
type Way = 'vpn' | 'direct' | 'block';
type Rule = {id: string; app: string | null; title: string; way: Way; key: string | null; country?: string | null};
type RouteKey = {id: string; name: string; account: string; countries?: string[]};
type Routes = {other: boolean; kill: boolean; lan: boolean; main?: string | null; keys: RouteKey[]; rules: Rule[]; bad?: string[]; dirty?: boolean; vpn?: 'applied' | 'off' | 'failed'; problem?: string | null};
type AppItem = {name: string; path: string};

/** Сколько программ видно сразу; остальные находятся поиском. */
const SHOWN = 60;

const ask = async <T,>(what: string, data: object = {}): Promise<T> => {
  const desktop = getNativeVampnDesktop();
  return (desktop ? JSON.parse(await desktop.routes(what, JSON.stringify(data))) : await phoneAsk(what, data)) as T;
};

const icons = new Map<string, Promise<string | null>>();
const iconOf = (path: string) => {
  const known = icons.get(path) ?? ask<string | null>('icon', {path}).catch(() => null);
  icons.set(path, known);
  return known;
};

/** Значок программы; у сайта и у программы без значка - первая буква. */
function Mark({path, title}: {path: string | null; title: string}) {
  const t = useTheme();
  const [icon, setIcon] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setIcon(null);
    if (path) {
      iconOf(path).then(b64 => alive && setIcon(b64));
    }
    return () => {
      alive = false;
    };
  }, [path]);
  return icon ? (
    <Image source={{uri: `data:image/png;base64,${icon}`}} style={{width: 28, height: 28}} accessibilityElementsHidden />
  ) : (
    <View accessibilityElementsHidden style={{width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: t.surfaceAlt}}>
      <Text style={{color: t.muted, ...fontStyle(t, 'sans', '600'), fontSize: 14}}>{title.charAt(0).toUpperCase()}</Text>
    </View>
  );
}

const WAYS: {value: 'vpn' | 'direct'; label: string}[] = [
  {value: 'vpn', label: 'Через VPN'},
  {value: 'direct', label: 'Напрямую'},
];

/** Страны, где у ключа есть серверы, по алфавиту. */
const countriesOf = (routes: Routes, key: string | null) =>
  [...((routes.keys.find(k => k.id === (key ?? routes.main)) ?? routes.keys[0])?.countries ?? [])].sort((a, b) => countryName(a).localeCompare(countryName(b), 'ru'));

/** Через какую страну идёт программа или сайт. Нажатие на выбранную ничего не меняет, «Как весь VPN» возвращает общую. */
function CountryChoice({list, value, onChange}: {list: string[]; value: string | null; onChange: (code: string | null) => void}) {
  const t = useTheme();
  if (!list.length) {
    return null;
  }
  const chip = (code: string | null, title: string) => {
    const on = value === code;
    return (
      <Pressable
        key={code ?? 'main'}
        testID={`route-country-${code ?? 'main'}`}
        accessibilityRole="radio"
        accessibilityState={{selected: on}}
        accessibilityLabel={title}
        onPress={() => (on ? undefined : onChange(code))}
        style={({pressed}) => ({
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 14,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: on ? t.signalSoft : t.border,
          backgroundColor: on ? t.surfaceAlt : 'transparent',
          opacity: pressed ? 0.6 : 1,
        })}>
        {code ? <Flag code={code} width={22} /> : null}
        <Text style={{color: t.text, ...fontStyle(t, 'sans', on ? '600' : '400'), fontSize: 15}}>{title}</Text>
      </Pressable>
    );
  };
  return (
    <View style={{gap: 10}}>
      <Label>Через какую страну</Label>
      <View accessibilityRole="radiogroup" style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
        {chip(null, 'Как весь VPN')}
        {list.map(code => chip(code, countryName(code)))}
      </View>
    </View>
  );
}

/** Добавить программы: сначала открытые сейчас, остальные поиском. */
function AddApps({visible, start, known, countries, onClose, onDone}: {visible: boolean; start: 'vpn' | 'direct'; known: Set<string>; countries: string[]; onClose: () => void; onDone: (r: Routes) => void}) {
  const phone = !getNativeVampnDesktop();
  const [apps, setApps] = useState<AppItem[] | null>(null);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [way, setWay] = useState(start);
  const [country, setCountry] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) {
      return;
    }
    setSearch('');
    setPicked(new Set());
    setWay(start);
    setCountry(null);
    setError('');
    ask<AppItem[]>('apps').then(setApps, e => setError(describeError(e)));
  }, [start, visible]);

  const q = search.trim().toLowerCase();
  const found = (apps ?? []).filter(a => !known.has(a.path.toLowerCase()) && (!q || a.name.toLowerCase().includes(q) || a.path.toLowerCase().includes(q)));

  const add = async (what: string, data: object) => {
    try {
      const next = await ask<Routes | null>(what, {...data, way, ...(way === 'vpn' && country ? {country} : {})});
      if (next) {
        onDone(next);
      }
    } catch (e) {
      setError(describeError(e));
    }
  };
  const toggle = (path: string) =>
    setPicked(old => {
      const next = new Set(old);
      if (!next.delete(path)) {
        next.add(path);
      }
      return next;
    });

  return (
    <Sheet visible={visible} onClose={onClose} title={phone ? 'Добавить приложение' : 'Добавить программу'}>
      <Field label="Найти" value={search} onChangeText={setSearch} testID="apps-search" />
      {error ? <Notice kind="error" text={error} /> : null}
      <ScrollView style={{height: 268}} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {apps === null && !error ? <ActivityIndicator style={{marginTop: 40}} /> : null}
        {apps && !found.length ? <Body muted>{phone ? 'Не нашлось' : 'Не нашлось. Нажмите «Выбрать файл» и покажите программу.'}</Body> : null}
        {found.slice(0, SHOWN).map(a => (
          <View key={a.path} style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
            <Mark path={a.path} title={a.name} />
            <View style={{flex: 1}}>
              <Row title={a.name} mark={picked.has(a.path)} onPress={() => toggle(a.path)} testID={`app-${a.name}`} />
            </View>
          </View>
        ))}
        {found.length > SHOWN ? <Body muted style={{paddingVertical: 12}}>Остальные найдутся по названию.</Body> : null}
      </ScrollView>
      <Segmented value={way} onChange={setWay} options={WAYS} />
      {way === 'vpn' ? <CountryChoice list={countries} value={country} onChange={setCountry} /> : null}
      <PhaseBtn
        loose
        title={picked.size > 1 ? `Добавить ${picked.size}` : 'Добавить'}
        disabled={!picked.size}
        onPress={() => add('addApps', {apps: (apps ?? []).filter(a => picked.has(a.path))})}
        testID="apps-add"
      />
      {phone ? null : <TextBtn title="Выбрать файл" onPress={() => add('browse', {})} testID="apps-browse" />}
    </Sheet>
  );
}

function AddSite({visible, start, countries, onClose, onDone}: {visible: boolean; start: 'vpn' | 'direct'; countries: string[]; onClose: () => void; onDone: (r: Routes) => void}) {
  const [text, setText] = useState('');
  const [way, setWay] = useState(start);
  const [country, setCountry] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (visible) {
      setText('');
      setWay(start);
      setCountry(null);
      setError('');
    }
  }, [start, visible]);

  const add = async () => {
    if (!text.trim()) {
      return;
    }
    try {
      const next = await ask<Routes>('add', {text, way, ...(way === 'vpn' && country ? {country} : {})});
      onDone(next);
      if (next.bad?.length) {
        setText(next.bad.join(', '));
        setError(`Это не похоже на адрес сайта: ${next.bad.join(', ')}`);
      } else {
        onClose();
      }
    } catch (e) {
      setError(describeError(e));
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Добавить сайт">
      <Field label="Адрес сайта" value={text} onChangeText={setText} placeholder="youtube.com" autoFocus onSubmitEditing={add} testID="site-text" />
      {error ? <Notice kind="error" text={error} /> : <Body muted>Можно несколько через запятую.</Body>}
      <Segmented value={way} onChange={setWay} options={WAYS} />
      {way === 'vpn' ? <CountryChoice list={countries} value={country} onChange={setCountry} /> : null}
      <PhaseBtn loose title="Добавить" disabled={!text.trim()} onPress={add} testID="site-add" />
    </Sheet>
  );
}

/** Что идёт через VPN, а что напрямую. На компьютере - программы и сайты, на Android - приложения. */
/** Прямая дорога мимо туннеля: значок для «Напрямую». */
function Road() {
  const t = useTheme();
  return (
    <Svg width={30} height={30} viewBox="0 0 48 48" pointerEvents="none">
      <Path d="M5 24h33m-9-10 10 10-10 10" stroke={t.muted} strokeWidth={4.400} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

/**
 * Главный выбор вкладки: как идёт всё по умолчанию. От «Все приложения» к двум путям тянутся нити, к выбранному - яркая.
 * Под каждым путём сказано, что он значит и что потом добавлять в список ниже.
 */
function MainWay({phone, vpn, onChange}: {phone: boolean; vpn: boolean; onChange: (vpn: boolean) => void}) {
  const t = useTheme();
  const all = phone ? 'Все приложения' : 'Все программы и сайты';
  const them = phone ? 'приложения' : 'программы и сайты';
  const way = (on: boolean, icon: ReactNode, title: string, note: string, value: boolean) => (
    <Pressable
      testID={`main-way-${value ? 'vpn' : 'direct'}`}
      accessibilityRole="radio"
      accessibilityState={{checked: on}}
      accessibilityLabel={`${title}. ${note}`}
      onPress={() => onChange(value)}
      style={({pressed}) => ({flex: 1, gap: 6, padding: 14, borderRadius: t.radius.m, borderWidth: 1, borderColor: on ? t.goldLine : t.border, backgroundColor: on ? t.surface : 'transparent', opacity: pressed ? 0.7 : on ? 1 : 0.62})}>
      <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
        {icon}
        <View style={{width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: on ? t.gold : t.muted, alignItems: 'center', justifyContent: 'center'}}>
          {on ? <View style={{width: 8, height: 8, borderRadius: 4, backgroundColor: t.gold}} /> : null}
        </View>
      </View>
      <Text numberOfLines={1} style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 16, lineHeight: 21}}>{title}</Text>
      <Text style={{color: t.muted, fontFamily: t.font.sans, fontSize: 13, lineHeight: 18}}>{note}</Text>
    </Pressable>
  );
  const thread = (to: number, on: boolean) => (
    <Path d={`M50 0C50 22 ${to} 14 ${to} 36`} stroke={on ? t.gold : t.border} strokeOpacity={on ? 0.85 : 1} strokeWidth={on ? 1.6 : 1.2} vectorEffect="non-scaling-stroke" fill="none" />
  );
  return (
    <View testID="routes-main" style={{gap: 0}}>
      <Body muted style={{textAlign: 'center', fontSize: 14, lineHeight: 19, marginBottom: 10}}>Сначала решите, как пойдут {them}</Body>
      <View style={{alignSelf: 'center', paddingVertical: 6, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: t.goldLine, backgroundColor: t.surface}}>
        <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 15}}>{all}</Text>
      </View>
      <Svg width="100%" height={36} viewBox="0 0 100 36" preserveAspectRatio="none" pointerEvents="none">
        {thread(25, vpn)}
        {thread(75, !vpn)}
      </Svg>
      <View style={{flexDirection: 'row', gap: 10}}>
        {way(vpn, <ToyIcon name="tunnel" size={24} />, 'Через VPN', `Всё идёт через VPN. Ниже добавьте исключения, которым VPN мешает.`, true)}
        {way(!vpn, <Road />, 'Напрямую', `Всё как без VPN. Ниже добавьте только то, чему VPN нужен.`, false)}
      </View>
    </View>
  );
}

/** Небольшая кнопка «+ что-то» под списком. */
function AddBtn({title, onPress, testID}: {title: string; onPress: () => void; testID: string}) {
  const t = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`Добавить: ${title}`} onPress={onPress}
      style={({pressed}) => ({flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: t.border, backgroundColor: t.surface, opacity: pressed ? 0.7 : 1})}>
      <Text style={{color: t.signalSoft, ...fontStyle(t, 'sans', '600'), fontSize: 18, lineHeight: 20}}>+</Text>
      <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 15}}>{title}</Text>
    </Pressable>
  );
}

/** Какие приложения (на компьютере - программы и сайты) идут через VPN. Вкладка «Туннели»; onBack - если открыта как страница. */
export function RoutesScreen({onBack}: {onBack?: () => void}) {
  const {user} = useAuth();
  const phone = !getNativeVampnDesktop();
  const title = onBack ? (phone ? 'Приложения' : 'Программы и сайты') : undefined;
  const back = onBack ?? (() => undefined);
  const [routes, setRoutes] = useState<Routes | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState<'app' | 'site' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');

  const run = useCallback(async (what: string, data: object = {}) => {
    try {
      setRoutes(await ask<Routes>(what, data));
      setError('');
      setSaved('');
    } catch (e) {
      setError(describeError(e));
    }
  }, []);

  useEffect(() => {
    run('get');
  }, [run]);

  /** Сохранить: включённый VPN переподключается сам, перезапускать программу не нужно. */
  const save = async () => {
    setSaving(true);
    setSaved('');
    try {
      const next = await ask<Routes>('save');
      setRoutes(next);
      const failed = next.vpn === 'failed';
      setError(failed ? `Сохранено, но VPN не переподключился. ${next.problem ?? 'Выключите и включите его.'}` : '');
      setSaved(failed ? '' : next.vpn === 'applied' ? 'Сохранено. VPN переподключился и работает по новым настройкам.' : 'Сохранено. Заработает, когда включите VPN.');
      return !failed;
    } catch (e) {
      setError(describeError(e));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const mine = useMemo(() => [...(user?.accounts ?? []), ...receivedKeys(user)], [user]);
  const nameOf = (k: RouteKey) => (k.account ? keyTitle(mine.find(m => m.name === k.account) ?? {name: k.account}) : k.name);

  const known = useMemo(() => new Set((routes?.rules ?? []).flatMap(r => (r.app ? [r.app.toLowerCase()] : []))), [routes]);

  if (!routes) {
    return (
      <Page title={title} back={onBack}>
        {error ? <Notice kind="error" text={error} /> : <ActivityIndicator />}
      </Page>
    );
  }

  const {rules, keys} = routes;
  const open = rules.find(r => r.id === openId);
  const free = rules.filter(r => r.way !== 'block');
  const allVpn = free.every(r => r.way === 'vpn');
  // добавляют обычно то, что должно идти не так, как всё остальное
  const start = routes.other ? 'direct' : 'vpn';
  const added = (next: Routes) => {
    setRoutes(next);
    setSaved('');
  };
  const dirty = !!routes.dirty;
  const leave = () => (saving ? undefined : dirty ? setLeaving(true) : back());
  const about = (r: Rule) => {
    const key = keys.find(k => k.id === r.key);
    const way = r.country ? `Через VPN, ${countryName(r.country)}` : 'Через VPN';
    return r.way === 'block' ? 'Интернет закрыт' : r.way === 'direct' ? 'Напрямую' : key ? `${way}, ключ ${nameOf(key)}` : way;
  };

  return (
    <Page title={title} back={onBack ? leave : undefined}>
      {error ? <Notice kind="error" text={error} /> : null}

      <MainWay phone={phone} vpn={routes.other} onChange={vpn => run('set', {other: vpn})} />

      <View>
        <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48}}>
          <Label>{routes.other ? 'Исключения: напрямую' : 'Исключения: через VPN'}</Label>
          {free.length > 1 ? (
            <View style={{marginRight: -12}}>
              <TextBtn title={allVpn ? 'Все напрямую' : 'Все через VPN'} onPress={() => run('all', {via: !allVpn})} testID="routes-all" />
            </View>
          ) : null}
        </View>
        {rules.map(r => (
          <RuleLine key={r.id} rule={r} about={about(r)} onOpen={() => setOpenId(r.id)} onSwitch={on => run('rule', {id: r.id, way: on ? 'vpn' : 'direct'})} />
        ))}
        {rules.length ? <Body muted style={{fontSize: 14, lineHeight: 19, marginTop: 8}}>Переключатель справа включает VPN, нажатие на строку - все настройки.</Body> : <Body muted>{routes.other ? `Пока пусто. Добавьте ${phone ? 'приложение' : 'то'}, которому VPN мешает.` : `Пока пусто. Добавьте ${phone ? 'приложение' : 'то'}, которому нужен VPN.`}</Body>}
        <View style={{flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 16}}>
          <AddBtn title={phone ? 'Приложение' : 'Программа'} onPress={() => setAdding('app')} testID="routes-add-app" />
          {phone ? null : <AddBtn title="Сайт" onPress={() => setAdding('site')} testID="routes-add-site" />}
        </View>
      </View>

      {phone ? null : <Row title="Дополнительно" onPress={() => setMore(true)} testID="routes-more" />}

      <View style={{gap: 12}}>
        {saved ? <Notice kind="info" text={saved} /> : dirty ? <Notice kind="info" text="Изменения начнут действовать после сохранения. Включённый VPN переподключится сам." /> : null}
        {phone && !dirty && !saving ? null : <PhaseBtn loose title={saving ? 'Применяю' : 'Сохранить'} busy={saving} disabled={!dirty} onPress={save} testID="routes-save" />}
        {dirty && !saving ? <TextBtn title="Отменить изменения" onPress={() => run('reset')} testID="routes-reset" /> : null}
      </View>

      <Sheet visible={leaving} onClose={() => setLeaving(false)} title="Сохранить изменения?">
        <Body muted>Без сохранения всё останется, как было.</Body>
        <PhaseBtn
          loose
          title="Сохранить"
          onPress={async () => {
            setLeaving(false);
            if (await save()) {
              back();
            }
          }}
          testID="leave-save"
        />
        <TextBtn
          title="Не сохранять"
          onPress={async () => {
            setLeaving(false);
            await run('reset');
            back();
          }}
          testID="leave-drop"
        />
      </Sheet>

      <AddApps
        visible={adding === 'app'}
        start={start}
        known={known}
        countries={countriesOf(routes, null)}
        onClose={() => setAdding(null)}
        onDone={next => {
          added(next);
          setAdding(null);
        }}
      />
      <AddSite visible={adding === 'site'} start={start} countries={countriesOf(routes, null)} onClose={() => setAdding(null)} onDone={added} />

      <Sheet visible={!!open} onClose={() => setOpenId(null)} title={open?.title ?? ''}>
        {open ? (
          <>
            <View>
              <Row title="Через VPN" mark={open.way === 'vpn'} onPress={() => run('rule', {id: open.id, way: 'vpn'})} testID="way-vpn" />
              <Row title="Напрямую" mark={open.way === 'direct'} onPress={() => run('rule', {id: open.id, way: 'direct'})} testID="way-direct" />
              {phone ? null : <Row title="Закрыть интернет" mark={open.way === 'block'} onPress={() => run('rule', {id: open.id, way: 'block'})} testID="way-block" />}
            </View>
            {open.way === 'vpn' ? (
              <CountryChoice list={countriesOf(routes, open.key)} value={open.country ?? null} onChange={country => run('rule', {id: open.id, way: 'vpn', country})} />
            ) : null}
            {open.way === 'vpn' && keys.length > 1 ? (
              <View>
                <Label>Каким ключом</Label>
                <Row title="Тем же, что и VPN" mark={!open.key} onPress={() => run('rule', {id: open.id, way: 'vpn', key: null})} testID="key-main" />
                {keys.map(k => (
                  <Row key={k.id} title={nameOf(k)} mark={open.key === k.id} onPress={() => run('rule', {id: open.id, way: 'vpn', key: k.id})} testID={`key-${k.id}`} />
                ))}
              </View>
            ) : null}
            <Row
              title="Убрать из списка"
              danger
              onPress={() => {
                setOpenId(null);
                run('remove', {id: open.id});
              }}
              testID="rule-remove"
            />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={more} onClose={() => setMore(false)} title="Дополнительно">
        <Switch title="Только через VPN" note="Если VPN оборвётся, интернет остановится, а не пойдёт в обход" value={routes.kill} onChange={kill => run('set', {kill})} testID="routes-kill" />
        <Switch title="Домашняя сеть напрямую" note="Чтобы принтер и другие домашние устройства были видны при включённом VPN" value={routes.lan} onChange={lan => run('set', {lan})} testID="routes-lan" />
      </Sheet>
    </Page>
  );
}

function RuleLine({rule, about, onOpen, onSwitch}: {rule: Rule; about: string; onOpen: () => void; onSwitch: (on: boolean) => void}) {
  const t = useTheme();
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderBottomWidth: 1, borderBottomColor: t.border}}>
      <Pressable
        testID={`rule-${rule.title}`}
        accessibilityRole="button"
        accessibilityLabel={`${rule.title}. ${about}. Изменить`}
        onPress={onOpen}
        style={({pressed}) => ({flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? 0.6 : 1})}>
        <Mark path={rule.app} title={rule.title} />
        <View style={{flex: 1}}>
          <Text numberOfLines={1} style={{color: t.text, fontFamily: t.font.sans, fontSize: 16, lineHeight: 22}}>{rule.title}</Text>
          <Text numberOfLines={1} style={{color: rule.way === 'block' ? t.signalSoft : t.muted, fontFamily: t.font.sans, fontSize: 14, lineHeight: 19}}>{about}</Text>
        </View>
      </Pressable>
      <Toggle testID={`switch-${rule.title}`} label={`${rule.title} через VPN`} value={rule.way === 'vpn'} onValueChange={onSwitch} />
    </View>
  );
}

function Switch({title, note, value, onChange, testID}: {title: string; note: string; value: boolean; onChange: (on: boolean) => void; testID: string}) {
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 60}}>
      <View style={{flex: 1}}>
        <Body style={{fontSize: 16}}>{title}</Body>
        <Body muted style={{fontSize: 14, lineHeight: 19}}>{note}</Body>
      </View>
      <Toggle testID={testID} label={title} value={value} onValueChange={onChange} />
    </View>
  );
}
