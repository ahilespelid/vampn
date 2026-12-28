import unittest
from transfer import OUTPUTS


class AndroidRelease(unittest.TestCase):
    def test_legacy_relay_cannot_publish_android(self):
        from storage import deliver
        from pathlib import Path
        with self.assertRaisesRegex(ValueError, 'trusted Android'):
            deliver(self.fail, '2.0.0', 'a'*40, Path('android'))

    def test_require_pair(self):
        self.assertEqual(OUTPUTS['android'], {'vampn.apk', 'vampn.aab'})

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
