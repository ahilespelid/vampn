// Вход хранит программа, зашифрованным: он общий для всех её окон.
// @ts-nocheck
import {call} from './host';

export const ACCESSIBLE = {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: ''};
export const getGenericPassword = async () => {
  const password = await call('session.get');
  return password ? {username: 'session', password} : false;
};
export const setGenericPassword = async (_, password) => call('session.set', {token: password});
export const resetGenericPassword = async () => call('session.set', {token: null});
