#!/usr/bin/env python3
"""Проверки хука «письмо с ключом -> уведомление в приложении» в почтовой части vampn (MAIL_PY).

Запуск: python3 test_mail_hook.py [путь к vampn]   (нужен только python3, база и почта не нужны)
Код MAIL_PY достаётся из самого скрипта, поэтому проверяется то, что реально уйдёт на сервер.
"""
import io, os, re, subprocess, sys, tempfile, unittest
from email.message import EmailMessage
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = sys.argv.pop(1) if len(sys.argv) > 1 and not sys.argv[1].startswith('-') else os.path.join(HERE, 'vampn')


def load_mail_py():
    text = open(SCRIPT, encoding='utf-8').read()
    code = re.search(r"read -r -d '' MAIL_PY <<'PY' \|\| true\n(.*?)\nPY\n", text, re.S).group(1)
    code = code.replace('sys.exit(main(sys.argv[1:]))', '')
    ns = {'__name__': 'mailpy'}
    env = {'VAMPN_SELF': '/bin/false', 'VAMPN_BASE': tempfile.mkdtemp()}
    with mock.patch.dict(os.environ, env):
        exec(compile(code, 'MAIL_PY', 'exec'), ns)
    return ns


NS = load_mail_py()
MAILED = {'MAIL_KEYS': '1'}   # письма с ключами включены вручную; обычно их нет


def msg(user='ann', rotation=False, subject='Ваш VPN: ключ «ann»'):
    m = EmailMessage()
    m['To'] = 'ann@example.com'
    m['Subject'] = subject
    if user is not None:
        m['X-Vampn-User'] = user
    m['X-Vampn-Endpoint'] = '203.0.113.7'
    if rotation:
        m['X-Vampn-Rotation'] = '1'
    m.set_content('текст')
    return m


class Recorder:
    """Подменяет subprocess.run: запоминает вызовы, ничего не запускает."""

    def __init__(self, result=None, error=None):
        self.calls, self.result, self.error = [], result, error

    def __call__(self, cmd, **kw):
        self.calls.append((cmd, kw))
        if self.error:
            raise self.error
        return self.result or mock.Mock(returncode=0, stdout=b'', stderr=b'')

    def db(self):
        return [c for c in self.calls if c[0] == NS['APP_DB']]


def sql_of(call):
    return call[1]['input'].decode('utf-8')


class Notify(unittest.TestCase):
    def run_notify(self, m, s=MAILED, **env):
        rec = Recorder()
        with mock.patch.object(subprocess, 'run', rec), mock.patch.dict(NS, dict(env, S=s)):
            NS['notify_app'](m)
        return rec

    def test_rotation_mail_makes_key_and_notification(self):
        rec = self.run_notify(msg(rotation=True, subject='Ваш VPN: новый ключ «ann»'))
        self.assertEqual(len(rec.db()), 1)
        sql = sql_of(rec.db()[0])
        self.assertIn("u.name = 'ann'", sql)
        self.assertIn("'reissued'", sql)
        self.assertIn('Новый ключ VPN: сменился адрес сервера', sql)
        self.assertIn("'key'", sql)
        self.assertIn('LAST_INSERT_ID()', sql)
        self.assertTrue(sql.startswith("SET time_zone = '+00:00';\nSTART TRANSACTION;") and sql.rstrip().endswith('COMMIT;'))
        self.assertEqual(rec.db()[0][1]['timeout'], 10)

    def test_reissue_mail(self):
        sql = sql_of(self.run_notify(msg(subject='Ваш VPN: новый ключ «ann»')).db()[0])
        self.assertIn('Новый ключ VPN', sql)
        self.assertNotIn('сменился адрес', sql)
        self.assertIn("'reissued'", sql)

    def test_plain_mail_is_created_or_resent(self):
        sql = sql_of(self.run_notify(msg()).db()[0])
        self.assertIn('Ключ VPN отправлен на почту', sql)
        self.assertIn('@first', sql)
        self.assertIn("IF(@first, 'created', 'resent')", sql)

    def test_emergency_by_kind_and_by_subject(self):
        for rec in (self.run_notify(msg(), KIND='emergency'),
                    self.run_notify(msg(subject='Ваш VPN: аварийный ключ «ann»'))):
            self.assertIn('Аварийный ключ VPN', sql_of(rec.db()[0]))

    def test_mail_without_user_header_is_ignored(self):
        self.assertEqual(self.run_notify(msg(user=None)).calls, [])

    def test_bad_names_never_reach_sql(self):
        for bad in ("a'; DROP TABLE users;--", '', 'x' * 33, 'имя', 'a b', "a'b"):
            self.assertEqual(self.run_notify(msg(user=bad)).calls, [], bad)

    def test_failures_are_swallowed(self):
        for err in (FileNotFoundError('docker'), subprocess.TimeoutExpired('docker', 10), RuntimeError('boom')):
            rec = Recorder(error=err)
            with mock.patch.object(subprocess, 'run', rec):
                NS['notify_app'](msg())
            self.assertEqual(len(rec.calls), 1)

    def test_sql_is_valid_looking_for_every_kind(self):
        for kind in NS['APP_TITLES']:
            sql = NS['app_sql']('ann.b-2_c', kind)
            self.assertEqual(sql.count('INSERT INTO'), 2)
            # имя стоит только в условиях выбора пользователя: в первой вставке и (для plain) в SET
            self.assertEqual(sql.count("'ann.b-2_c'"), 2 if kind in ('plain', 'backup') else 1)
            self.assertNotIn('{', sql)
            self.assertNotIn('}', sql)


