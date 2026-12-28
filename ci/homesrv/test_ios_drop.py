import tempfile
import unittest
from pathlib import Path


class Drop(unittest.TestCase):
    def test_identity(self):
        import controller
        self.assertTrue(hasattr(controller, 'ios_drop'))
        from ios_drop import identify
        ref = 'refs/tags/homesrv-v2.0.0-ios'
        claims = dict(repository='ahilespelid/vampn', repository_id='1467667071',
                      workflow_ref='ahilespelid/vampn/.github/workflows/ios.yml@' + ref,
                      event_name='push', ref=ref, sha='a'*40, workflow_sha='a'*40,
                      iss='https://token.actions.githubusercontent.com',
                      aud='vampn-'+'b'*64, exp=1200, nbf=990, iat=1000)
        self.assertEqual(identify(claims, 1010), ('homesrv-v2.0.0-ios', 'a'*40, 'b'*64))
        for field, value in dict(event_name='workflow_dispatch', repository_id='1',
                                 workflow_sha='f'*40, exp=1001, nbf=1011, aud='other',
                                 workflow_ref='other', ref='refs/heads/master').items():
            with self.assertRaises(ValueError):
                identify({**claims, field:value}, 1010)

    def test_no_overwrite(self):
        import controller
        self.assertTrue(hasattr(controller, 'ios_drop'))
        from ios_drop import store
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'test'
            store(path, b'first')
            store(path, b'first')
            with self.assertRaises(ValueError):
                store(path, b'other')
            self.assertEqual(path.read_bytes(), b'first')
