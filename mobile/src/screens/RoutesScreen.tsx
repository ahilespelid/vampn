import {useEffect, useMemo, useState} from 'react';
import {Alert, Platform, Pressable, View} from 'react-native';
import {getNativeVampnTunnel} from '../../specs/NativeVampnTunnel';
import {useAuth} from '../auth';
import {useNav} from '../nav';
import {keyTitle, receivedKeys} from '../keysModel';
import {network, readRoutes, routeKeys, routeScope, saveRoutes, type Routes} from '../routes';
import {useTheme} from '../theme';
import {Body, Btn, Card, Field, Label, Notice, Page, Sheet} from '../ui';
import {lastTunnelKey, pickTunnelKey, rememberTunnelKey} from '../tunnelSession';

type App = {pkg: string; label: string};
const empty: Routes = {apps: {}, networks: []};
const local = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];

export function RoutesScreen({pickKey = false}: {pickKey?: boolean}) {
  const {user, apiUrl} = useAuth();
  const {routesChanged, openService} = useNav();
  const [edited, setEdited] = useState(false);
  const [filter, setFilter] = useState('all');
  function savedChanges() {
    setEdited(true);
    routesChanged();
  }
  const t = useTheme();
  const scope = routeScope(apiUrl, user?.email ?? '');
  const ios = Platform.OS === 'ios';
  const multi = !ios && Number(Platform.Version) >= 29;
  const [routes, setRoutes] = useState<Routes | null>(null);
  const [apps, setApps] = useState<App[]>([]);
  const [query, setQuery] = useState('');
  const [address, setAddress] = useState('');
  const [limit, setLimit] = useState(25);
  const [last, setLast] = useState<string | null>(null);
  const [selected, select] = useState<App | null>(pickKey ? {pkg: '', label: 'Основной ключ'} : null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, refresh] = useState(0);
  const {names} = routeKeys(user);
  const main = pickTunnelKey(names, last);
  const title = (name: string) =>
    keyTitle(user?.accounts.find(a => a.name === name) ?? receivedKeys(user).find(a => a.name === name) ?? {name});
  const label = (rule?: string) => {
    if (!rule) return 'Основной';
    if (rule === 'direct') return 'Без VPN';
    if (rule === 'block') return 'Заблокировано';
    const name = rule.slice(4);
    return names.includes(name) ? title(name) : `Недоступен: ${name}`;
  };
  useEffect(() => {
    let active = true;
    setError('');
    setRoutes(null);
    (async () => {
      const saved = await readRoutes(scope);
      const key = await lastTunnelKey();
      if (!active) return;
      setRoutes(saved);
      setLast(key);
      if (!ios) {
        const raw = await getNativeVampnTunnel()?.routeApps();
        if (!raw) throw new Error();
        if (active) setApps(JSON.parse(raw));
      }
    })().catch(() => {
      if (active) setError('Не удалось загрузить маршруты. Повторите попытку или сбросьте правила.');
    });
    return () => {
      active = false;
    };
  }, [scope, ios, retry]);

  const filtered = useMemo(() => {
    const list = [...apps];
    for (const pkg of Object.keys(routes?.apps ?? {})) {
      if (!apps.some(a => a.pkg === pkg)) list.push({pkg, label: 'Приложение недоступно'});
    }
    const term = query.trim().toLowerCase();
    return list
      .filter(a => filter === 'all' || (filter === 'direct' ? routes?.apps[a.pkg] === 'direct' : !!routes?.apps[a.pkg]))
      .filter(a => `${a.label} ${a.pkg}`.toLowerCase().includes(term))
      .sort((a, b) => Number(!!routes?.apps[b.pkg]) - Number(!!routes?.apps[a.pkg]) || a.label.localeCompare(b.label));
  }, [apps, routes, query, filter]);

  async function save(next: Routes) {
    if (busy) return;
    setBusy(true);
    setError('');
    select(null);
    try {
      if (new Set(Object.values(next.apps).filter(v => v.startsWith('key:') && v !== `key:${main}`)).size > 3) {
        setError('Можно использовать до трёх дополнительных ключей.');
        return;
      }
      await saveRoutes(scope, next);
      savedChanges();
      setRoutes(next);
      setAddress('');
    } catch {
      setError('Не удалось сохранить маршруты. Проверьте правила и свободное место.');
    } finally {
      setBusy(false);
    }
  }
  function choose(rule: string) {
    if (!selected || !routes) return;
    if (!selected.pkg) {
      if (new Set(Object.values(routes.apps).filter(v => v.startsWith('key:') && v !== `key:${rule}`)).size > 3) {
        select(null);
        setError('Сначала сократите число дополнительных ключей до трёх.');
        return;
      }
      rememberTunnelKey(rule)
        .then(() => lastTunnelKey())
        .then(value => {
          if (value === rule) {
            setLast(value);
            savedChanges();
          } else setError('Не удалось сохранить основной ключ.');
        });
      select(null);
      return;
    }
    const next = {...routes.apps};
    if (rule) next[selected.pkg] = rule;
    else delete next[selected.pkg];
    save({...routes, apps: next});
  }
  function reset() {
    Alert.alert('Сбросить маршруты?', 'При следующем подключении будут действовать только настройки самого ключа.', [
      {text: 'Отмена', style: 'cancel'},
      {
        text: 'Сбросить',
        style: 'destructive',
        onPress: async () => {
          await save(empty);
          refresh(n => n + 1);
        },
      },
    ]);
  }
  const rules = routes?.apps ?? {};
  const networks = routes?.networks ?? [];
  const count = ios ? networks.length : Object.keys(rules).length;
  const pickingKey = selected?.pkg === '';
  const options = pickingKey ? names : ['', 'direct', ...(multi ? ['block', ...names.map(n => `key:${n}`)] : [])];
  return (
    <Page compact title="Маршруты">
      {error ? <Notice kind="error" text={error} /> : null}
      {!!error && <Btn kind="ghost" title="Повторить" onPress={() => refresh(n => n + 1)} />}
      {!routes && !error ? <Body muted>Загрузка маршрутов…</Body> : null}
      {routes && (
        <>
          <Card hero style={{gap: 8,padding:16}}>
            <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
              <View style={{flex:1,gap:4}}>
                <Label>основной ключ</Label>
                <Body weight="700" style={{fontSize: 19, lineHeight: 25}}>
                  {main ? title(main) : 'Нет доступных ключей'}
                </Body>
              </View>
              {names.length > 1 && (
                <Btn kind="ghost" title="Сменить" onPress={() => select({pkg: '', label: 'Основной ключ'})} />
              )}
            </View>
            <Body muted>Правил: {count}. {count ? 'Применятся при следующем подключении.' : 'Все используют основной ключ.'}</Body>
            {edited && <Btn testID="route-review" title="К подключению" onPress={openService} />}
          </Card>
          {ios ? (
            <>
              <Body muted>
                На личном iPhone нельзя выбирать приложения для VPN. Исключения по IPv4 действуют для всех приложений. IPv6
                остаётся по правилам ключа.
              </Body>
              <Card style={{gap: 12}}>
                <Field
                  label="Адрес или сеть IPv4"
                  testID="route-network"
                  value={address}
                  onChangeText={setAddress}
                  placeholder="192.168.1.1 или 192.168.1.0/24"
                  keyboardType="numbers-and-punctuation"
                />
                <Btn
                  title="Добавить исключение"
                  testID="route-add"
                  disabled={busy || !address.trim()}
                  onPress={() => {
                    const n = network(address);
                    if (!n) return setError('Укажите IPv4 или адрес начала сети, например 192.168.1.0/24.');
                    if (networks.includes(n)) return setError('Этот адрес уже добавлен.');
                    save({...routes, networks: [...networks, n]});
                  }}
                />
                <Btn
                  kind="ghost"
                  title="Локальные сети без VPN"
                  disabled={busy || local.every(n => networks.includes(n))}
                  onPress={() =>
                    Alert.alert(
                      'Исключить частные сети?',
                      `Устройства дома и в офисе будут доступны напрямую. Адреса: ${local.join(', ')}.`,
                      [
                        {text: 'Отмена', style: 'cancel'},
                        {text: 'Добавить', onPress: () => save({...routes, networks: [...new Set([...networks, ...local])]})},
                      ],
                    )
                  }
                />
              </Card>
              {networks.map(n => (
                <View
                  key={n}
                  style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap'}}
                >
                  <Body mono>{n}</Body>
                  <Btn
                    kind="ghost"
                    title="Убрать"
                    disabled={busy}
                    onPress={() => save({...routes, networks: networks.filter(x => x !== n)})}
                  />
                </View>
              ))}
            </>
          ) : (
            <>
              {!multi && <Body muted>Для разных ключей и блокировки нужен Android 10 или новее.</Body>}
              <Field
                label="Приложения"
                testID="route-search"
                value={query}
                onChangeText={v => {
                  setQuery(v);
                  setLimit(25);
                }}
                placeholder="Название или пакет"
              />
              <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>
                {[['all', 'Все'], ['rules', `С правилами · ${count}`], ['direct', 'Без VPN']].map(([id, text]) => (
                  <Pressable key={id} accessibilityRole="button" accessibilityState={{selected: filter === id}}
                    testID={`route-filter-${id}`} onPress={() => {setFilter(id); setLimit(25);}}
                    style={{minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, borderWidth: 1,
                      borderRadius: 13, borderColor: filter === id ? t.gold : t.border}}>
                    <Body style={{color: filter === id ? t.gold : t.muted, fontSize: 13}}>{text}</Body>
                  </Pressable>
                ))}
              </View>
              {!filtered.length && !error && (
                <Body muted>{query || filter !== 'all' ? 'Ничего не найдено.' : 'Нет приложений с отдельным доступом к сети.'}</Body>
              )}
              {filtered.length > 0 && (
                <Card>
                  {filtered.slice(0, limit).map(({pkg, label: app}, i) => (
                    <Pressable
                      key={pkg}
                      accessibilityRole="button"
                      disabled={busy}
                      testID={`route-${pkg}`}
                      onPress={() => select({pkg, label: app})}
                      style={({pressed}) => ({
                        minHeight: 64,
                        paddingVertical: 10,
                        borderTopWidth: i ? 1 : 0,
                        borderColor: t.border,
                        opacity: pressed ? 0.65 : 1,
                      })}
                    >
                      <View style={{flexDirection: 'row', gap: 10, alignItems: 'center'}}>
                        <Body weight="600" style={{flex: 1}}>
                          {app}
                        </Body>
                        <Body style={{maxWidth: '50%', color: rules[pkg] ? t.signalSoft : t.muted}}>{label(rules[pkg])} ›</Body>
                      </View>
                      <Body muted mono style={{fontSize: 11}}>
                        {pkg}
                      </Body>
                    </Pressable>
                  ))}
                </Card>
              )}
              {filtered.length > limit && (
                <Btn kind="ghost" title={`Показать ещё (${filtered.length - limit})`} onPress={() => setLimit(limit + 25)} />
              )}
            </>
          )}
        </>
      )}
      {(count > 0 || (!routes && !!error)) && <Btn kind="ghost" title="Сбросить маршруты" disabled={busy} onPress={reset} />}
      <Sheet visible={!!routes && !!selected} onClose={() => select(null)} title={selected?.label ?? ''}>
        <View style={{gap: 10}}>
          {pickingKey && <Body muted>Последний использованный ключ становится основным при следующем подключении.</Body>}
          {multi && !!selected?.pkg && <Body muted>При блокировке или выборе другого ключа VPN пропускает только TCP и UDP по IPv4. Системный DNS может идти через основной ключ.</Body>}
          {selected?.pkg ? (
            <Body muted>
              {selected.pkg}. Без VPN трафик идёт напрямую.{multi ? ' Блокировка действует только при включённом VPN.' : ''}
            </Body>
          ) : null}
          {options.map(rule => {
            const current = pickingKey ? main === rule : (rules[selected?.pkg ?? ''] ?? '') === rule;
            const text = pickingKey
              ? title(rule)
              : rule === 'block'
              ? 'Заблокировать'
              : rule.startsWith('key:')
              ? `Ключ: ${label(rule)}`
              : label(rule);
            return (
              <Btn
                key={rule}
                testID={`rule-${rule || 'main'}`}
                title={text}
                kind={current ? 'primary' : 'ghost'}
                onPress={() => choose(rule)}
              />
            );
          })}
        </View>
      </Sheet>
    </Page>
  );
}