class NoKeyMail(unittest.TestCase):
    """Обычная работа: письма с ключом нет ни одним путём, человеку - только уведомление в приложении."""

    def go(self, m, relay=False, **s):
        rec, smtp, log = Recorder(), [], []
        stdin = mock.Mock(buffer=io.BytesIO(m.as_bytes()))
        with mock.patch.object(subprocess, 'run', rec), mock.patch.object(sys, 'stdin', stdin), mock.patch('builtins.print') as out, \
                mock.patch.dict(NS, {'S': s, 'smtp_send': smtp.append, 'mark_sent': lambda mm: None, 'already_sent': lambda mm: False,
                                     'relay_fresh': lambda: False, 'journal': lambda mm, st, d='': log.append(st)}):
            res = NS['main'](['--relay']) if relay else NS['deliver'](m)
        return res, smtp, log, rec, out

    def test_key_goes_to_app_not_to_mail(self):
        for m in (msg(), msg(rotation=True), msg(subject='Ваш VPN: новый ключ «ann»')):
            res, smtp, log, rec, _ = self.go(m)
            self.assertEqual((res, smtp, log, len(rec.db())), ('app', [], ['app'], 1))
            self.assertNotIn('почт', sql_of(rec.db()[0]))
            self.assertIn(', NULL, UTC_TIMESTAMP()', sql_of(rec.db()[0]))

    def test_letter_from_vpn_server_is_stopped_at_homeserv(self):
        res, smtp, log, rec, out = self.go(msg(), relay=True)
        self.assertEqual((res, smtp, log, len(rec.db())), (0, [], ['app'], 1))
        out.assert_called_with('app')

    def test_vpn_server_without_homeserv_does_not_mail_either(self):
        self.assertEqual(self.go(msg(), MAIL_METHOD='relay', SMTP_HOST='smtp.example.com')[:2], ('app', []))

    def test_backup_key_is_silent(self):
        res, smtp, _, rec, _ = self.go(msg(subject='Ваш VPN: запасной ключ «ann»'))
        self.assertEqual((res, smtp, rec.db()), ('app', [], []))

    def test_other_letters_still_go(self):
        res, smtp, log, _, _ = self.go(msg(user=None, subject='[vampn] тревога'))
        self.assertEqual((res, len(smtp), log), ('sent', 1, ['ok']))


