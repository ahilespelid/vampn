import hashlib
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import mac_delivery


class Queue(unittest.TestCase):
    def test_password_is_requested_once_and_rejected_credentials_are_dropped(self):
        session = mac_delivery.Session()
        answer = subprocess.CompletedProcess([], 0, stdout=b'test\n')
        with patch.object(mac_delivery.subprocess, 'run', return_value=answer) as prompt, \
                patch.object(mac_delivery, 'authenticated') as auth:
            auth.return_value.side_effect = [(200, b'ok'), (401, b'')]
            self.assertEqual(session()('GET', '/')[0], 200)
            self.assertEqual(session()('GET', '/')[0], 401)
            with self.assertRaises(ValueError):
                session()
            prompt.assert_called_once()
            self.assertIsNone(session.request)

    def test_missing_source_does_not_prompt_ssh(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            folder = base / 'state/releases/2.0.0'
            folder.mkdir(parents=True)
            sha = 'a' * 40
            (folder / 'commit').write_text(sha)
            with patch.object(mac_delivery, 'git', side_effect=[sha, 'homesrv-v2.0.0-windows', sha, '']), \
                    patch.object(mac_delivery, 'download') as get:
                mac_delivery.sync(base, base, self.fail)
                get.assert_not_called()

    def test_exact_tags_offline_retry_and_repeated_delivery(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            repo = base / 'repo'
            repo.mkdir()

            def git(*args):
                return subprocess.check_output(['git', '-c', 'user.name=CI', '-c',
                    'user.email=ci@example.org', *args], cwd=repo, text=True).strip()

            git('init', '-q', '-b', 'master')
            file = repo / 'mobile/android/app/build.gradle'
            file.parent.mkdir(parents=True)
            file.touch()
            git('add', '.')
            git('commit', '--allow-empty', '-qm', 'initial')
            sha = git('rev-parse', 'HEAD')
            folder = base / 'state/releases/2.0.0'
            output = folder / 'ios'
            output.mkdir(parents=True)
            (folder / 'commit').write_text(sha)
            (output / 'vampn-unsigned.ipa').write_bytes(b'ios')
            (output / 'SHA256SUMS').write_text(hashlib.sha256(b'ios').hexdigest() + '  vampn-unsigned.ipa\n')
            writes = {}

            def request(method, path, body=None, headers=None):
                self.assertTrue(path.startswith('/releases/vampn/master/'))
                if method == 'MKCOL':
                    return 405, b''
                if method == 'PUT':
                    self.assertNotIn(path, writes)
                    writes[path] = body
                    return 201, b''
                return (200, writes[path]) if path in writes else (404, b'')

            def sync():
                mac_delivery.sync(base, repo, lambda: request)

            with patch.object(mac_delivery, 'download', side_effect=OSError('offline')) as get:
                sync()
                get.assert_not_called()
                self.assertFalse(writes)
                git('tag', 'homesrv-v2.0.0-android-ios')
                sync()
                self.assertEqual(len(writes), 3)
                self.assertFalse((folder / 'android.delivered').exists())
                self.assertTrue((folder / 'ios.delivered').exists())
                sync()
                self.assertEqual(get.call_count, 2)
                git('tag', '-d', 'homesrv-v2.0.0-android-ios')
                sync()
                self.assertEqual(get.call_count, 2)

    def test_remote_commit_mismatch_cannot_use_password(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            def wrong(base, dest, version, platform, **opts):
                (dest / 'commit').write_text('b' * 40)
            with patch.object(mac_delivery, 'download', wrong):
                with self.assertRaises(ValueError):
                    mac_delivery.send(folder, folder, '2.0.0', 'android', 'a' * 40, self.fail)
