import tempfile
import subprocess
import unittest
from pathlib import Path

import controller


class Storage(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.output = Path(tmp.name) / 'ios'
        self.output.mkdir()
        self.file = self.output / 'vampn-unsigned.ipa'
        self.file.write_bytes(b'abc')
        self.sums = b'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  vampn-unsigned.ipa\n'
        (self.output / 'SHA256SUMS').write_bytes(self.sums)
        self.base = '/releases/vampn/master/2.0.0/'
        self.remote = {}
        self.writes = []

    def request(self, method, path, body=None, headers=None):
        self.assertTrue(path.startswith('/releases/vampn/master/'))
        if method == 'MKCOL':
            return 405, b''
        if method == 'PUT':
            self.assertEqual(headers['If-None-Match'], '*')
            self.assertNotIn(path, self.remote)
            self.writes.append(path)
            self.remote[path] = body
            return 201, b''
        self.assertEqual(method, 'GET')
        return (200, self.remote[path]) if path in self.remote else (404, b'')

    def upload(self):
        controller.deliver(self.request, '2.0.0', 'a' * 40, self.output)

    def test_repeat_does_not_replace_release(self):
        self.upload()
        self.upload()
        self.assertEqual(len(self.writes), 3)
        self.assertEqual(self.remote[self.base + self.file.name], b'abc')
        self.assertEqual(self.remote[self.base + self.file.name + '.sha256'], self.sums)

    def test_delivery_recovers_without_rebuilding_or_publishing_in_preview(self):
        repo = self.output.parent / 'repo'
        state = self.output.parent / 'state'
        project = repo / 'mobile/ios'
        project.mkdir(parents=True)
        (project / 'Podfile').touch()
        for args in (['init', '-q', '-b', 'master'], ['add', '.'], ['commit', '-qm', 'base'],
                     ['tag', 'homesrv-v2.0.0-ios']):
            subprocess.run(['git', '-c', 'user.name=CI', '-c', 'user.email=ci@example.org', *args],
                           cwd=repo, check=True)
        calls = []

        def build(source, sha, version, platform, stage):
            calls.append(platform)
            (stage / self.file.name).write_bytes(b'abc')

        def offline(*args):
            raise OSError('offline')

        self.assertTrue(controller.scan(str(repo), state, build))
        self.assertTrue(controller.scan(str(repo), state, build, preview=True, request=self.request))
        self.assertFalse(self.writes)
        self.assertFalse(controller.scan(str(repo), state, build, request=offline))
        self.assertTrue(controller.scan(str(repo), state, build, request=self.request))
        self.assertTrue(controller.scan(str(repo), state, build, request=offline))
        self.assertEqual(calls, ['ios'])
        self.assertEqual(self.remote[self.base + self.file.name], b'abc')

    def test_conflicting_commit_blocks_upload(self):
        self.remote[self.base + 'commit.txt'] = b'other\n'
        with self.assertRaises(ValueError):
            self.upload()
        self.assertFalse(self.writes)

    def test_corruption_blocks_upload(self):
        self.file.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            self.upload()
        self.assertFalse(self.writes)

    def test_readback_required(self):
        def damaged(method, path, *args):
            status, data = self.request(method, path, *args)
            return status, b'wrong' if method == 'GET' and status == 200 else data
        with self.assertRaises(ValueError):
            controller.deliver(damaged, '2.0.0', 'a' * 40, self.output)
