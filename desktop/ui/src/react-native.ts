// react-native в окне программы: рисует react-native-web, а система - Windows или macOS.
// @ts-nocheck
import * as RNW from 'react-native-web';
import {call} from './host';
import {nativeModules} from './native';

export * from 'react-native-web';

const mac = /Mac/.test(navigator.userAgent);

export const Platform = {
  ...RNW.Platform,
  OS: mac ? 'macos' : 'windows',
  Version: '',
  constants: {Brand: 'Компьютер', Model: mac ? 'Mac' : 'Windows'},
  select: options => options[mac ? 'macos' : 'windows'] ?? options.native ?? options.default,
};

export const TurboModuleRegistry = {
  get: name => nativeModules[name] ?? null,
  getEnforcing: name => nativeModules[name],
};

// нужны только телефонной части react-native-svg
export const codegenNativeComponent = name => name;
export const codegenNativeCommands = () => ({});

export const PermissionsAndroid = {
  PERMISSIONS: {CAMERA: 'camera', POST_NOTIFICATIONS: 'notifications'},
  RESULTS: {GRANTED: 'granted', DENIED: 'denied'},
  request: async () => 'granted',
  check: async () => true,
};

/** Вопрос поверх экрана. Escape - отказ, как системная кнопка «назад». */
export const Alert = {
  alert(title, message = '', buttons = []) {
    const list = buttons.length ? buttons : [{text: 'Понятно'}];
    const box = document.createElement('div');
    box.className = 'sys-alert';
    box.setAttribute('role', 'alertdialog');
    const card = document.createElement('div');
    const head = document.createElement('b');
    head.textContent = title;
    const text = document.createElement('p');
    text.textContent = message ?? '';
    const row = document.createElement('div');
    const before = document.activeElement;
    const close = b => {
      box.remove();
      window.removeEventListener('keydown', esc, true);
      before?.focus?.();
      b?.onPress?.();
    };
    const esc = e => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        close(list.find(b => b.style === 'cancel') ?? (list.length === 1 ? list[0] : undefined));
      }
    };
    window.addEventListener('keydown', esc, true);
    for (const b of list) {
      const btn = document.createElement('button');
      btn.textContent = b.text ?? 'Понятно';
      if (b.style === 'destructive') btn.className = 'bad';
      btn.onclick = () => close(b);
      row.append(btn);
    }
    card.append(head, text, row);
    box.append(card);
    document.body.append(box);
    row.firstChild.focus();
  },
};

/** На компьютере нет общего меню «Поделиться»: текст копируется, и его вставляют куда нужно. */
export const Share = {
  sharedAction: 'sharedAction',
  dismissedAction: 'dismissedAction',
  share: async ({message, url}) => {
    await call('copy', {text: String(message ?? url ?? '')});
    Alert.alert('Скопировано', 'Вставьте в письмо или сообщение.');
    return {action: 'sharedAction'};
  },
};

export const Linking = {
  openURL: async url => {
    if (!(await call('url.open', {url: String(url)}))) throw new Error('Не открылось');
  },
  openSettings: async () => undefined,
  canOpenURL: async () => true,
  getInitialURL: async () => null,
  addEventListener: () => ({remove: () => undefined}),
};

// рамка вокруг выбранной кнопки (index.html) видна, только пока по экрану ходят клавишей Tab
window.addEventListener('keydown', e => e.key === 'Tab' && document.documentElement.classList.add('keys'), true);
window.addEventListener('pointerdown', () => document.documentElement.classList.remove('keys'), true);

// Escape работает как кнопка «назад» на телефоне
const back = [];
export const BackHandler = {
  exitApp: () => undefined,
  addEventListener: (_, handler) => {
    back.push(handler);
    return {remove: () => back.includes(handler) && back.splice(back.indexOf(handler), 1)};
  },
};
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !e.defaultPrevented) {
    for (const handler of [...back].reverse()) if (handler()) break;
  }
});
