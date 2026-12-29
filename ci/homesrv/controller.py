"""Poll only master and explicit homesrv tags. Never execute repository code here."""
import argparse
import fcntl
import hashlib
import http.client
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile
import time
import syslog
import zipfile
import circle
import github_ios
import ios_drop
import android_release
from ios_share import receive_ios
from guard import validate_outputs

from transfer import unpack
from storage import deliver, webdav, local_share, SHARE

REMOTE = 'git@github.com:ahilespelid/vampn.git'
SOURCES = {
    'android': 'mobile/android/app/build.gradle',
    'ios': 'mobile/ios/Podfile',
    'macos': 'desktop/installer/macos/build-pkg.sh',
    'windows': 'desktop/installer/windows/vampn.iss',
}


def parse_tag(tag):
    match = re.fullmatch(r'homesrv-v([1-9][0-9]{0,3}\.0\.0)-([a-z-]+)', tag)
    if not match:
        return None
    labels = tuple(SOURCES) if match[2] == 'all' else tuple(match[2].split('-'))
    if len(set(labels)) != len(labels) or not set(labels) <= SOURCES.keys():
        return None
    return match[1], labels


def git(repo, *args):
    return subprocess.check_output(['git', '-C', repo, *args], text=True, timeout=300).strip()


def worker_command(repo, platform, version):
    root = repo.parent.parent
    if platform in ('android', 'windows', 'macos') and (root / 'keys' / (platform + '.local')).is_file():
        return ['/bin/sh', str(root / 'bin' / (platform + '.sh')), version]
    return ['ssh', '-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes',
            '-oConnectTimeout=15', 'vampn-' + platform,
            'python3 vampn-ci/worker.py', platform, version]


def source_paths(repo, sha, platform):
    if platform in ('android', 'ios'):
        return ['mobile']
    paths = ['desktop']
    intro = 'server/backend/public/vampn/intro.html'
    if git(repo, 'ls-tree', '--name-only', sha, '--', intro):
        paths.append(intro)
    if git(repo, 'ls-tree', '--name-only', sha, '--', 'desktop/ui/package.json'):
        paths.append('mobile')
    return paths


def dispatch(repo, sha, version, platform, output, command=worker_command):
    # SSH aliases are local configuration, never supplied by a tag.
    with tempfile.TemporaryFile() as source, tempfile.TemporaryFile() as result:
        subprocess.run(['git', '-C', repo, 'archive', '--format=zip', sha, *source_paths(repo, sha, platform)],
                       stdout=source, check=True, timeout=120)
        source.seek(0)
        with tempfile.TemporaryFile(dir=output.parent) as errors:
            try:
                subprocess.run(
                    command(repo, platform, version),
                    stderr=errors,
                    stdin=source,
                    stdout=result,
                    check=True,
                    timeout=7200,
                )
            except subprocess.SubprocessError:
                folder = repo.parent / "releases" / version
                errors.seek(max(0, errors.tell() - 262144))
                with tempfile.NamedTemporaryFile(dir=folder, delete=False) as log:
                    log.write(errors.read(262144))
                Path(log.name).replace(folder / (platform + ".worker-error.log"))
                raise
            finally:
                errors.seek(0)
                while chunk := errors.read(65536):
                    sys.stderr.write(chunk.decode(errors="replace"))
        result.seek(0)
        unpack(result, output, platform)
        if platform == 'android':
            validate_outputs(output, platform, version)
            android_release.sign(repo.parent.parent, output, version)


def report(state, ok, notify):
    status = state / 'alerts'
    issues = [] if ok else ['check failed']
    for folder in sorted((state / 'releases').glob('*')):
        if not re.fullmatch(r'[1-9][0-9]{0,3}\.0\.0', folder.name):
            continue
        for platform in SOURCES:
            for suffix in ('.pending', '.failed', '.delay'):
                if (folder / (platform + suffix)).exists():
                    issues.append(folder.name + '/' + platform + suffix)
            if (folder / platform).is_dir() and not (folder / (platform + '.delivered')).exists():
                issues.append(folder.name + '/' + platform + ' awaiting delivery')
    text = '\n'.join(issues)
    if text != (status.read_text() if status.exists() else ''):
        notify(text.replace('\n', '; ') or 'recovered')
        tmp = state / 'alerts.tmp'
        tmp.write_text(text)
        tmp.replace(status)


