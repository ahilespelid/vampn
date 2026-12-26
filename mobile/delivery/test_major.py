import unittest
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from major import is_major_release


class MajorReleaseTest(unittest.TestCase):
    def test_rollback_and_deletion_cannot_rebuild_an_old_major(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            marker = root / 'mobile/delivery/major.version'
            marker.parent.mkdir(parents=True)
            script = Path(__file__).with_name('major.py').resolve()

            def git(*args):
                return subprocess.check_output(['git', '-c', 'user.name=Test', '-c',
                                                'user.email=test@example.org', *args], cwd=root, text=True).strip()

            git('init', '-q')
            git('commit', '-qm', 'initial', '--allow-empty')
            for value, expected in [('2.0.0', 'true'), ('1.0.0', 'false'), ('2.0.0', 'false'),
                                    (None, 'false'), ('2.0.0', 'false'), ('3.0.0', 'true')]:
                before = git('rev-parse', 'HEAD')
                if value:
                    marker.write_text(value)
                else:
                    marker.unlink()
                git('add', '--', str(marker))
                git('commit', '-qm', 'change version')
                output = root / 'output'
                output.write_text('')
                subprocess.run([sys.executable, script], cwd=root, check=True, capture_output=True,
                               env=dict(os.environ, BEFORE=before, RUNNER_TEMP=folder, GITHUB_OUTPUT=str(output)))
                self.assertEqual(output.read_text(), f'build={expected}\n')

    def test_only_a_higher_major_starts_a_build(self):
        with TemporaryDirectory() as folder:
            previous = Path(folder) / 'before'
            current = Path(folder) / 'after'
            self.assertFalse(is_major_release(previous, current))
            current.write_text('1.0.0\n')
            self.assertTrue(is_major_release(previous, current))
            previous.write_text('2.0.0\n')
            for value in ('1.0.0', '2.0.0', '3.0.1', '3.1.0', '3.0.0-beta',
                          '0.0.0', '03.0.0', '[major]', '3.0.0\n4.0.0', ''):
                with self.subTest(value=value):
                    current.write_text(value)
                    self.assertFalse(is_major_release(previous, current))
            current.write_text('10.0.0\n')
            self.assertTrue(is_major_release(previous, current))
            current.unlink()
            self.assertFalse(is_major_release(previous, current))

    def test_minor_version_does_not_invalidate_next_major(self):
        with TemporaryDirectory() as folder:
            previous = Path(folder) / 'before'
            current = Path(folder) / 'after'
            previous.write_text('2.4.3')
            current.write_text('2.0.0')
            self.assertFalse(is_major_release(previous, current))
            current.write_text('3.0.0')
            self.assertTrue(is_major_release(previous, current))
            previous.write_text('invalid')
            self.assertFalse(is_major_release(previous, current))
