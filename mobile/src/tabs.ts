import type {Role} from './api';
import type {ToyName} from './ToyIcon';

export type TabId = 'service' | 'keys' | 'users' | 'server' | 'settings';

/** Экраны внутри «Настроек»: открываются строкой, назад - стрелкой или системной кнопкой. */
export type SubId = 'help' | 'stats' | 'advanced' | 'routes' | 'subscription' | 'look';

export type TabDef = {id: TabId; label: string; adminOnly: boolean; icon: ToyName};

export const TABS: TabDef[] = [
  {id: 'service', label: 'VPN', adminOnly: false, icon: 'guard'},
  {id: 'keys', label: 'Ключи', adminOnly: false, icon: 'key'},
  {id: 'users', label: 'Люди', adminOnly: true, icon: 'users'},
  {id: 'server', label: 'Сервер', adminOnly: true, icon: 'server'},
  {id: 'settings', label: 'Настройки', adminOnly: false, icon: 'sliders'},
];

/** guest - пользуется только чужим ключом (переданным другом): своих ключей у него нет, ключ друга - в «Настройках». */
export function tabsFor(role: Role, guest = false): TabDef[] {
  return TABS.filter(tab => (!tab.adminOnly || role === 'admin') && !(guest && (tab.id === 'keys' || tab.adminOnly)));
}
