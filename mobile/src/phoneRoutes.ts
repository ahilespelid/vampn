import {Platform} from 'react-native';

import {getNativeVampnTunnel} from '../specs/NativeVampnTunnel';

/** Дорога приложения: через VPN или напрямую. Закрыть интернет или дать другой ключ можно только на компьютере. */
export type PhoneWay = 'vpn' | 'direct';
type PhoneApp = {pkg: string; title: string; way: PhoneWay};
type Stored = {other: boolean; apps: PhoneApp[]};

/** Выбор приложений есть только на Android: iPhone обычным VPN этого не разрешает. */
export function phoneRoutes(): boolean {
  return Platform.OS === 'android' && typeof getNativeVampnTunnel()?.appRoutes === 'function';
}

let saved: Stored = {other: true, apps: []};
/** Правки до «Сохранить». */
let draft: Stored = saved;

function parse(raw: string): Stored {
  const data = JSON.parse(raw) as Partial<Stored>;
  const apps = (Array.isArray(data.apps) ? data.apps : []).filter(a => typeof a?.pkg === 'string' && typeof a.title === 'string' && (a.way === 'vpn' || a.way === 'direct'));
  return {other: data.other !== false, apps: apps.map(({pkg, title, way}) => ({pkg, title, way}))};
}

const view = () => ({
  other: draft.other,
  kill: false,
  lan: false,
  keys: [],
  rules: draft.apps.map(a => ({id: a.pkg, app: a.pkg, title: a.title, way: a.way, key: null})),
  dirty: JSON.stringify(draft) !== JSON.stringify(saved),
});

type Data = {other?: boolean; via?: boolean; id?: string; way?: PhoneWay; path?: string; apps?: {name: string; path: string}[]};

/** Те же команды, что экран «Программы и сайты» отдаёт программе на компьютере. */
export async function phoneAsk(what: string, data: Data = {}): Promise<unknown> {
  const mod = getNativeVampnTunnel()!;
  switch (what) {
    case 'apps':
      return JSON.parse(await mod.appList());
    case 'icon':
      return mod.appIcon(data.path!);
    case 'get':
      saved = parse(await mod.appRoutes());
      draft = saved;
      return view();
    case 'reset':
      draft = saved;
      return view();
    case 'set':
      draft = {...draft, other: data.other ?? draft.other};
      return view();
    case 'all':
      draft = {...draft, apps: draft.apps.map(a => ({...a, way: data.via ? 'vpn' : 'direct'}))};
      return view();
    case 'rule':
      draft = {...draft, apps: draft.apps.map(a => (a.pkg === data.id ? {...a, way: data.way ?? a.way} : a))};
      return view();
    case 'remove':
      draft = {...draft, apps: draft.apps.filter(a => a.pkg !== data.id)};
      return view();
    case 'addApps': {
      const fresh = (data.apps ?? []).filter(a => !draft.apps.some(old => old.pkg === a.path));
      draft = {...draft, apps: [...draft.apps, ...fresh.map(a => ({pkg: a.path, title: a.name, way: data.way ?? 'direct'}))]};
      return view();
    }
    case 'save': {
      if (!draft.other && !draft.apps.some(a => a.way === 'vpn')) {
        throw new Error('Добавьте хотя бы одно приложение, которое пойдёт через VPN.');
      }
      const next = draft;
      const vpn = await mod.setAppRoutes(JSON.stringify(next));
      saved = next;
      return vpn.startsWith('failed') ? {...view(), vpn: 'failed', problem: vpn.slice('failed:'.length) || null} : {...view(), vpn};
    }
    default:
      throw new Error(`Неизвестная команда: ${what}`);
  }
}
