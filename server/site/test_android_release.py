import unittest
from pathlib import Path


class StoreGuard(unittest.TestCase):
    def test_exact_homeserv_tag(self):
        import verify_android as guard
        self.assertTrue(hasattr(guard, 'matches'))
        for labels in ('android', 'ios-android', 'all'):
            self.assertTrue(guard.matches('homesrv-v2.0.0-'+labels, '2.0.0'))
        for labels in ('android-android', 'other-android', 'ios', 'all-android', 'android-'):
            self.assertFalse(guard.matches('homesrv-v2.0.0-'+labels, '2.0.0'))
        self.assertFalse(guard.matches('homesrv-v3.0.0-android', '2.0.0'))

    def test_site_checks_current_version(self):
        text = Path(__file__).with_name('publish.ps1').read_text(encoding='utf-8-sig')
        self.assertIn('[version]$version -lt', text)
        self.assertLess(text.index('[version]$version -lt'), text.index('Send-Site $File'))

    def test_verify_before_network(self):
        for name in ('publish.ps1', 'release.ps1'):
            src = Path(__file__).with_name(name).read_text(encoding='utf-8-sig')
            self.assertIn('verify_android.py', src.split('function Invoke-Site')[0])

    def test_reject_debug_and_wrong_identity(self):
        from verify_android import check
        cert = 'V3.0 Signer: certificate SHA-256 digest: fc70cae5f2b230fa3b7308d277e4fa91b655f2c744b1bd1ddeb034180c8864a2'
        meta = "package: name='com.vampn' versionCode='1010900' versionName='1.1.9'"
        check(cert, meta, '1.1.9')
        for sig, pkg in [(cert, meta+'\napplication-debuggable'), ('', meta),
                         (cert, meta.replace('1010900','1010800')),
                         (cert, meta.replace('com.vampn','other')),
                         (cert, meta.replace('1.1.9','1.1.8')),
                         (cert.replace('fc70','0000'), meta)]:
            with self.assertRaises(ValueError):
                check(sig, pkg, '1.1.9')
