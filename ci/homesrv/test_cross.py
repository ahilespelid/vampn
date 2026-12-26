import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import controller
import worker


class Cross(unittest.TestCase):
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
