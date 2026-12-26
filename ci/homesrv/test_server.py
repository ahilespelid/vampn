import hashlib
import io
from pathlib import Path
import tempfile
import unittest
import zipfile
from unittest.mock import Mock, patch
import controller
import circle

import storage


class Server(unittest.TestCase):
    def test_bad_cloud_settings_do_not_stop_linux_builds(self):
        with tempfile.TemporaryDirectory() as tmp:
            keys = Path(tmp)
            for name in controller.SOURCES:
                (keys / (name + '.enabled')).touch()
            (keys / 'circle.json').write_text('{}')
            (keys / 'circle.json').chmod(0o600)
            workers, cloud = controller.executors(keys, False)
            self.assertEqual(workers, {'android', 'windows'})
            self.assertIsNone(cloud)

    def test_share_writes_once_and_refuses_conflicts_or_links(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            share = root / 'master'
            share.mkdir()
            output = root / 'ios'
            output.mkdir()
            name = 'vampn-unsigned.ipa'
            (output / name).write_bytes(b'test')
            (output / 'SHA256SUMS').write_text(hashlib.sha256(b'test').hexdigest() + '  ' + name + '\n')
            req = storage.local_share(share)
            for _ in range(2):
                storage.deliver(req, '2.0.0', 'a' * 40, output)
            path = share / '2.0.0' / name
            self.assertEqual(path.read_bytes(), b'test')
            self.assertEqual(path.stat().st_mode & 0o777, 0o644)
            with self.assertRaises(ValueError):
                storage.deliver(req, '2.0.0', 'b' * 40, output)
            (share / '3.0.0').symlink_to(output)
            with self.assertRaises((ValueError, OSError)):
                storage.deliver(req, '3.0.0', 'a' * 40, output)
            self.assertFalse((output / 'commit.txt').exists())
            with self.assertRaises(ValueError):
                req('PUT', '/releases/vampn/master/../../evil', b'bad')

    def test_circle_resume_and_sha(self):
        sha = 'a' * 40
        tag = 'homesrv-v2.0.0-ios'
        calls = []
        job = '12345678-1234-1234-1234-123456789012'
        slug = 'circleci/org/project'
        body = io.BytesIO()
        with zipfile.ZipFile(body, 'w') as z:
            z.writestr('vampn-unsigned.ipa', b'ipa')
            z.writestr('commit.txt', sha)

        def api(path, payload=None):
            if payload:
                calls.append(payload)
                return {'id': job}
            if path.endswith('/workflow'):
                return {'items': [{'name': 'apple-release', 'id': job, 'status': 'success'}]}
            if path.endswith('/job'):
                return {'items': [{'name': 'apple', 'status': 'success', 'job_number': 7}]}
            if path.endswith('/artifacts'):
                return {'items': [{'path': 'vampn/result.zip', 'url': 'https://circleci.com/result'}]}
            return {'id': job, 'state': 'created', 'project_slug': slug, 'vcs': {'revision': sha, 'tag': tag}}

        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp)
            worker = circle.Cloud(slug, job, api, lambda url: body.getvalue())
            with self.assertRaises(circle.Pending):
                worker.build(dest, tag, sha, '2.0.0', 'ios', dest)
            worker.build(dest, tag, sha, '2.0.0', 'ios', dest)
            self.assertEqual((dest / 'vampn-unsigned.ipa').read_bytes(), b'ipa')
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0]['checkout'], {'tag': tag})
            with self.assertRaises(ValueError):
                worker.build(dest, tag, 'b' * 40, '2.0.0', 'ios', dest)
            self.assertEqual(len(calls), 1)

    def test_unknown_post_result_requires_review(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls = []
            def timeout(path, payload):
                calls.append(path)
                raise TimeoutError()
            worker = circle.Cloud('circleci/org/project', '12345678-1234-1234-1234-123456789012', timeout, None)
            for error in [TimeoutError, ValueError]:
                with self.assertRaises(error):
                    worker.build(Path(tmp), 'homesrv-v1.0.0-ios', 'a' * 40, '1.0.0', 'ios', Path(tmp))
            self.assertEqual(len(calls), 1)

    def test_artifact_host_restriction(self):
        for url in ['http://circleci.com/a', 'https://circleci.com.evil/a',
                    'https://circleci.com@evil.com/a', 'https://localhost/a']:
            with self.assertRaises(ValueError):
                circle.artifact(url, 'fake')

    def test_controller_routes_only_enabled_apple_and_resumes(self):
        sha = 'a' * 40
        tag = 'homesrv-v2.0.0-android-ios'
        def git(repo, command, *args):
            return tag if command == 'tag' else sha
        with tempfile.TemporaryDirectory() as tmp, patch.object(controller, 'git', git):
            state = Path(tmp)
            worker = Mock()
            worker.build.side_effect = circle.Pending
            def scan(preview=False):
                return controller.scan('fixture', state, self.fail, workers={'ios'}, cloud=worker, preview=preview)
            self.assertTrue(scan(True))
            worker.build.assert_not_called()
            self.assertTrue(scan())
            dest = state / 'releases/2.0.0'
            self.assertTrue((dest / 'ios.pending').exists())
            self.assertFalse((dest / 'ios.failed').exists())
            self.assertEqual(worker.build.call_args.args[:5], (dest, tag, sha, '2.0.0', 'ios'))
            worker.build.side_effect = lambda *args: (args[-1] / 'vampn-unsigned.ipa').write_bytes(b'ipa')
            self.assertTrue(scan())
            self.assertFalse((dest / 'ios.pending').exists())
            self.assertTrue((dest / 'ios/SHA256SUMS').exists())
