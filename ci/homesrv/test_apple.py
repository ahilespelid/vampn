import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import controller


class Apple(unittest.TestCase):
    def test_only_confirmed_apple_tasks_run_locally(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            state = root / 'state'
            sha = 'a' * 40
            calls = []

            def git(repo, command, *args):
                if command == 'tag':
                    return 'homesrv-v2.0.0-all'
                return sha

            def build(repo, commit, version, platform, output):
                calls.append(platform)
                (output / 'artifact').write_bytes(b'test')

            with patch.object(controller, 'git', git):
                for allowed in (False, True, True):
                    self.assertTrue(controller.scan('local', state, build, workers={'ios', 'macos'},
                        approve=lambda v, s, p: allowed and v == '2.0.0' and s == sha and p == 'ios'))
                    self.assertEqual(calls, ['ios'] if allowed else [])
            self.assertTrue((state / 'releases/2.0.0/macos.pending').exists())
            self.assertFalse((state / 'releases/2.0.0/ios.pending').exists())
