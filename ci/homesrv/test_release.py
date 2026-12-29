import unittest
from transfer import OUTPUTS


class AndroidRelease(unittest.TestCase):
    def test_compressed_arm_release_and_incomplete_tunnels(self):
        import io
        import zipfile
        from worker import verify_tunnel

        arm = ["armeabi-v7a", "arm64-v8a"]

        def apk(abis, broken=None):
            stream = io.BytesIO()
            with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as z:
                for abi in abis:
                    z.writestr(f"lib/{abi}/libapp.so", b"app")
                    if abi != broken:
                        z.writestr(f"lib/{abi}/libwg-go.so", b"\x7fELF")
            return stream

        verify_tunnel(apk(arm), "android")
        for package in (
            apk(arm, arm[0]),
            apk(arm + ["x86"]),
            apk(arm + ["x86", "x86_64"], "x86"),
        ):
            with self.assertRaises(ValueError):
                verify_tunnel(package, "android")

    def test_tunnel_payloads_match_across_formats(self):
        import io
        import zipfile
        import android_release as ar

        self.assertTrue(hasattr(ar, "check_payloads"))

        def package(prefix, abis, data=b"\x7fELF"):
            stream = io.BytesIO()
            with zipfile.ZipFile(stream, "w") as z:
                z.writestr(prefix + "assets/index.android.bundle", b"js")
                for abi in abis:
                    z.writestr(f"{prefix}lib/{abi}/libwg-go.so", data)
            return zipfile.ZipFile(stream)

        arm = ["armeabi-v7a", "arm64-v8a"]
        full = arm + ["x86", "x86_64"]
        for abis in (arm, full):
            ar.check_payloads(package("", abis), package("base/", abis))
        for bundle in (
            package("base/", full),
            package("base/", arm, b"\x7fELFchanged"),
        ):
            with self.assertRaises(ValueError):
                ar.check_payloads(package("", arm), bundle)

    def test_legacy_relay_cannot_publish_android(self):
        from storage import deliver
        from pathlib import Path
        with self.assertRaisesRegex(ValueError, 'trusted Android'):
            deliver(self.fail, '2.0.0', 'a'*40, Path('android'))

    def test_require_channels(self):
        self.assertEqual(OUTPUTS['android'], {'vampn.apk', 'vampn.aab',
                                             'vampn-rustore.apk', 'vampn-google.aab'})

    def test_must_retain_self_update(self):
        import android_release as ar
        self.assertTrue(hasattr(ar, 'require_updater'))
        markers = ['android.permission.BIND_VPN_SERVICE', 'android.permission.REQUEST_INSTALL_PACKAGES',
                   'android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION',
                   '.update.InstallResultReceiver', '.update.UpdatedReceiver', '.update.ResumeService']
        ar.require_updater(' '.join(markers))
        for marker in markers:
            with self.assertRaises(ValueError):
                ar.require_updater(' '.join(m for m in markers if m != marker))

    def test_reject_different_store_binaries(self):
        import android_release as ar
        import tempfile
        from pathlib import Path
        self.assertTrue(hasattr(ar, 'check_copies'))
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for name in OUTPUTS['android']:
                (folder/name).write_bytes(Path(name).suffix.encode())
            ar.check_copies(folder)
            for name in ('vampn-rustore.apk', 'vampn-google.aab'):
                path = folder/name
                path.write_bytes(b'other')
                with self.assertRaises(ValueError):
                    ar.check_copies(folder)
                path.write_bytes(path.suffix.encode())

    def test_check_publisher(self):
        self.assertIn('vampn.aab', OUTPUTS['android'])
        from android_release import check_cert
        prod = 'fc70cae5f2b230fa3b7308d277e4fa91b655f2c744b1bd1ddeb034180c8864a2'
        debug = 'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c'
        check_cert('V3.0 Signer: certificate SHA-256 digest: ' + prod)
        check_cert(' SHA256: ' + prod.upper(), bundle=True)
        for text in ['', 'Signer #1 certificate SHA-256 digest: ' + debug,
                     'certificate SHA-256 digest: ' + prod + '\ncertificate SHA-256 digest: ' + debug]:
            with self.assertRaises(ValueError):
                check_cert(text)

    def test_reject_wrong_bundle(self):
        self.assertIn('vampn.aab', OUTPUTS['android'])
        from android_release import check_bundle
        xml = ('<manifest xmlns:android="http://schemas.android.com/apk/res/android" '
               'package="com.vampn" android:versionCode="2000000" android:versionName="2.0.0">'
               '<application android:debuggable="false"/></manifest>')
        check_bundle(xml, '2.0.0', '2000000')
        for value in ('com.vampn', '2.0.0', '2000000', 'false'):
            with self.assertRaises(ValueError):
                check_bundle(xml.replace(value, 'true'), '2.0.0', '2000000')