def scan(remote, state, build, preview=False, workers=None, request=None, approve=None, cloud=None,
         backoff=False, validate=None):
    state.mkdir(parents=True, exist_ok=True)
    with (state / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        repo = state / 'source.git'
        if not repo.exists():
            subprocess.run(['git', 'init', '--bare', '-q', repo], check=True)
        git(repo, 'fetch', '--atomic', '--quiet', '--no-tags', '--prune', remote,
            '+refs/heads/master:refs/heads/master', '+refs/tags/homesrv-v*:refs/tags/homesrv-v*')
        history = set(git(repo, 'rev-list', '--first-parent', 'refs/heads/master').splitlines())
        tags = git(repo, 'tag', '--list', 'homesrv-v*').splitlines()
        print('master', git(repo, 'rev-parse', 'refs/heads/master'), 'tags', len(tags))
        releases = {}
        duplicate_ios = set()
        ok = True
        for tag in tags:
            parsed = parse_tag(tag)
            if not parsed:
                continue
            try:
                sha = git(repo, 'rev-parse', '--verify', '--quiet', 'refs/tags/' + tag + '^{commit}')
            except subprocess.CalledProcessError:
                print('invalid commit tag:', tag, file=sys.stderr)
                ok = False
                continue
            if sha not in history:
                print('skip outside master:', tag)
                continue
            version, platforms = parsed
            selected = releases.setdefault(version, {}).setdefault(sha, {})
            for platform in platforms:
                if platform == 'ios' and platform in selected:
                    duplicate_ios.add(version)
                selected.setdefault(platform, tag)
        # Pins survive tag deletion. Keep pending platforms and delivery retries eligible.
        recorded = (state / 'releases').glob('*/commit')
        highest = max((int(p.parent.name.split('.')[0]) for p in recorded
                       if re.fullmatch(r'[1-9][0-9]{0,3}\.0\.0', p.parent.name)), default=0)
        for version in sorted(releases, key=lambda v: int(v.split('.')[0])):
            targets = releases[version]
            folder = state / 'releases' / version
            pin = folder / 'commit'
            if not pin.exists() and int(version.split('.')[0]) <= highest:
                print('skip unregistered older major:', version)
                continue
            if len(targets) != 1 or (pin.exists() and pin.read_text().strip() not in targets):
                print('conflicting commits for', version, file=sys.stderr)
                ok = False
                continue
            sha, selected = next(iter(targets.items()))
            if not preview and not pin.exists():
                folder.mkdir(parents=True, exist_ok=True)
                pin.write_text(sha + '\n')
            for platform, path in SOURCES.items():
                output = folder / platform
                if platform not in selected:
                    continue
                if (platform == 'ios' and version in duplicate_ios
                        and any((state.parent / 'keys' / k).is_file() for k in ('ios.actions', 'ios.drop'))):
                    print('ambiguous iOS tags:', version, file=sys.stderr)
                    ok = False
                    continue
                pending = folder / (platform + '.pending')
                if output.exists():
                    sent = folder / (platform + '.delivered')
                    if preview or sent.exists():
                        continue
                    if request is None:
                        print('waiting for storage:', output)
                        continue
                    delay = folder / (platform + '.delay')
                    count = 0
                    try:
                        if backoff and delay.exists():
                            count, due = map(int, delay.read_text().split())
                            if time.time() < due:
                                print('delivery deferred until', due, platform)
                                ok = False
                                continue
                        if validate:
                            validate(output, platform, version)
                        deliver(request, version, sha, output, signing_root=state.parent)
                        sent.write_text(sha + '\n')
                        delay.unlink(missing_ok=True)
                    except (OSError, ValueError, http.client.HTTPException, subprocess.SubprocessError) as error:
                        if backoff:
                            wait = (300, 900, 3600, 21600)[min(count, 3)]
                            tmp = delay.with_suffix('.delay.tmp')
                            tmp.write_text(f'{count + 1} {int(time.time()) + wait}\n')
                            tmp.replace(delay)
                        print('delivery:', platform, error, file=sys.stderr)
                        ok = False
                    continue
                print(version, sha, platform, flush=True)
                if not git(repo, 'ls-tree', '--name-only', sha, '--', path):
                    print('missing in tagged master:', path, file=sys.stderr)
                    ok = False
                    continue
                failed = folder / (platform + '.failed')
                retry = folder / (platform + '.retry')
                if failed.exists() and (preview or not retry.is_file() or retry.is_symlink()
                                        or retry.read_bytes() != sha.encode()):
                    print('manual retry required:', failed, file=sys.stderr)
                    ok = False
                    continue
                if preview:
                    continue
                shared_ios = platform == 'ios' and (state.parent / 'keys/ios.share').is_file()
                actions_ios = platform == 'ios' and (state.parent / 'keys/ios.actions').is_file()
                drop_ios = platform == 'ios' and (state.parent / 'keys/ios.drop').is_file()
                if ((workers is not None and platform not in workers and not shared_ios and not actions_ios and not drop_ios)
                        or (approve is not None and not approve(version, sha, platform))):
                    if not pending.exists():
                        pending.write_text(sha + '\n')
                    print('waiting for worker:', platform)
                    continue
                pending.unlink(missing_ok=True)
                retry.unlink(missing_ok=True)
                try:
                    with tempfile.TemporaryDirectory(dir=folder) as tmp:
                        stage = Path(tmp) / 'files'
                        stage.mkdir()
                        local_mac = platform == 'macos' and (state.parent / 'keys/macos.local').is_file()
                        if sum((actions_ios, shared_ios, drop_ios)) > 1:
                            raise ValueError('choose only one iOS importer')
                        if drop_ios:
                            if not ios_drop.receive(state.parent, selected[platform], sha, version, stage):
                                pending.write_text(sha + '\n')
                                failed.unlink(missing_ok=True)
                                print('waiting for SSH iOS:', version)
                                continue
                        elif actions_ios:
                            try:
                                received = github_ios.receive(state.parent / 'keys', selected[platform],
                                                              sha, version, stage)
                            except (TimeoutError, ConnectionError, http.client.HTTPException):
                                print('temporary GitHub failure; retry on next check', file=sys.stderr)
                                received = False
                                ok = False
                            if not received:
                                pending.write_text(sha + '\n')
                                failed.unlink(missing_ok=True)
                                print('waiting for GitHub iOS:', version)
                                continue
                        elif shared_ios:
                            if not receive_ios(local_share(SHARE), version, sha, stage):
                                pending.write_text(sha + '\n')
                                failed.unlink(missing_ok=True)
                                print('waiting for verified IPA on share:', version)
                                continue
                        elif cloud and platform in ('ios', 'macos') and not local_mac:
                            if not git(repo, 'ls-tree', '--name-only', sha, '--', 'ci/homesrv/circle.yml'):
                                raise ValueError('missing CircleCI config in tagged master')
                            cloud.build(folder, selected[platform], sha, version, platform, stage)
                        else:
                            failed.write_text('Worker interrupted or still running: ' + sha + '\n')
                            build(repo, sha, version, platform, stage)
                        if validate:
                            validate(stage, platform, version)
                        files = sorted(stage.iterdir())
                        if not files or any(not f.is_file() or not f.stat().st_size for f in files):
                            raise ValueError('missing build output')
                        with (stage / 'SHA256SUMS').open('x') as sums:
                            for file in files:
                                digest = hashlib.sha256()
                                with file.open('rb') as binary:
                                    for chunk in iter(lambda: binary.read(1048576), b''):
                                        digest.update(chunk)
                                print(digest.hexdigest(), file.name, sep='  ', file=sums)
                        stage.rename(output)
                        failed.unlink(missing_ok=True)
                        if shared_ios:
                            (folder / 'ios.delivered').write_text(sha + '\n')
                            print('verified shared IPA:', output)
                            continue
                        print('saved locally; delivery on next check:', output)
                except circle.Pending:
                    failed.unlink(missing_ok=True)
                    pending.write_text(sha + '\n')
                    print('waiting for CircleCI:', platform)
                except (OSError, ValueError, subprocess.SubprocessError, http.client.HTTPException,
                        zipfile.BadZipFile, KeyError, TypeError) as error:
                    failed.write_text(str(error) + '\n')
                    print(platform, error, file=sys.stderr)
                    ok = False
        return ok


def executors(keys, preview):
    workers = {name for name in SOURCES if (keys / (name + '.enabled')).is_file()}
    if (keys / 'macos.local-only').is_file() and not (keys / 'macos.local').is_file():
        workers.discard('macos')
    cloud = None
    config = keys / 'circle.json'
    if not preview and config.exists() and workers.intersection({'ios', 'macos'}):
        try:
            cloud = circle.load(config)
        except (OSError, ValueError, KeyError, TypeError):
            print('invalid CircleCI config; Apple workers paused', file=sys.stderr)
            workers.discard('ios')
            if not (keys / 'macos.local').is_file():
                workers.discard('macos')
    return workers, cloud


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--state', type=Path, required=True)
    parser.add_argument('--preview', action='store_true')
    args = parser.parse_args()
    os.umask(0o077)
    ssh = ['ssh', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oConnectTimeout=15']
    keys = args.state.resolve().parent / 'keys'
    if (keys / 'github').exists():
        ssh.extend(['-oIdentitiesOnly=yes', '-oIdentityAgent=none', '-i', str(keys / 'github'),
                    '-oUserKnownHostsFile=' + str(keys / 'known_hosts')])
    os.environ['GIT_SSH_COMMAND'] = shlex.join(ssh)
    workers, cloud = executors(keys, args.preview)
    credentials = keys / 'webdav'
    request = None
    if not args.preview:
        if (keys / 'share.local').is_file():
            if os.access(SHARE, os.W_OK | os.X_OK):
                request = local_share()
        elif credentials.exists():
            request = webdav(credentials)
    def verify(folder, platform, version):
        validate_outputs(folder, platform, version, local_mac=(keys / 'macos.local').is_file())

    ok = False
    try:
        ok = scan(REMOTE, args.state.resolve(), dispatch, args.preview, workers, request,
                  cloud=cloud, backoff=True, validate=verify)
    finally:
        if not args.preview and args.state.is_dir():
            syslog.openlog('vampn-build')
            report(args.state, ok, lambda text: syslog.syslog(syslog.LOG_WARNING, text))
    sys.exit(0 if ok else 1)
