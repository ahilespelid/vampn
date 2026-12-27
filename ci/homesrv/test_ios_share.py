import hashlib
import io
import plistlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile
import subprocess
import controller

from ios_share import validate_ipa, receive_ios
from storage import local_share


class SharedIos(unittest.TestCase):
    def test_only_complete_matching_ios_delivery_is_accepted(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            sha = 'a' * 40
            data = io.BytesIO()
            app = 'Payload/vampn.app/'
            ext = app + 'PlugIns/VampnTunnel.appex/'
            with zipfile.ZipFile(data, 'w') as archive:
                for path, suffix in [(app, ''), (ext, '.network-extension')]:
                    archive.writestr(path + 'Info.plist', plistlib.dumps({
                        'CFBundleIdentifier': 'com.vampn' + suffix, 'CFBundleShortVersionString': '2.0.0'}))
                header = bytes.fromhex('cffaedfe0c0000010000000002000000')
                archive.writestr(app + 'vampn', header + b'executable')
                archive.writestr(ext + 'VampnTunnel', header + b'PacketTunnelProvider amneziawg')
                archive.writestr(app + 'main.jsbundle', bytes.fromhex('c61fbc03c103191f') + b'bundle')
            for name in (app + 'vampn', ext + 'VampnTunnel', app + 'main.jsbundle', app + 'Info.plist'):
                bad = io.BytesIO()
                with zipfile.ZipFile(data) as source, zipfile.ZipFile(bad, 'w') as target:
                    for entry in source.namelist():
                        content = source.read(entry)
                        broken = b'<?xml version="1.0"?><plist><dict>' if name.endswith('.plist') else b'bad' + content
                        target.writestr(entry, broken if entry == name else content)
                with self.subTest(name=name), self.assertRaises(ValueError):
                    validate_ipa(bad.getvalue(), '2.0.0')
            shared = root / '2.0.0'
            shared.mkdir()
            dest = root / 'ios'
            dest.mkdir()
            request = local_share(root)
            receive = receive_ios
            self.assertFalse(receive(request, '2.0.0', sha, dest))
            (shared / 'commit.txt').write_text(sha + '\n')
            file = shared / 'vampn-unsigned.ipa'
            file.write_bytes(data.getvalue())
            self.assertFalse(receive(request, '2.0.0', sha, dest))
            sums = shared / 'vampn-unsigned.ipa.sha256'
            sums.write_text('0' * 64 + '  vampn-unsigned.ipa\n')
            with self.assertRaises(ValueError):
                receive(request, '2.0.0', sha, dest)
            sums.write_text(hashlib.sha256(data.getvalue()).hexdigest() + '  vampn-unsigned.ipa\n')
            with self.assertRaises(ValueError):
                receive(request, '2.0.0', 'b' * 40, dest)
            with self.assertRaises(ValueError):
                validate_ipa(data.getvalue(), '3.0.0')
            self.assertFalse(list(dest.iterdir()))
            self.assertTrue(receive(request, '2.0.0', sha, dest))
            self.assertEqual((dest / file.name).read_bytes(), data.getvalue())

            repo = root / 'repo'
            (repo / 'mobile/ios').mkdir(parents=True)
            (repo / 'mobile/ios/Podfile').touch()
            for args in (['init', '-q', '-b', 'master'], ['add', '.'], ['commit', '-qm', 'sample'],
                         ['tag', 'homesrv-v2.0.0-ios']):
                subprocess.run(['git', '-c', 'user.name=CI', '-c', 'user.email=ci@example.org', *args],
                               cwd=repo, check=True)
            commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=repo)
            (shared / 'commit.txt').write_bytes(commit)
            (root / 'keys').mkdir()
            (root / 'keys/ios.share').touch()
            state = root / 'state'
            release = state / 'releases/2.0.0'
            sums.unlink()
            with patch.object(controller, 'SHARE', root):
                self.assertTrue(controller.scan(str(repo), state, self.fail, workers=set()))
                self.assertTrue((release / 'ios.pending').exists())
                sums.write_text(hashlib.sha256(data.getvalue()).hexdigest() + '  vampn-unsigned.ipa\n')
                self.assertTrue(controller.scan(str(repo), state, self.fail, workers=set()))
                self.assertFalse((release / 'ios.pending').exists())
                self.assertEqual((release / 'ios.delivered').read_bytes(), commit)
                self.assertEqual((release / 'ios' / file.name).read_bytes(), data.getvalue())
