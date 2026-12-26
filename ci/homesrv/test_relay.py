import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import relay


class Relay(unittest.TestCase):
    def test_refuse_wrong_commit_or_untagged_platform(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sha = 'a' * 40
            with patch.object(relay, 'git', side_effect=[sha, 'homesrv-v2.0.0-ios', sha]):
                with self.assertRaises(ValueError):
                    relay.validate(root, '2.0.0', 'android', sha)
            with patch.object(relay, 'git', side_effect=[sha, 'homesrv-v2.0.0-all', sha]):
                with self.assertRaises(ValueError):
                    relay.validate(root, '2.0.0', 'ios', 'b' * 40)
            with patch.object(relay, 'git', side_effect=[sha, 'homesrv-v2.0.0-all', sha]):
                relay.validate(root, '2.0.0', 'ios', sha)

    def test_mixed_commits_stop_delivery(self):
        sha = 'a' * 40
        other = 'b' * 40
        with patch.object(relay, 'git', side_effect=[sha + '\n' + other,
                'homesrv-v2.0.0-ios\nhomesrv-v2.0.0-android', sha, other]):
            with self.assertRaises(ValueError):
                relay.validate(Path('.'), '2.0.0', 'ios', sha)
