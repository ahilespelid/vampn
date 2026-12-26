"""Relay team builds while logged in. Never persist WebDAV credentials."""
import fcntl
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import http.client

from controller import REMOTE, SOURCES, git, parse_tag
from relay import download
from storage import authenticated, deliver


def send(base, folder, version, platform, sha, credentials):
    with tempfile.TemporaryDirectory() as tmp:
        source = folder
        if platform in ('android', 'windows'):
            source = Path(tmp)
            download(base, source, version, platform, session=base / 'ssh/control')
        if (source / 'commit').read_text().strip() != sha:
            raise ValueError('commit mismatch')
        deliver(credentials(), version, sha, source / platform)
        (folder / (platform + '.delivered')).write_text(sha + '\n')
        print('verified', version, sha, platform)


def sync(base, repo, credentials):
    history = set(git(repo, 'rev-list', '--first-parent', 'refs/heads/master').splitlines())
    releases = {}
    for tag in git(repo, 'tag', '--list', 'homesrv-v*').splitlines():
        parsed = parse_tag(tag)
        if not parsed:
            continue
        version, platforms = parsed
        sha = git(repo, 'rev-parse', '--verify', 'refs/tags/' + tag + '^{commit}')
        if sha in history:
            releases.setdefault(version, {}).setdefault(sha, set()).update(platforms)
    for version, targets in releases.items():
        folder = base / 'state/releases' / version
        pin = folder / 'commit'
        if len(targets) != 1 or not pin.is_file():
            continue
        sha, platforms = next(iter(targets.items()))
        if not re.fullmatch('[a-f0-9]{40}', sha) or pin.read_text().strip() != sha:
            continue
        for platform in sorted(platforms):
            if (folder / (platform + '.delivered')).exists():
                continue
            if platform in ('android', 'windows') and not git(
                    repo, 'ls-tree', '--name-only', sha, '--', SOURCES[platform]):
                continue
            if platform in ('ios', 'macos') and not (folder / platform / 'SHA256SUMS').exists():
                continue
            try:
                send(base, folder, version, platform, sha, credentials)
            except (OSError, ValueError, subprocess.SubprocessError, http.client.HTTPException) as exc:
                print('pending', version, platform, type(exc).__name__)


class Session:
    def __init__(self):
        self.request = None
        self.retry = 0

    def __call__(self):
        if self.request is None:
            if time.monotonic() < self.retry:
                raise ValueError('postponed')
            self.retry = time.monotonic() + 3600
            script = ('return text returned of (display dialog "Пароль WebDAV github для доставки '
                      'отмеченных выпусков в share.litewms.ru/releases/vampn/master/. '
                      'Хранится в памяти до выхода из сеанса." default answer "" with hidden answer '
                      'buttons {"Отложить","Загрузить"} cancel button "Отложить" '
                      'default button "Загрузить" with title "vampn")')
            answer = subprocess.run(['/usr/bin/osascript', '-e', script], capture_output=True, timeout=300)
            if answer.returncode:
                raise ValueError('postponed')
            self.request = authenticated(b'github:' + answer.stdout.rstrip(b'\r\n'))
        return self.call

    def call(self, *args):
        status, data = self.request(*args)
        if status in (401, 403):
            self.request = None
            self.retry = time.monotonic() + 3600
        return status, data


def main():
    os.umask(0o077)
    base = Path.home() / 'Library/Application Support/vampn-build'
    (base / 'ssh').mkdir(mode=0o700, exist_ok=True)
    os.environ.update(GIT_SSH_COMMAND='ssh -oBatchMode=yes -oStrictHostKeyChecking=yes -oConnectTimeout=15',
                      SSH_ASKPASS=str(base / 'bin/ask-ssh.sh'), SSH_ASKPASS_REQUIRE='force')
    repo = base / 'delivery.git'
    with (base / 'delivery.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if not repo.exists():
            subprocess.run(['git', 'init', '--bare', '-q', repo], check=True)
        credentials = Session()
        while True:
            try:
                git(repo, 'fetch', '--atomic', '--quiet', '--no-tags', '--prune', REMOTE,
                    '+refs/heads/master:refs/heads/master', '+refs/tags/homesrv-v*:refs/tags/homesrv-v*')
                sync(base, repo, credentials)
                print(time.ctime(), 'checked', git(repo, 'rev-parse', 'refs/heads/master'))
            except (OSError, subprocess.SubprocessError) as exc:
                print(time.ctime(), 'retry', type(exc).__name__)
            time.sleep(900)


if __name__ == '__main__':
    main()