class MailBody(unittest.TestCase):
    """В письме с ключом указан текущий IP сервера (из файла endpoint)."""

    def test_key_mail_shows_server_ip(self):
        base, cl = NS['BASE'], NS['CL']
        os.makedirs(cl, exist_ok=True)
        open(base + '/endpoint', 'w').write('198.51.100.9\n')
        keys = 'PORT JC JMIN JMAX S1 S2 S3 S4 H1 H2 H3 H4 MTU'.split()
        open(base + '/server.env', 'w').write('\n'.join(f'{k}=1' for k in keys) + '\nSERVER_PUBKEY=pk\n')
        open(cl + '/ann.env', 'w').write('NAME=ann\nEMAIL=ann@example.com\nIP=10.77.0.5\nPRIVKEY=a\nPUBKEY=b\nPSK=c\n')
        open(cl + '/ann.conf', 'w').write('[Interface]\n')
        with mock.patch.object(subprocess, 'run', Recorder(result=mock.Mock(returncode=0, stdout=b'png'))):
            m = NS['user_msg']('ann', None)
        body = m.get_body(('plain',)).get_content()
        self.assertIn('Адрес сервера (IP): 198.51.100.9', body)
        self.assertEqual(m['X-Vampn-Endpoint'], '198.51.100.9')


class Delivery(unittest.TestCase):
    def deliver(self, m, method='smtp', already=False, ssh_out=b'sent', ssh_rc=0, fresh=True, smtp_host=None):
        rec = Recorder(result=mock.Mock(returncode=ssh_rc, stdout=ssh_out, stderr=b''))
        order = []
        smtp = lambda mm: order.append('smtp')
        with mock.patch.object(subprocess, 'run', rec), \
                mock.patch.dict(NS, {'S': dict({'MAIL_METHOD': method, 'MAIL_KEYS': '1'}, **({'SMTP_HOST': smtp_host} if smtp_host else {})), 'smtp_send': smtp, 'relay_fresh': lambda: fresh,
                                     'mark_sent': lambda mm: order.append('mark'),
                                     'already_sent': lambda mm: already}):
            real = NS['notify_app']
            with mock.patch.dict(NS, {'notify_app': lambda mm: (order.append('notify'), real(mm))[1]}):
                result = NS['deliver'](m)
        return result, order, rec

    def test_smtp_send_notifies_after_the_mail_went(self):
        result, order, rec = self.deliver(msg())
        self.assertEqual((result, order), ('sent', ['smtp', 'mark', 'notify']))
        self.assertEqual(len(rec.db()), 1)

    def test_duplicate_is_not_notified_twice(self):
        result, order, rec = self.deliver(msg(rotation=True), already=True)
        self.assertEqual((result, order, rec.calls), ('dup', [], []))

    def test_relay_from_vpn_server_leaves_notification_to_homeserv(self):
        result, order, rec = self.deliver(msg(), method='relay')
        self.assertEqual(result, 'sent')
        self.assertEqual(order, [])
        self.assertEqual(rec.db(), [])
        self.assertEqual(rec.calls[0][0][0], 'ssh')

    def test_relay_dup_is_dup(self):
        self.assertEqual(self.deliver(msg(), method='relay', ssh_out=b'dup')[0], 'dup')

    def test_idle_tunnel_server_does_not_write_to_homeserv(self):
        """Неактивный сервер не должен первым писать на homeserv: пир туннеля переехал бы на него."""
        with self.assertRaises(RuntimeError):
            self.deliver(msg(), method='relay', fresh=False)
        rec = self.deliver(msg(), method='relay', fresh=False, smtp_host='smtp.example.com')[2]
        self.assertNotIn('ssh', [c[0][0] for c in rec.calls])


class RelayFresh(unittest.TestCase):
    """relay_fresh: писать на homeserv можно, только пока он сам держит туннель (свежее рукопожатие пира 10.77.0.3)."""

    def fresh(self, allowed, handshakes, now=1000000.0):
        def run(cmd, **kw):
            out = allowed if cmd[3] == 'allowed-ips' else handshakes
            return mock.Mock(returncode=0, stdout=out, stderr='')
        with mock.patch.object(subprocess, 'run', run), mock.patch.object(NS['time'], 'time', lambda: now):
            return NS['relay_fresh']()

    A = 'PKHOME\t10.77.0.3/32\nPKUSER\t10.77.0.9/32\n'

    def test_fresh_handshake_allows(self):
        self.assertTrue(self.fresh(self.A, 'PKHOME\t999900\nPKUSER\t5\n'))

    def test_stale_or_missing_handshake_blocks(self):
        self.assertFalse(self.fresh(self.A, 'PKHOME\t999000\nPKUSER\t999990\n'))
        self.assertFalse(self.fresh(self.A, 'PKHOME\t0\n'))
        self.assertFalse(self.fresh(self.A, ''))

    def test_not_a_vpn_server_or_awg_missing_does_not_block(self):
        self.assertTrue(self.fresh('PKUSER\t10.77.0.9/32\n', ''))
        self.assertTrue(self.fresh('', ''))
        with mock.patch.object(subprocess, 'run', mock.Mock(side_effect=FileNotFoundError)):
            self.assertTrue(NS['relay_fresh']())


