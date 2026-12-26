// Память приложения хранит программа (ui.json рядом с её настройками).
// @ts-nocheck
import {call} from './host';

export default {
  getItem: key => call('store.get', {key}),
  setItem: (key, value) => call('store.set', {key, value}),
  removeItem: key => call('store.set', {key, value: null}),
};
