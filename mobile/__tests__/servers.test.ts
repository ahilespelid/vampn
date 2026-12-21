import {
  adoptWarning,
  botsCanMove,
  botsWarning,
  cellActive,
  cellCanMailKey,
  cellCanRename,
  cellCanResume,
  cellChoice,
  cellFree,
  cellTone,
  firstChoosable,
  HOURS_MAX,
  moveCandidates,
  moveWarning,
  MOVE_LIST_MAX,
  parseHours,
  PROVIDERS,
  providerName,
  removeWarning,
  spawnBusy,
  spawnTitle,
  swapWarning,
  validAccountName,
  validCellName,
  validPublicIp,
  validTimewebToken,
} from '../src/servers';

test('имя ячейки: латиница, цифры, _ . -, до 32 знаков, не с дефиса; переименовать и убрать можно любую, и первую тоже', () => {
  for (const ok of ['vampn-ams', 'vampn_2', 'a.b', 'A'.repeat(32)]) {
    expect(validCellName(ok)).toBe(true);
  }
  for (const bad of ['', '-x', 'a b', 'Амстердам', 'a/b', 'a'.repeat(33)]) {
    expect(validCellName(bad)).toBe(false);
  }
  expect(cellCanRename({cell: 1})).toBe(true);
  expect(cellCanRename({cell: 2})).toBe(true);
});

test('убрать ячейку: люди переезжают сами, сервер удаляется, переехать некуда - не убирается', () => {
  const full = removeWarning({ip: '203.0.113.9', users: 12});
  expect(full).toContain('Её люди (12) сами переедут в самую свободную живую ячейку');
  expect(full).toContain('Сервер 203.0.113.9 у хостинга удалится');
  expect(full).toContain('Если переехать некуда, ячейка не уберётся');
  expect(removeWarning({ip: null, users: 0})).toContain('Людей в ней нет.');
  expect(removeWarning({ip: null, users: 0})).toContain('Сервера у хостинга у неё уже нет');
  expect(removeWarning({ip: null, users: 0})).not.toContain('Сервер  у хостинга');
});

test('имя кабинета: как проверяет сервер', () => {
  for (const ok of ['second', 'acc-2_x', '1', 'a'.repeat(24)]) {
    expect(validAccountName(ok)).toBe(true);
  }
  for (const bad of ['', 'Second', 'a b', '-x', '_x', 'a'.repeat(25), 'main', 'spare', 'x;id', 'имя']) {
    expect(validAccountName(bad)).toBe(false);
  }
});

test('токен Timeweb: длинная строка без пробелов, края обрезаются', () => {
  expect(validTimewebToken('  eyJ0b2tlbiI6InNlY3JldC10aW1ld2ViIn0.abc-DEF_123456\n')).toBe(true);
  for (const bad of ['', 'short', 'has space in the middle of token', 'a;rm -rf /;aaaaaaaaaaaaaaaaaaaaa', 'токен'.repeat(10)]) {
    expect(validTimewebToken(bad)).toBe(false);
  }
});

test('состояние аренды и ячеек', () => {
  expect(spawnBusy('queued')).toBe(true);
  expect(spawnBusy('running')).toBe(true);
  expect(spawnBusy('done')).toBe(false);
  expect(spawnBusy('failed')).toBe(false);
  expect(spawnBusy(undefined)).toBe(false);
  expect(cellTone('активна')).toBe('ok');
  expect(cellTone('ошибка')).toBe('signal');
  expect(cellTone('создаётся')).toBe('muted');
  expect(cellFree({users: 18, limit: 1000})).toBe(982);
  expect(cellFree({users: 1200, limit: 1000})).toBe(0);
  expect(spawnTitle(null)).toBe('');
  expect(spawnTitle({state: 'none', detail: '', log: []})).toBe('');
  expect(spawnTitle({state: 'running', detail: 'ждём IP', log: []})).toBe('Идёт развёртывание: ждём IP');
  expect(spawnTitle({state: 'failed', detail: 'шаг: причина', log: []})).toBe('Не удалось: шаг: причина');
});

