import io
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

import controller
import worker


class Design(unittest.TestCase):
    def test_desktop_archive_keeps_matching_screens_and_only_public_intro(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def git(*args):
                return subprocess.check_output(['git', '-c', 'user.name=CI', '-c',
                    'user.email=ci@example.org', *args], cwd=root, text=True).strip()
            git('init', '-q', '-b', 'master')
            for name in ['desktop/ui/package.json', 'mobile/App.tsx',
                         'server/backend/public/vampn/intro.html', 'server/private.txt']:
                file = root / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text('tagged')
            git('add', '.')
            git('commit', '-qm', 'screens')
            sha = git('rev-parse', 'HEAD')
            (root / 'mobile/App.tsx').write_text('later')
            for platform in ('windows', 'macos', 'ios', 'android'):
                data = io.BytesIO(subprocess.check_output(['git', 'archive', '--format=zip', sha,
                    *controller.source_paths(root, sha, platform)], cwd=root))
                with zipfile.ZipFile(data) as archive:
                    self.assertEqual(archive.read('mobile/App.tsx'), b'tagged')
                    self.assertNotIn('server/private.txt', archive.namelist())
                    self.assertEqual('server/backend/public/vampn/intro.html' in archive.namelist(),
                                     platform in ('windows', 'macos'))

    def test_publish_requires_exact_screen_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            page = root / 'screens.html'
            page.write_bytes(b'new design')
            with self.assertRaises(ValueError):
                worker.check_screens(page, root)
            (root / 'Ui').mkdir()
            target = root / 'Ui/index.html'
            target.write_bytes(b'old design')
            with self.assertRaises(ValueError):
                worker.check_screens(page, root)
            target.write_bytes(page.read_bytes())
            worker.check_screens(page, root)

    def test_missing_ui_sources_cannot_silently_select_old_window(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp) / 'desktop/src/Vampn.App'
            app.mkdir(parents=True)
            project = app / 'Vampn.App.csproj'
            project.write_text('<Content Include="Ui\\index.html"/>')
            with self.assertRaises(ValueError):
                worker.build_screens(Path(tmp))
            project.write_text('<Project/>')
            self.assertIsNone(worker.build_screens(Path(tmp)))
