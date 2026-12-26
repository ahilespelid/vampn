"""Manual Mac delivery. The shared password stays in this process only."""
import argparse
import getpass
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

from controller import REMOTE, git, parse_tag
from storage import authenticated, deliver
from transfer import OUTPUTS, unpack


def validate(repo, version, platform, sha):
    history = set(git(repo, 'rev-list', '--first-parent', 'refs/heads/master').splitlines())
    targets = {}
    for tag in git(repo, 'tag', '--list', 'homesrv-v' + version + '-*').splitlines():
        parsed = parse_tag(tag)
        if parsed and parsed[0] == version:
            commit = git(repo, 'rev-parse', '--verify', 'refs/tags/' + tag + '^{commit}')
            if commit in history:
                targets.setdefault(commit, set()).update(parsed[1])
    if set(targets) != {sha} or platform not in targets[sha]:
        raise ValueError('release does not match current master tags')


def download(base, folder, version, platform, *, session=None):
    names = sorted(OUTPUTS[platform]) + ['SHA256SUMS']
    options = []
    if session:
        options = ['-oControlMaster=auto', '-oControlPersist=1800', '-S', str(session),
                   '-oNumberOfPasswordPrompts=1', '-oConnectTimeout=15']
    cmd = ['ssh', '-F', '/dev/null', *options, '-oStrictHostKeyChecking=yes',
           '-oUserKnownHostsFile=' + str(base / 'known_hosts'), '-p', '777',
           'v_easy_lo@195.170.195.92']
    # Only fixed filenames and a validated numeric version reach the remote shell.
    command = (f'cd ~/.local/share/vampn-build/state/releases/{version} && '
               f'test -f {platform}/SHA256SUMS && '
               'python3 -c \'import sys,zipfile; z=zipfile.ZipFile(sys.stdout.buffer,"w"); '
               '[z.write(f) for f in sys.argv[1:]]; z.close()\' commit ' +
               ' '.join(platform + '/' + name for name in names))
    with tempfile.TemporaryFile() as f:
        subprocess.run(cmd + [command], stdout=f, check=True, timeout=600)
        with zipfile.ZipFile(f) as z:
            if set(z.namelist()) != {'commit', *(platform + '/' + n for n in names)}:
                raise ValueError('unexpected server files')
        unpack(f, folder)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('version')
    parser.add_argument('platform', choices=OUTPUTS)
    parser.add_argument('--upload', action='store_true')
    args = parser.parse_args()
    version, platform = args.version, args.platform
    if not re.fullmatch(r'[1-9][0-9]{0,3}\.0\.0', version):
        parser.error('expected major version N.0.0')
    os.umask(0o077)
    base = Path.home() / 'Library/Application Support/vampn-build'
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / 'source.git'
        subprocess.run(['git', 'init', '--bare', '-q', repo], check=True)
        git(repo, 'fetch', '--atomic', '--quiet', '--no-tags', REMOTE,
            'refs/heads/master:refs/heads/master', '+refs/tags/homesrv-v*:refs/tags/homesrv-v*')
        folder = base / 'state/releases' / version
        if platform in ('android', 'windows'):
            folder = Path(tmp) / 'download'
            folder.mkdir()
            download(base, folder, version, platform)
        sha = (folder / 'commit').read_text().strip()
        validate(repo, version, platform, sha)
        output = folder / platform
        print(version, sha, platform, sorted(OUTPUTS[platform]))
        if args.upload:
            request = authenticated(b'github:' + getpass.getpass('WebDAV github: ').encode())
            deliver(request, version, sha, output)
            print('Verified /releases/vampn/master/' + version + '/')