class ProfileName(unittest.TestCase):
    """Имя профиля в AmneziaVPN, файла .conf и QR: «сервер-пользователь», сервер - ячейка."""

    def name(self, user='anna', kind='', cell='', subnet=None):
        base = tempfile.mkdtemp()
        if subnet is not None:
            open(base + '/server.env', 'w').write('SUBNET=%s\n' % subnet)
        with mock.patch.dict(NS, {'KIND': kind, 'BASE': base}), mock.patch.dict(os.environ, {'VAMPN_CELL_NO': cell}):
            return NS['profile'](user)

    def test_homeserv_gives_cell_number(self):
        self.assertEqual(self.name(cell='1'), 'vampn1-anna')
        self.assertEqual(self.name(cell='3', subnet='10.77.0'), 'vampn3-anna')   # номер от homeserv важнее сети

    def test_vpn_server_finds_cell_by_its_network(self):
        self.assertEqual(self.name(subnet='10.77.0'), 'vampn1-anna')
        self.assertEqual(self.name(subnet='10.77.4'), 'vampn2-anna')
        self.assertEqual(self.name(subnet='10.77.8'), 'vampn3-anna')

    def test_unknown_network_means_cell_one(self):
        self.assertEqual(self.name(subnet='10.77.5'), 'vampn1-anna')
        self.assertEqual(self.name(subnet='192.168.1'), 'vampn1-anna')
        self.assertEqual(self.name(), 'vampn1-anna')

    def test_emergency_server(self):
        self.assertEqual(self.name(kind='emergency', cell='2'), 'emergency-anna')


class RelayEntry(unittest.TestCase):
    """homeserv принимает письмо от VPN-сервера: vampn mail -> mailpy --relay."""

    def relay(self, m, already=False):
        rec = Recorder()
        order = []
        stdin = mock.Mock(buffer=io.BytesIO(m.as_bytes()))
        with mock.patch.object(subprocess, 'run', rec), mock.patch.object(sys, 'stdin', stdin), \
                mock.patch('builtins.print') as out, \
                mock.patch.dict(NS, {'S': MAILED, 'smtp_send': lambda mm: order.append('smtp'),
                                     'mark_sent': lambda mm: order.append('mark'),
                                     'already_sent': lambda mm: already}):
            code = NS['main'](['--relay'])
        return code, order, rec, out

    def test_new_key_mail_creates_notification_once(self):
        code, order, rec, out = self.relay(msg(rotation=True, subject='Ваш VPN: новый ключ «ann»'))
        self.assertEqual((code, order), (0, ['smtp', 'mark']))
        self.assertEqual(len(rec.db()), 1)
        out.assert_called_with('sent')

    def test_duplicate_rotation_mail_makes_no_second_notification(self):
        code, order, rec, out = self.relay(msg(rotation=True), already=True)
        self.assertEqual((code, order, rec.calls), (0, [], []))
        out.assert_called_with('dup')


