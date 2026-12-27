import tempfile
import unittest
from pathlib import Path
import subprocess
from unittest.mock import patch
import controller
import guard
import io
from transfer import OUTPUTS


class Guard(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.repo = self.root / 'repo'
        path = self.repo / controller.SOURCES['ios']
        path.parent.mkdir(parents=True)
        path.touch()
        for args in (['init', '-qb', 'master'], ['add', '.'], ['commit', '-qm', 'sample'],
                     ['tag', 'homesrv-v2.0.0-ios']):
            subprocess.run(['git', '-c', 'user.name=CI', '-c', 'user.email=test@example.org',
                            *args], cwd=self.repo, check=True)
        self.state = self.root / 'state'
        self.release = self.state / 'releases/2.0.0'

    def test_bad_output_never_becomes_ready(self):
        for platform, names in OUTPUTS.items():
            folder = self.root / platform
            folder.mkdir()
            for name in names:
                (folder / name).write_bytes(b'invalid')
            with self.subTest(platform=platform), self.assertRaises(ValueError):
                controller.validate_outputs(folder, platform, '2.0.0')

    def test_inno_x86_loader_allowed_only_for_setup(self):
        stub = b'MZ' + bytes(58) + (64).to_bytes(4, 'little') + b'PE\0\0\x4c\x01'
        with self.assertRaises(ValueError):
            guard.pe(io.BytesIO(stub))
        guard.pe(io.BytesIO(stub), setup=True)

    def test_retry_only_once_for_pinned_sha(self):
        calls = []

        def build(*args):
            calls.append(args[1])
            raise ValueError('broken')

        def scan():
            return controller.scan(str(self.repo), self.state, build)

        self.assertFalse(scan())
        retry = self.release / 'ios.retry'
        retry.write_text('a' * 40)
        self.assertFalse(scan())
        self.assertEqual(len(calls), 1)
        retry.write_text(calls[0])
        self.assertFalse(scan())
        self.assertFalse(retry.exists())
        self.assertFalse(scan())
        self.assertEqual(calls, [calls[0]] * 2)

    def test_interrupted_worker_requires_explicit_retry(self):
        def interrupt(*args):
            raise KeyboardInterrupt

        with self.assertRaises(KeyboardInterrupt):
            controller.scan(str(self.repo), self.state, interrupt)
        self.assertTrue((self.release / 'ios.failed').exists())
        self.assertFalse(controller.scan(str(self.repo), self.state, self.fail))

    def test_alerts_on_transition_and_recovery_only(self):
        self.state.mkdir()
        self.release.mkdir(parents=True)
        pending = self.release / 'ios.pending'
        pending.touch()
        events = []
        for _ in range(2):
            controller.report(self.state, True, events.append)
        self.assertEqual(len(events), 1)
        self.assertIn('2.0.0/ios.pending', events[0])
        pending.unlink()
        controller.report(self.state, True, events.append)
        self.assertEqual(events[-1], 'recovered')

    def test_backoff_survives_restart_without_rebuilding(self):
        attempts = []

        def offline(*args):
            attempts.append(1)
            raise OSError('offline')

        def build(*args):
            (args[-1] / 'vampn-unsigned.ipa').write_bytes(b'sample')

        self.assertTrue(controller.scan(str(self.repo), self.state, build))
        for now, expected in [(100, 1), (101, 1), (400, 2), (701, 2), (1300, 3)]:
            with patch('time.time', return_value=now):
                self.assertFalse(controller.scan(str(self.repo), self.state, self.fail,
                                                 request=offline, backoff=True))
            self.assertEqual(len(attempts), expected)
