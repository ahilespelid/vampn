import hashlib
import json
import unittest
import io
import zipfile
import subprocess
import tempfile
from pathlib import Path

from delivery import publish, stage


class Disk:
    def __init__(self):
        self.files = {}
        self.writes = []

    def __call__(self, method, path, body=None, headers=None):
        if method == 'MKCOL':
            return 201, {}, b''
        if method in ('GET', 'PUBLIC'):
            if path not in self.files:
                return 404, {}, b''
            return 200, {'etag': '"one"'}, self.files[path]
        if method == 'PUT':
            if path in self.files and headers.get('If-None-Match') == '*':
                return 412, {}, b''
            self.writes.append(path)
            self.files[path] = body
            return 201, {}, b''
        raise AssertionError(method)


class DeliveryTest(unittest.TestCase):
    def test_release_from_team_checks_build_and_approval_without_artifacts(self):
        import delivery
        disk = Disk()
        stage(disk, 9, b'signed', None)
        digest = hashlib.sha256(b'signed').hexdigest()
        for number, built, approved in [(8, digest, digest), (9, '', digest), (9, digest, '0' * 64)]:
            with self.assertRaises(RuntimeError):
                delivery.release_from_team(disk, number, built, approved)
        path = 'releases/vampn/v_ease_lo/9/vampn.apk'
        disk.files[path] = b'changed'
        with self.assertRaises(RuntimeError):
            delivery.release_from_team(disk, 9, digest, digest)
        self.assertFalse(any(p.startswith('vampn-ota/') for p in disk.writes))
        disk.files[path] = b'signed'
        delivery.release_from_team(disk, 9, digest, digest)
        self.assertEqual(disk.files['vampn-ota/v_ease_lo/9.apk'], b'signed')

    def test_only_exact_approved_team_apk_can_be_released(self):
        import delivery
        disk = Disk()
        stage(disk, 7, b'apk', None)
        digest = hashlib.sha256(b'apk').hexdigest()
        for number, apk, approved in [(8, b'apk', digest), (7, b'other', digest), (7, b'apk', '')]:
            with self.assertRaises(RuntimeError):
                delivery.release_from_team(disk, number, hashlib.sha256(apk).hexdigest(), approved)
        self.assertFalse(any(p.startswith('vampn-ota/') for p in disk.writes))
        delivery.release_from_team(disk, 7, digest, digest)
        self.assertIn('vampn-ota/v_ease_lo/latest.json', disk.files)

    def test_concurrent_activation_is_not_overwritten(self):
        disk = Disk()
        latest = 'vampn-ota/v_ease_lo/latest.json'
        def race(method, path, *args):
            if method == 'PUBLIC' and path.endswith('.apk'):
                disk.files[latest] = b'{"version":"0.1.9-veaselo"}'
            if method == 'PUT' and path == latest:
                return disk(method, path, args[0], {})
            return disk(method, path, *args)
        with self.assertRaises(RuntimeError):
            publish(race, 8, b'apk')
        self.assertNotIn(latest, disk.writes)

    def test_signed_zip_bytes_rebuilt_by_android_decoder(self):
        def apk(changed):
            stream = io.BytesIO()
            with zipfile.ZipFile(stream, 'w') as archive:
                archive.writestr('classes.dex', changed)
                archive.writestr('lib/arm64-v8a/libwg-go.so', b'x' * 32768)
            return stream.getvalue() + b'signature' + changed
        disk = Disk()
        old, new = apk(b'old'), apk(b'longer')
        publish(disk, 7, old)
        publish(disk, 9, new)
        path = 'vampn-ota/v_ease_lo/7-9.vdp'
        self.assertIn(path, disk.files)
        self.assertLess(len(disk.files[path]), len(new) // 4)
        self.assertEqual(disk.writes[-1], 'vampn-ota/v_ease_lo/latest.json')
        here = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory() as work:
            for name, data in [('old', old), ('new', new), ('delta', disk.files[path])]:
                (Path(work) / name).write_bytes(data)
            subprocess.run(['javac', '-d', work, here.parent / 'android/app/src/main/java/com/vampn/update/ApkDelta.java',
                            here / 'DeltaCheck.java'], check=True)
            subprocess.run(['java', '-cp', work, 'com.vampn.update.DeltaCheck'], cwd=work, check=True)

    def test_retry_same_build_does_not_write(self):
        disk = Disk()
        publish(disk, 7, b'apk')
        disk.writes.clear()
        publish(disk, 7, b'apk')
        self.assertEqual(disk.writes, [])
        with self.assertRaises(RuntimeError):
            publish(disk, 7, b'different')

    def test_android_and_ios_can_arrive_independently(self):
        disk = Disk()
        folder = 'releases/vampn/v_ease_lo/9/'
        stage(disk, 9, b'apk', None)
        self.assertEqual(disk.files[folder + 'vampn.apk'], b'apk')
        self.assertNotIn(folder + 'vampn-unsigned.ipa', disk.files)
        stage(disk, 9, None, b'ipa')
        self.assertEqual(disk.files[folder + 'vampn-unsigned.ipa'], b'ipa')
        self.assertIn(folder + 'vampn.apk.sha256', disk.files)
        self.assertIn(folder + 'vampn-unsigned.ipa.sha256', disk.files)
        self.assertEqual(disk.writes.count(folder + 'vampn.apk'), 1)

    def test_inaccessible_download_never_activates(self):
        disk = Disk()
        def private(method, path, *args):
            if method == 'PUBLIC':
                return 401, {}, b''
            return disk(method, path, *args)
        with self.assertRaises(RuntimeError):
            publish(private, 8, b'apk')
        self.assertNotIn('vampn-ota/v_ease_lo/latest.json', disk.files)

    def test_existing_file_is_not_put_again(self):
        disk = Disk()
        disk.files['vampn-ota/v_ease_lo/7.apk'] = b'apk'
        def checked(method, path, *args):
            if method == 'PUT' and path.endswith('.apk'):
                self.fail('unexpected overwrite attempt')
            return disk(method, path, *args)
        publish(checked, 7, b'apk')

    def test_build_only_uploads_team_files(self):
        disk = Disk()
        stage(disk, 7, b'apk', b'ipa')
        self.assertIn('releases/vampn/v_ease_lo/7/vampn-unsigned.ipa', disk.files)
        self.assertTrue(all(p.startswith('releases/vampn/v_ease_lo/7/') for p in disk.files))

    def test_manifest_last_and_rollback_refused(self):
        disk = Disk()
        publish(disk, 7, b'apk')
        self.assertEqual(disk.writes, ['vampn-ota/v_ease_lo/7.apk', 'vampn-ota/v_ease_lo/latest.json'])
        self.assertEqual(json.loads(disk.files[disk.writes[-1]]), {
            'version': '0.1.7-veaselo', 'sha256': hashlib.sha256(b'apk').hexdigest(), 'size': 3})
        with self.assertRaises(RuntimeError):
            publish(disk, 6, b'older')
        self.assertEqual(len(disk.writes), 2)

    def test_no_overwrite_or_manifest_on_conflict(self):
        disk = Disk()
        disk.files['vampn-ota/v_ease_lo/7.apk'] = b'other'
        with self.assertRaises(RuntimeError):
            publish(disk, 7, b'apk')
        self.assertEqual(disk.writes, [])
