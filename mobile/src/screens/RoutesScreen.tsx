import {useCallback, useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, Image, Pressable, ScrollView, Text, View} from 'react-native';

import {getNativeVampnDesktop} from '../../specs/NativeVampnDesktop';
import {useAuth} from '../auth';
import {PhaseBtn} from '../PhaseBtn';
import {Flag, countryName} from '../Flag';
import {describeError} from '../format';
import {keyTitle, receivedKeys} from '../keysModel';
import {phoneAsk} from '../phoneRoutes';
import {fontStyle, useTheme} from '../theme';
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
export function RoutesScreen({onBack}: {onBack: () => void}) {
  const {user} = useAuth();
  const phone = !getNativeVampnDesktop();
  const title = phone ? 'Приложения' : 'Программы и сайты';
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
  const leave = () => (saving ? undefined : dirty ? setLeaving(true) : onBack());
  const about = (r: Rule) => {
    const key = keys.find(k => k.id === r.key);
    const way = r.country ? `Через VPN, ${countryName(r.country)}` : 'Через VPN';
    return r.way === 'block' ? 'Интернет закрыт' : r.way === 'direct' ? 'Напрямую' : key ? `${way}, ключ ${nameOf(key)}` : way;
  };

  return (
    <Page title={title} back={leave}>
      {error ? <Notice kind="error" text={error} /> : null}

      <View>
        <Label>{phone ? 'Все приложения' : 'Весь интернет'}</Label>
        <Segmented value={routes.other ? 'vpn' : 'direct'} onChange={v => run('set', {other: v === 'vpn'})} options={WAYS} />
      </View>

      <View>
        <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48}}>
          <Label>Кроме этих</Label>
          {free.length > 1 ? (
            <View style={{marginRight: -12}}>
              <TextBtn title={allVpn ? 'Все напрямую' : 'Все через VPN'} onPress={() => run('all', {via: !allVpn})} testID="routes-all" />
            </View>
          ) : null}
        </View>
        {rules.map(r => (
          <RuleLine key={r.id} rule={r} about={about(r)} onOpen={() => setOpenId(r.id)} onSwitch={on => run('rule', {id: r.id, way: on ? 'vpn' : 'direct'})} />
        ))}
        {rules.length ? null : <Body muted>Пока пусто. Добавьте то, что должно открываться иначе.</Body>}
        <View style={{flexDirection: 'row', justifyContent: 'center', gap: 12, marginTop: 20}}>
          <PhaseBtn half={!phone} loose side={phone && dirty} title={phone ? 'Добавить приложение' : 'Программа'} onPress={() => setAdding('app')} testID="routes-add-app" />
          {phone ? null : <PhaseBtn half loose side title="Сайт" onPress={() => setAdding('site')} testID="routes-add-site" />}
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
              onBack();
            }
          }}
          testID="leave-save"
        />
        <TextBtn
          title="Не сохранять"
          onPress={async () => {
            setLeaving(false);
            await run('reset');
            onBack();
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
