// Вместо телефонных модулей - программа vampn на компьютере: настоящий VPN, файлы, окна.
// @ts-nocheck
import {call} from './host';

export const nativeModules = {
  NativeVampnTunnel: {
    prepare: async () => true,
    // настройки ключа у программы свои: отдавать их странице и обратно незачем
    connect: name => call('tunnel.connect', {name}),
    disconnect: () => call('tunnel.disconnect'),
    status: async () => JSON.stringify(await call('tunnel.status')),
    log: () => call('tunnel.log'),
    deviceId: () => call('device.id'),
    trackStart: async () => false,
    trackStop: async () => undefined,
    trackSnapshot: async () => JSON.stringify({supported: false, on: false, flows: []}),
  },
  NativeVampnFiles: {
    shareFile: (name, content) => call('file.save', {name, content}),
    saveImage: (name, content) => call('image.save', {name, content}),
    pickFile: () => call('file.pick'),
    readUri: async () => '',
    takeIncoming: async () => null,
    scanQr: async () => null,
  },
  NativeVampnDesktop: {
    openPage: page => call('page.open', {page}),
    version: () => call('version'),
    updateOffer: async () => {
      const offer = await call('update.offer');
      return offer && JSON.stringify(offer);
    },
    updateCheck: () => call('update.check'),
    updateNow: () => call('update.now'),
    updateSeen: () => call('update.seen'),
    routes: async (what, json) => JSON.stringify((await call('routes.' + what, JSON.parse(json))) ?? null),
  },
  // по наличию этого модуля приложение понимает, что его шрифты на месте
  NativeVampnSsh: {
    exec: async () => {
      throw new Error('На компьютере это недоступно');
    },
  },
};