class BackupKey(unittest.TestCase):
    """Каждый человек есть во всех ячейках: письмо из неосновной ячейки помечается «запасной ключ»."""

    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.users = os.path.join(self.dir, 'users.conf')
        with open(self.users, 'w', encoding='utf-8') as f:
            f.write('# список\nann ann@example.com 3\nbob bob@example.com\n')

    def full_msg(self, subject='Ваш VPN: ключ «ann»'):
        m = msg(subject=subject)
        m.set_content('Здравствуйте!\n\nИмя ключа: ann\n')
        m.add_attachment(b'[Interface]', maintype='application', subtype='octet-stream', filename='vampn4-ann.conf')
        return m

    def relay(self, m, client='10.77.12.1 50000 22', role='home'):
        sent = []
        rec = Recorder()
        stdin = mock.Mock(buffer=io.BytesIO(m.as_bytes()))
        env = {'VAMPN_ROLE': role, 'VAMPN_USERS': self.users, 'SSH_CLIENT': client}
        with mock.patch.dict(os.environ, env), mock.patch.object(subprocess, 'run', rec), \
                mock.patch.object(sys, 'stdin', stdin), mock.patch('builtins.print'), \
                mock.patch.dict(NS, {'S': MAILED, 'smtp_send': sent.append, 'mark_sent': lambda mm: None,
                                     'already_sent': lambda mm: False}):
            self.assertEqual(NS['main'](['--relay']), 0)
        return sent[0], rec

    def test_backup_cell_mail_is_marked(self):
        m, rec = self.relay(self.full_msg())            # 10.77.12.1 - ячейка 4, у ann основная 3
        self.assertEqual(str(m['Subject']), 'Ваш VPN: запасной ключ «ann»')
        self.assertEqual(str(m['X-Vampn-Backup']), '4')
        text = m.get_body(preferencelist=('plain',)).get_content()
        self.assertTrue(text.startswith('Здравствуйте!\n\nЭто ЗАПАСНОЙ ключ'))
        self.assertIn('Имя ключа: ann', text)
        self.assertEqual([p.get_filename() for p in m.iter_attachments()], ['vampn4-ann.conf'])
        self.assertIn("'Запасной ключ VPN отправлен на почту'", sql_of(rec.db()[0]))

    def test_new_key_subject_too(self):
        m, _ = self.relay(self.full_msg('Ваш VPN: новый ключ «ann»'))
        self.assertEqual(str(m['Subject']), 'Ваш VPN: запасной ключ «ann»')

    def test_primary_cell_mail_is_untouched(self):
        m, rec = self.relay(self.full_msg(), client='10.77.8.1 50000 22')      # ячейка 3 - основная
        self.assertEqual(str(m['Subject']), 'Ваш VPN: ключ «ann»')
        self.assertIsNone(m['X-Vampn-Backup'])
        self.assertNotIn('ЗАПАСНОЙ', m.get_body(preferencelist=('plain',)).get_content())
        self.assertIn("'Ключ VPN отправлен на почту'", sql_of(rec.db()[0]))

    def test_user_without_cell_number_lives_in_cell_one(self):
        m = self.full_msg('Ваш VPN: ключ «bob»')
        del m['X-Vampn-User']
        m['X-Vampn-User'] = 'bob'
        self.assertEqual(str(self.relay(m, client='10.77.0.1 1 22')[0]['Subject']), 'Ваш VPN: ключ «bob»')
        self.assertEqual(str(self.relay(m, client='10.77.4.1 1 22')[0]['Subject']), 'Ваш VPN: запасной ключ «bob»')

    def test_unknown_user_cell_or_not_homeserv_leaves_mail_as_is(self):
        m = self.full_msg('Ваш VPN: ключ «zed»')
        del m['X-Vampn-User']
        m['X-Vampn-User'] = 'zed'
        self.assertEqual(str(self.relay(m)[0]['Subject']), 'Ваш VPN: ключ «zed»')
        self.assertEqual(str(self.relay(self.full_msg(), client='')[0]['Subject']), 'Ваш VPN: ключ «ann»')
        self.assertEqual(str(self.relay(self.full_msg(), role='server')[0]['Subject']), 'Ваш VPN: ключ «ann»')

    def test_marking_twice_adds_the_note_once(self):
        with mock.patch.dict(os.environ, {'VAMPN_ROLE': 'home', 'VAMPN_USERS': self.users}):
            m = NS['mark_backup'](NS['mark_backup'](self.full_msg(), 4), 4)
        self.assertEqual(m.get_body(preferencelist=('plain',)).get_content().count('ЗАПАСНОЙ'), 1)


if __name__ == '__main__':
    unittest.main(verbosity=2)
