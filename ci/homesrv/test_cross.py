import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import controller
import worker


class Cross(unittest.TestCase):
    def test_universal_transport_and_delivery(self):
        import hashlib
        import io
        from storage import deliver, local_share
        from transfer import unpack
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            dest = root / 'macos'
            dest.mkdir()
            files = {}
            for name in ('vampn-osx-arm64.pkg', 'vampn-osx-x64.pkg', 'vampn.pkg'):
                files[name] = root / name
                files[name].write_bytes(name.encode())
            stream = io.BytesIO()
            try:
                worker.package('macos', files, stream)
            except ValueError as exc:
                self.fail(str(exc))
            unpack(stream, dest, 'macos')
            sums = {n: f'{hashlib.sha256(n.encode()).hexdigest()}  {n}\n' for n in files}
            (dest/'SHA256SUMS').write_text(''.join(sums[n] for n in sorted(files)))
            deliver(local_share(root), '2.0.0', 'a'*40, dest)
            for name in files:
                self.assertEqual((root/'2.0.0'/name).read_bytes(), name.encode())
                self.assertEqual((root/'2.0.0'/(name+'.sha256')).read_text(), sums[name])

    def test_local_requires_universal_and_checks_each_component(self):
        import guard
        import struct
        import zlib
        def archive(*arches):
            entries = '<file><name>Distribution</name></file>'
            for arch in arches:
                entries += f'<file><name>vampn-{arch}.pkg</name>'
                for part in ('PackageInfo', 'Scripts', 'Payload', 'Bom'):
                    if arch != 'x64' or part != 'Payload':
                        entries += f'<file><name>{part}</name><data><offset>0</offset><length>1</length></data></file>'
                entries += '</file>'
            xml = f'<xar><toc>{entries}</toc></xar>'.encode()
            data = zlib.compress(xml)
            return struct.pack('>4sHHQQI', b'xar!', 28, 1, len(data), len(xml), 0) + data + b'x'
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'vampn.pkg'
            path.write_bytes(archive('arm64', 'x64'))
            with self.assertRaisesRegex(ValueError, 'missing macOS package files'):
                guard.pkg(path, True)
            path.write_bytes(archive('arm64'))
            with self.assertRaises(ValueError):
                guard.pkg(path, True)

    def test_local_mac_does_not_fall_back_to_ssh_or_cloud(self):
        with tempfile.TemporaryDirectory() as tmp:
            keys = Path(tmp)
            (keys / 'macos.enabled').touch()
            (keys / 'macos.local-only').touch()
            self.assertNotIn('macos', controller.executors(keys, False)[0])
            (keys / 'macos.local').touch()
            self.assertIn('macos', controller.executors(keys, False)[0])

    def test_macos_distribution_selects_only_matching_package(self):
        import xml.etree.ElementTree as ET
        for arch, host in [('arm64', 'arm64'), ('x64', 'x86_64')]:
            doc = ET.fromstring(worker.distribution(arch, '2.0.0'))
            self.assertEqual(doc.find('options').get('hostArchitectures'), host)
            self.assertEqual(doc.find('.//os-version').get('min'), '12.0')
            self.assertEqual(doc.find('pkg-ref').text, '#vampn-' + arch + '.pkg')
            self.assertEqual(doc.find('choice/pkg-ref').get('id'), doc.find('pkg-ref').get('id'))

    def test_dotnet_resources_are_sealed_without_replacing_nested_signatures(self):
        import hashlib
        import plistlib
        from seal_mac import seal_resources
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / '_CodeSignature').mkdir()
            (root / 'MacOS/Ui').mkdir(parents=True)
            for f in ['vampn', 'native.dylib', 'vampn.dll', 'Ui/index.html']:
                (root / 'MacOS' / f).write_bytes(f.encode())
            cr = root / '_CodeSignature/CodeResources'
            nested = {'cdhash': b'x' * 20}
            cr.write_bytes(plistlib.dumps({'files2': {'MacOS/native.dylib': nested}}))
            seal_resources(root)
            entries = plistlib.loads(cr.read_bytes())['files2']
            self.assertNotIn('MacOS/vampn', entries)
            self.assertEqual(entries['MacOS/native.dylib'], nested)
            for name in ['vampn.dll', 'Ui/index.html']:
                self.assertEqual(entries['MacOS/' + name]['hash2'], hashlib.sha256(name.encode()).digest())

    def test_linux_mac_is_opt_in_and_does_not_enable_ios(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = root / 'state/source.git'
            (root / 'keys').mkdir()
            self.assertEqual(controller.worker_command(repo, 'macos', '2.0.0')[0], 'ssh')
            (root / 'keys/macos.local').touch()
            self.assertEqual(controller.worker_command(repo, 'macos', '2.0.0'),
                             ['/bin/sh', str(root / 'bin/macos.sh'), '2.0.0'])
            self.assertEqual(controller.worker_command(repo, 'ios', '2.0.0')[0], 'ssh')

    def test_macos_package_rejects_missing_or_swapped_executables(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp)
            for name in ('vampn', 'core/amnezia-box'):
                file = app / name
                file.parent.mkdir(exist_ok=True)
                file.write_bytes(bytes.fromhex('cffaedfe0c000001'))
                file.chmod(0o755)
            worker.check_macho(app, 'arm64')
            with self.assertRaises(ValueError):
                worker.check_macho(app, 'x64')
            file.chmod(0o644)
            with self.assertRaises(ValueError):
                worker.check_macho(app, 'arm64')

    def test_cached_driver_still_requires_pinned_digest(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(worker.urllib.request, 'urlopen') as fetch:
            root = Path(tmp)
            archive = root / 'driver.zip'
            archive.write_bytes(b'wrong')
            with self.assertRaisesRegex(ValueError, 'unexpected Wintun hash'):
                worker.wintun(root, archive)
            fetch.assert_not_called()

    def test_windows_local_opt_in(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = root / 'state/source.git'
            (root / 'keys').mkdir()
            self.assertEqual(controller.worker_command(repo, 'windows', '2.0.0')[0], 'ssh')
            (root / 'keys/windows.local').touch()
            self.assertEqual(controller.worker_command(repo, 'windows', '2.0.0'),
                             ['/bin/sh', str(root / 'bin/windows.sh'), '2.0.0'])

    def test_cross_setup_embeds_designer_fonts_and_manifest(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(worker, 'run') as run:
            worker.cross_setup(Path(tmp), Path('/sdk/csc.dll'))
            args = [str(x) for x in run.call_args.args]
            self.assertEqual(sum(x.startswith('-resource:') for x in args), 3)
            self.assertIn('-win32manifest:installer/windows/ui/app.manifest', args)
            self.assertIn('-out:out/setup-ui/vampn-setup-ui.exe', args)