test('боты: переводить можно на готовую ячейку, где их ещё нет', () => {
  expect(botsCanMove({state: 'активна', bots: false})).toBe(true);
  expect(botsCanMove({state: 'активна', bots: true})).toBe(false);
  expect(botsCanMove({state: 'ошибка', bots: false})).toBe(false);
  expect(botsCanMove({state: 'создаётся', bots: false})).toBe(false);
  expect(botsWarning({name: 'vampn_2', ip: '198.51.100.9'})).toContain('«vampn_2» (198.51.100.9)');
  expect(botsWarning({name: 'vampn_2', ip: null})).not.toContain('()');
});

test('замена сервера: предупреждение называет платность, новые ключи, число людей и старый адрес', () => {
  const text = swapWarning({name: 'vampn', ip: '203.0.113.7', users: 18});
  for (const part of ['платно', 'новые ключи', 'сейчас 18', '203.0.113.7', 'останется старый']) {
    expect(text).toContain(part);
  }
  expect(swapWarning({name: 'vampn', ip: null, users: 0})).not.toContain('null');
});

test('хостинги: пока один, Timeweb; кабинет без поля provider считается Timeweb', () => {
  expect(PROVIDERS.map(p => p.id)).toEqual(['timeweb', 'onedash']);
  expect(PROVIDERS[1].validToken('  odk_live.AbC-123:xyz=+/0987\n')).toBe(true);
  expect(PROVIDERS[1].validToken('с пробелом внутри ключ')).toBe(false);
  expect(PROVIDERS[1].tokenHelp).toContain('195.170.195.92');
  expect(PROVIDERS[0].validToken('eyJ0b2tlbiI6InNlY3JldC10aW1ld2ViIn0.abc-DEF_123456')).toBe(true);
  expect(PROVIDERS[0].validToken('короткий')).toBe(false);
  expect(PROVIDERS[0].tokensUrl).toMatch(/^https:\/\//);
  expect(providerName({})).toBe('Timeweb');
  expect(providerName({provider: 'Selectel'})).toBe('Selectel');
});

test('ячейка: готова, можно продолжить развёртывание, нужен ключ почты', () => {
  expect(cellActive({state: 'активна'})).toBe(true);
  expect(cellActive({state: 'ошибка'})).toBe(false);
  expect(cellCanResume({cell: 2, state: 'ошибка'})).toBe(true);
  expect(cellCanResume({cell: 3, state: 'создаётся'})).toBe(true);
  expect(cellCanResume({cell: 2, state: 'активна'})).toBe(false);
  expect(cellCanResume({cell: 1, state: 'ошибка'})).toBe(false);
  expect(cellCanMailKey({cell: 1})).toBe(false);
  expect(cellCanMailKey({cell: 2})).toBe(true);
});

test('IP для усыновления: публичный IPv4 в обычной записи', () => {
  for (const ok of ['8.8.8.8', ' 203.0.113.9 ', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1']) {
    expect(validPublicIp(ok)).toBe(true);
  }
  for (const bad of [
    '', 'x', '1.2.3', '1.2.3.4.5', '256.1.1.1', '01.2.3.4', '1.2.3.04', '8.8.8.8/32', '8.8.8.8 --force', '8.8.8.8;id', 'example.com', '::1',
    '10.0.0.1', '127.0.0.1', '0.0.0.0', '192.168.1.1', '172.16.0.1', '172.31.255.1', '169.254.1.1', '100.64.0.1', '224.0.0.1', '255.255.255.255',
  ]) {
    expect(validPublicIp(bad)).toBe(false);
  }
});

test('порог в часах: пусто - по умолчанию, число от 1 до 720, остальное ошибка', () => {
  expect(parseHours('')).toEqual({ok: true});
  expect(parseHours('  ')).toEqual({ok: true});
  expect(parseHours('1')).toEqual({ok: true, hours: 1});
  expect(parseHours(' 24 ')).toEqual({ok: true, hours: 24});
  expect(parseHours(String(HOURS_MAX))).toEqual({ok: true, hours: HOURS_MAX});
  for (const bad of ['0', '721', '-1', '1.5', 'x', '1 2', '1000', '٣']) {
    expect(parseHours(bad)).toEqual({ok: false});
  }
});

test('список для переноса: без ячейки назначения, поиск по имени и почте, не больше предела', () => {
  const users = [
    {name: 'ivan', cell: 1, ip: null, email: 'Ivan@example.com', last: null},
    {name: 'anna', cell: 2, ip: null, email: 'anna@example.com', last: null},
    {name: 'petr', cell: 1, ip: null, email: 'p@example.com', last: null},
  ];
  expect(moveCandidates(users, '', 2).shown.map(u => u.name)).toEqual(['ivan', 'petr']);
  expect(moveCandidates(users, '', null).total).toBe(3);
  expect(moveCandidates(users, 'IVAN', null).shown.map(u => u.name)).toEqual(['ivan']);
  expect(moveCandidates(users, 'p@exa', null).shown.map(u => u.name)).toEqual(['petr']);
  expect(moveCandidates(users, 'нет такого', null)).toEqual({shown: [], total: 0});
  const many = Array.from({length: MOVE_LIST_MAX + 10}, (_, i) => ({name: 'u' + i, cell: 1, ip: null, email: 'u' + i + '@e.ru', last: null}));
  const r = moveCandidates(many, '', 2);
  expect(r.shown).toHaveLength(MOVE_LIST_MAX);
  expect(r.total).toBe(MOVE_LIST_MAX + 10);
});

test('предупреждения о переносе и усыновлении называют, кто и куда, и что будет с ключами', () => {
  const one = moveWarning(['ivan'], {name: 'vampn_2', cell: 2});
  expect(one).toContain('ivan');
  expect(one).toContain('«vampn_2»');
  expect(one).toContain('Новый ключ уйдёт на почту');
  expect(one).toContain('старый перестанет работать');
  const many = moveWarning(['a', 'b', 'c', 'd', 'e', 'f', 'g'], {name: 'vampn_2', cell: 2});
  expect(many).toContain('(7)');
  expect(many).toContain('и другие');
  expect(many).not.toContain('g,');
  expect(adoptWarning('8.8.8.8', true, 3)).toContain('больше 3 ч');
  expect(adoptWarning('8.8.8.8', true)).toContain('больше 1 ч');
  expect(adoptWarning('8.8.8.8', false)).toContain('никто не переносит');
  expect(adoptWarning('8.8.8.8', true)).toContain('vampn init');
});

test('ячейку можно выбрать, только если она готова и в ней есть место; иначе в списке сказано почему', () => {
  expect(cellChoice({state: 'активна', users: 18, limit: 1000})).toEqual({ok: true, reason: ''});
  expect(cellChoice({state: 'активна', users: 99, limit: 100})).toEqual({ok: true, reason: ''});
  expect(cellChoice({state: 'активна', users: 100, limit: 100})).toEqual({ok: false, reason: 'нет места'});
  expect(cellChoice({state: 'активна', users: 120, limit: 100})).toEqual({ok: false, reason: 'нет места'});
  expect(cellChoice({state: 'ошибка', users: 0, limit: 1000})).toEqual({ok: false, reason: 'ошибка'});
  expect(cellChoice({state: 'создаётся', users: 0, limit: 1000})).toEqual({ok: false, reason: 'создаётся'});
  expect(cellChoice({state: '', users: 0, limit: 1000})).toEqual({ok: false, reason: 'не готова'});
});

test('первая выбираемая ячейка: пропускает неготовые и заполненные', () => {
  const full = {cell: 1, state: 'активна', users: 100, limit: 100};
  const broken = {cell: 2, state: 'ошибка', users: 0, limit: 1000};
  const ok = {cell: 3, state: 'активна', users: 5, limit: 1000};
  expect(firstChoosable([full, broken, ok])).toBe('3');
  expect(firstChoosable([full, broken])).toBe('');
  expect(firstChoosable([])).toBe('');
});
