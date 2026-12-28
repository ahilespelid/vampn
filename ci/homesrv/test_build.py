import io
import subprocess
import zipfile
import tempfile
import unittest
from pathlib import Path

from controller import parse_tag, scan
from transfer import unpack


class Routing(unittest.TestCase):
    def test_apple_cache_reuses_only_verified_archives(self):
        import hashlib
        script = Path(__file__).with_name('cloud-apple.sh').read_text()
        self.assertIn('fetch_verified() {', script)
        helper = script[script.index('fetch_verified() {'):].split('\n}', 1)[0] + '\n}'
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for bits in ('256', '512'):
                data = ('sdk' + bits).encode()
                digest = hashlib.new('sha' + bits, data).hexdigest()
                source, cached = root / 'source', root / 'archive'
                source.write_bytes(data)
                cached.write_bytes(b'bad')
                cmd = ['bash', '-ec', helper + '\nfetch_verified "$@"', '_',
                       source.as_uri(), str(cached), bits, digest]
                subprocess.run(cmd, check=True, capture_output=True)
                self.assertEqual(cached.read_bytes(), data)
                source.unlink()
                subprocess.run(cmd, check=True, capture_output=True)
                source.write_bytes(b'invalid')
                cached.unlink()
                self.assertNotEqual(subprocess.run(cmd, capture_output=True).returncode, 0)
                self.assertFalse(cached.exists())

    def test_macos_relocation_key_works_when_missing(self):
        from worker import prepare_macos
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / 'build-pkg.sh'
            script.write_text("""/usr/libexec/PlistBuddy -c 'Set :0:BundleIsRelocatable false' "$STAGE/parts.plist"\n""")
            prepare_macos(script)
            prepare_macos(script)
            self.assertEqual(script.read_text(),
                             '/usr/bin/plutil -replace 0.BundleIsRelocatable -bool NO "$STAGE/parts.plist"\n')
            script.write_text('echo custom\n')
            prepare_macos(script)
            self.assertEqual(script.read_text(), 'echo custom\n')

    def test_local_android_dispatch_only_for_explicit_opt_in(self):
        from controller import worker_command
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'keys').mkdir()
            repo = root / 'state/source.git'
            self.assertIn('vampn-android', worker_command(repo, 'android', '2.0.0'))
            (root / 'keys/android.local').touch()
            self.assertEqual(worker_command(repo, 'android', '2.0.0'),
                             ['/bin/sh', str(root / 'bin/android.sh'), '2.0.0'])
            self.assertIn('vampn-ios', worker_command(repo, 'ios', '2.0.0'))

    def test_android_version_overrides_master_defaults_in_build_copy(self):
        from worker import android_version
        with tempfile.TemporaryDirectory() as tmp:
            gradle = Path(tmp) / 'build.gradle'
            gradle.write_text('    versionCode 1\n    versionName "1.0"\n    signingConfig signingConfigs.debug\n')
            android_version(gradle, '2.0.0')
            self.assertEqual(gradle.read_text(),
                             '    versionCode 2000000\n    versionName "2.0.0"\n    signingConfig signingConfigs.debug\n')

    def test_owner_gradle_code_and_limit(self):
        from worker import android_version
        with tempfile.TemporaryDirectory() as tmp:
            gradle = Path(tmp) / 'build.gradle'
            text = 'vampnVersionCode vampnVersionName'
            gradle.write_text(text)
            self.assertEqual(android_version(gradle, '2.0.0'), '2000000')
            self.assertEqual(gradle.read_text(), text)
            with self.assertRaises(ValueError):
                android_version(gradle, '1000.0.0')

    def test_mobile_packages_require_tunnels(self):
        from worker import verify_tunnel
        for os_name in ['android', 'ios']:
            data = io.BytesIO()
            with zipfile.ZipFile(data, 'w') as archive:
                archive.writestr('lib/arm64-v8a/libwg-go.so', b'\x7fELF')
            with self.assertRaises(ValueError):
                verify_tunnel(data, os_name)
            with zipfile.ZipFile(data, 'a') as archive:
                for abi in ('armeabi-v7a', 'x86', 'x86_64'):
                    archive.writestr(f'lib/{abi}/libwg-go.so', b'\x7fELF')
                archive.writestr('Payload/vampn.app/PlugIns/VampnTunnel.appex/VampnTunnel',
                                 b'PacketTunnelProvider amneziawg')
            verify_tunnel(data, os_name)

    def test_mobile_only_source_and_failed_worker(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'repo'
            source.mkdir()
            state = root / 'state'
            calls = []

            def git(*args):
                subprocess.run(['git', '-c', 'user.name=CI', '-c', 'user.email=ci@example.org',
                                *args], cwd=source, check=True)

            def build(repo, sha, version, platform, output):
                calls.append(platform)
                (output / 'result').write_bytes(b'build')
                if platform == 'android':
                    raise OSError('builder offline')

            git('init', '-q', '-b', 'master')
            for name in ['mobile/android/app/build.gradle', 'mobile/ios/Podfile']:
                file = source / name
                file.parent.mkdir(parents=True)
                file.write_text('fixture')
            git('add', '.')
            git('commit', '-qm', 'base')
            git('tag', 'homesrv-v1.0.0-all')
            self.assertFalse(scan(str(source), state, build, preview=True))
            self.assertFalse(calls)
            self.assertFalse(scan(str(source), state, build))
            self.assertFalse(scan(str(source), state, build))
            self.assertEqual(calls, ['android', 'ios'])
            release = state / 'releases/1.0.0'
            self.assertTrue((release / 'android.failed').is_file())
            self.assertFalse((release / 'android').exists())
            self.assertTrue((release / 'ios/SHA256SUMS').is_file())

    def test_worker_packages_real_build_output(self):
        from worker import package
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            output = root / 'out'
            output.mkdir()
            apk = root / 'app-release.apk'
            apk.write_bytes(b'local apk')
            stream = io.BytesIO()
            bundle = root / 'app-release.aab'
            bundle.write_bytes(b'local bundle')
            with self.assertRaises(ValueError):
                package('android', {'vampn.apk': apk, 'vampn.aab': bundle}, io.BytesIO())
            package('android', {'vampn.apk': apk, 'vampn.aab': bundle,
                                'vampn-rustore.apk': apk, 'vampn-google.aab': bundle}, stream)
            unpack(stream, output, 'android')
            self.assertEqual((output / 'vampn.apk').read_bytes(), apk.read_bytes())
            self.assertEqual((output / 'vampn.aab').read_bytes(), bundle.read_bytes())
            with self.assertRaises(ValueError):
                package('ios', {'vampn-test.apk': apk}, io.BytesIO())

    def test_artifact_names_and_archive_boundaries(self):
        for name, valid in [('vampn-test.apk', False), ('../escape.apk', False),
                            ('vampn.apk', True),
                            ('vampn-unsigned.ipa', False), ('bad\\name.apk', False)]:
            data = io.BytesIO()
            with zipfile.ZipFile(data, 'w') as archive:
                archive.writestr(name, b'artifact')
                archive.writestr('vampn.aab', b'bundle')
                archive.writestr('vampn-google.aab', b'play')
                archive.writestr('vampn-rustore.apk', b'rustore')
            with tempfile.TemporaryDirectory() as tmp:
                if valid:
                    unpack(data, Path(tmp), 'android')
                    self.assertEqual((Path(tmp) / name).read_bytes(), b'artifact')
                else:
                    with self.assertRaises(ValueError):
                        unpack(data, Path(tmp), 'android')

    def test_labels(self):
        self.assertEqual(parse_tag('homesrv-v2.0.0-android-ios'), ('2.0.0', ('android', 'ios')))
        self.assertEqual(parse_tag('homesrv-v3.0.0-all')[1], ('android', 'ios', 'macos', 'windows'))
        for tag in ['v2.0.0', 'homesrv-v2.0.0', 'homesrv-v1.2.0-all', 'homesrv-v1.0.1-ios',
                    'homesrv-v2.0.0-all-ios', 'homesrv-v2.0.0-android-android', 'homesrv-v2.0.0-linux']:
            self.assertIsNone(parse_tag(tag), tag)

    def test_removed_tag_cannot_lower_major_but_known_release_can_add_ios(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / 'source'
            state = Path(tmp) / 'state'
            repo.mkdir()
            calls = []

            def git(*args):
                subprocess.check_call(['git', '-c', 'user.name=CI', '-c', 'user.email=ci@example.org',
                                       *args], cwd=repo, stdout=subprocess.DEVNULL)

            def build(source, sha, version, platform, output):
                calls.append((version, platform))
                (output / 'result').write_bytes(b'build')

            git('init', '-q', '-b', 'master')
            for name in ['mobile/android/app/build.gradle', 'mobile/ios/Podfile']:
                file = repo / name
                file.parent.mkdir(parents=True)
                file.touch()
            git('add', '.')
            git('commit', '-qm', 'base')
            for major in [2, 10]:
                git('tag', f'homesrv-v{major}.0.0-android')
                self.assertTrue(scan(str(repo), state, build))
            git('tag', '-d', 'homesrv-v10.0.0-android')
            git('tag', 'homesrv-v9.0.0-android')
            git('tag', 'homesrv-v2.0.0-ios')
            self.assertTrue(scan(str(repo), state, build))
            self.assertEqual(calls, [('2.0.0', 'android'), ('10.0.0', 'android'), ('2.0.0', 'ios')])
            self.assertFalse((state / 'releases/9.0.0').exists())

    def test_only_tagged_master_once_per_platform(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / 'source'
            repo.mkdir()
            state = Path(tmp) / 'state'
            calls = []

            def git(*args):
                return subprocess.check_output(['git', '-c', 'user.name=CI', '-c', 'user.email=ci@example.org',
                                                *args], cwd=repo, text=True).strip()

            def build(source, sha, version, platform, output):
                calls.append((sha, platform))
                (output / 'result').write_bytes(b'build')

            def run():
                return scan(str(repo), state, build)

            git('init', '-q', '-b', 'master')
            for name in ['mobile/android/app/build.gradle', 'mobile/ios/Podfile',
                         'desktop/installer/windows/vampn.iss', 'desktop/installer/macos/build-pkg.sh']:
                file = repo / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text('fixture')
            git('add', '.')
            git('commit', '-qm', 'base')
            sha = git('rev-parse', 'HEAD')
            run()
            self.assertEqual(calls, [])
            git('checkout', '-qb', 'side')
            git('commit', '--allow-empty', '-qm', 'side')
            git('tag', 'homesrv-v4.0.0-all')
            git('checkout', '-q', 'master')
            git('merge', '--no-ff', '-qm', 'merge', 'side')
            git('tag', '-a', 'homesrv-v2.0.0-android', sha, '-m', 'android')
            git('tag', 'homesrv-v2.0.0-ios', sha)
            self.assertTrue(scan(str(repo), state, build, workers=set()))
            self.assertFalse(calls)
            self.assertTrue((state / 'releases/2.0.0/ios.pending').exists())
            run()
            self.assertFalse((state / 'releases/2.0.0/ios.pending').exists())
            self.assertEqual(calls, [(sha, 'android'), (sha, 'ios')])
            git('tag', 'homesrv-v2.0.0-all', sha)
            run()
            run()
            self.assertEqual(calls[2:], [(sha, 'macos'), (sha, 'windows')])
            git('tag', '-f', 'homesrv-v2.0.0-android', 'HEAD')
            self.assertFalse(run())
            self.assertEqual(len(calls), 4)
