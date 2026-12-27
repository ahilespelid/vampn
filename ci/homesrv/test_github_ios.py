import hashlib
import io
from pathlib import Path
import tempfile
import unittest
import zipfile
import subprocess
from unittest.mock import patch

import github_ios as gh
import controller
import storage


class GithubIOS(unittest.TestCase):
    def setUp(self):
        self.tag = 'homesrv-v2.0.0-ios'
        self.sha = '1' * 40
        self.run_info = dict(id=45, event='push', head_branch=self.tag, head_sha=self.sha,
                             path='.github/workflows/ios.yml', status='completed', conclusion='success',
                             repository={'full_name': gh.REPO}, head_repository={'full_name': gh.REPO})
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as archive:
            archive.writestr('vampn-release.ipa', b'sample')
        self.data = buf.getvalue()
        self.artifact = dict(id=78, name='vampn-ipa-' + self.tag, expired=False,
                             workflow_run={'id': 45, 'head_sha': self.sha},
                             size_in_bytes=len(self.data),
                             digest='sha256:' + hashlib.sha256(self.data).hexdigest())

    def test_exact_run_only(self):
        self.assertIsNone(gh.select([], self.tag, self.sha))
        for field, value in [('head_sha', '2' * 40), ('head_branch', 'master'),
                             ('event', 'pull_request'), ('path', 'another.yml'),
                             ('head_repository', {'full_name': 'other/fork'})]:
            self.assertIsNone(gh.select([{**self.run_info, field: value}], self.tag, self.sha))
        self.assertEqual(gh.select([self.run_info], self.tag, self.sha), 45)
        self.assertIsNone(gh.select([{**self.run_info, 'status': 'queued'}], self.tag, self.sha))
        with self.assertRaises(ValueError):
            gh.select([{**self.run_info, 'conclusion': 'failure'}], self.tag, self.sha)

    def test_archive_bound_to_run_and_digest(self):
        for change in ({'expired': True}, {'workflow_run': {'id': 99, 'head_sha': self.sha}},
                       {'name': 'vampn-ipa'}, {'digest': 'sha256:' + '0' * 64}):
            with self.assertRaises(ValueError):
                gh.extract({**self.artifact, **change}, self.data, 45, self.sha, self.artifact['name'])
        self.assertEqual(gh.extract(self.artifact, self.data, 45, self.sha, self.artifact['name']), b'sample')

    def test_no_auth_forwarding(self):
        for url in ('http://a.blob.core.windows.net/test', 'https://evil.example/x',
                    'https://a.blob.core.windows.net@evil.example/x'):
            with self.assertRaises(ValueError):
                gh.download(url)

    def test_service_errors_are_retryable_but_not_invalid_credentials(self):
        from types import SimpleNamespace
        for code in (429, 502, 503):
            with self.assertRaises(ConnectionError):
                gh.read(SimpleNamespace(status=code), 100)
        with self.assertRaises(ValueError):
            gh.read(SimpleNamespace(status=401), 100)

    def test_wait_then_receive_and_validate_before_writing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'ios.actions').touch(mode=0o600)
            (root / 'ios.actions').write_text('sample')
            dest = root / 'stage'
            dest.mkdir()
            with patch.object(gh, 'api', side_effect=[
                    {'workflow_runs': []}, {'workflow_runs': [self.run_info]},
                    {'artifacts': [self.artifact]}, self.data]):
                self.assertFalse(gh.receive(root, self.tag, self.sha, '2.0.0', dest))
                with self.assertRaises(zipfile.BadZipFile):
                    gh.receive(root, self.tag, self.sha, '2.0.0', dest)
                self.assertEqual(list(dest.iterdir()), [])

    def test_controller_import_waits_for_storage_and_retries_only_delivery(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            keys = root / 'keys'
            keys.mkdir()
            (keys / 'ios.actions').touch(mode=0o600)
            repo = root / 'repo'
            pod = repo / controller.SOURCES['ios']
            pod.parent.mkdir(parents=True)
            pod.touch()
            for args in (['init', '-qb', 'master'], ['add', '.'], ['commit', '-qm', 'sample'],
                         ['tag', self.tag]):
                subprocess.run(['git', '-c', 'user.name=CI', '-c', 'user.email=test@example.org',
                                *args], cwd=repo, check=True)
            sha = controller.git(repo, 'rev-parse', 'HEAD')
            share = root / 'share'
            share.mkdir()
            state = root / 'state'
            release = state / 'releases/2.0.0'
            calls = []

            def receive(keys, tag, commit, version, stage):
                calls.append((tag, commit))
                if len(calls) == 1:
                    return False
                (stage / gh.NAME).write_bytes(b'checked IPA')
                return True

            def scan(request=None):
                return controller.scan(str(repo), state, self.fail, workers=set(), request=request)

            with patch.object(gh, 'receive', receive):
                controller.git(repo, 'tag', 'homesrv-v2.0.0-android-ios')
                self.assertFalse(scan())
                self.assertFalse(calls)
                controller.git(repo, 'tag', '-d', 'homesrv-v2.0.0-android-ios')
                controller.git(repo, 'tag', 'homesrv-v3.0.0-ios', 'HEAD^{tree}')
                self.assertFalse(scan())
                self.assertTrue((release / 'ios.pending').exists())
                controller.git(repo, 'tag', '-d', 'homesrv-v3.0.0-ios')
                self.assertTrue(scan())
                self.assertFalse((release / 'ios.delivered').exists())
                self.assertTrue(scan())
                self.assertTrue(scan(storage.local_share(share)))
                self.assertTrue(scan(self.fail))
            self.assertEqual(calls, [(self.tag, sha)] * 2)
            self.assertEqual((share / '2.0.0' / gh.NAME).read_bytes(), b'checked IPA')
            self.assertEqual((release / 'ios.delivered').read_text().strip(), sha)
