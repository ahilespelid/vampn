import {useCallback, useEffect, useMemo, useState} from 'react';

import type {ControlResult, Vote} from './api';
import {useAuth} from './auth';
import {describeError} from './format';
import {isGuest} from './keysModel';
import {parseStatus} from './serviceStatus';
import {useReconnect} from './useReconnect';

/** «4 из 9 активных (44%)». */
export function voteLine(v: Vote): string {
  const pct = Math.round(v.percent * 10) / 10;
  return `просят ${v.voters} из ${v.active} активных (${String(pct).replace('.', ',')}%)`;
}

/**
 * Состояние сервера, просьбы людей и команды серверу: общее для «Помощи» (человек просит) и «Сервера» (суперадмин решает).
 */
export function useServerControl() {
  const {api, user} = useAuth();
  const isAdmin = user?.role === 'admin';
  const guest = isGuest(user);
  const [status, setStatus] = useState('');
  const [emergency, setEmergency] = useState('');
  const [votes, setVotes] = useState<Vote[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  /** Что ответить человеку на его просьбу. */
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [s, e] = await Promise.all([api.status(), isAdmin ? api.emergency('status') : Promise.resolve(null)]);
      setStatus(s.text.trim());
      setEmergency(e ? e.text.trim() : '');
      if (!guest) {
        // просьбы пользователей: у суперадмина - все живые, у остальных - на ячейках их ключей
        (isAdmin ? api.adminVotes('live').then(r => r.votes) : api.votes()).then(setVotes).catch(() => undefined);
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [api, isAdmin, guest]);

  useEffect(() => {
    load();
  }, [load]);

  useReconnect(load);

  const info = useMemo(() => parseStatus(status), [status]);

  /** Команда серверу. Возвращает его ответ; ошибка остаётся в error. */
  const act = async (id: string, job: () => Promise<unknown>): Promise<ControlResult | undefined> => {
    setBusy(id);
    setError('');
    setNote('');
    try {
      const out = (await job()) as ControlResult | undefined;
      // обычный пользователь сервер не трогает: его нажатие - просьба, она ушла администратору
      if (out && typeof out === 'object' && out.vote) {
        setNote(`Просьба «${out.vote.title}» передана администратору: ${voteLine(out.vote)}.`);
      }
      load();
      return out;
    } catch (err) {
      setError(describeError(err));
      return undefined;
    } finally {
      setBusy('');
    }
  };

  return {api, isAdmin, guest, status, info, emergency, votes, loading, error, busy, note, load, act};
}
