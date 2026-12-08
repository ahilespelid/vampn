import {ApiError} from './api';
import {describeError} from './format';

/** Текст ошибки для админских действий: причину, которую назвал сервер (vampn), показываем как есть, она без секретов. */
export function adminError(err: unknown): string {
  if (err instanceof ApiError && err.code === 'command_failed' && err.message) {
    return err.message;
  }
  return describeError(err);
}
