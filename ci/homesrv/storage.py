"""Immutable team releases. No OTA credentials, redirects or deletion."""
import base64
import hashlib
import http.client
import os
import re
import stat
import secrets
from pathlib import Path

from transfer import OUTPUTS, outputs

SHARE = Path('/srv/share/v_easy_lo/releases/vampn/master')


def local_share(root=SHARE):
    """Same protocol as WebDAV, with atomic create-only writes on the share."""
    names = set().union(*OUTPUTS.values(), outputs('macos', True))
    allowed = names | {n + '.sha256' for n in names} | {'commit.txt'}
    base = '/releases/vampn/master/'

    def request(method, path, body=None, headers=None):
        if root.resolve(strict=True) != root.absolute():
            raise ValueError('unexpected share location')
        if path == base and method == 'MKCOL':
            return 405, b''
        version, _, name = path[len(base):].partition('/')
        if (not path.startswith(base) or not re.fullmatch(r'[1-9][0-9]{0,3}\.0\.0', version)
                or not (method == 'MKCOL' and not name or method in ('GET', 'PUT') and name in allowed)):
            raise ValueError('invalid share path')
        folder = root / version
        created = False
        if method == 'MKCOL':
            try:
                folder.mkdir(mode=0o755)
                created = True
            except FileExistsError:
                pass
        fd = os.open(folder, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
        try:
            if method == 'MKCOL':
                if created:
                    os.fchmod(fd, 0o755)
                return (201 if created else 405), b''
            if method == 'GET':
                try:
                    src = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
                except FileNotFoundError:
                    return 404, b''
                with os.fdopen(src, 'rb') as f:
                    info = os.fstat(src)
                    if not stat.S_ISREG(info.st_mode) or info.st_size > 2 * 1024**3:
                        raise ValueError('invalid stored file')
                    return 200, f.read()
            if (headers or {}).get('If-None-Match') != '*':
                raise ValueError('conditional write required')
            tmp = '.partial-' + secrets.token_hex(16)
            dest = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=fd)
            try:
                with os.fdopen(dest, 'wb') as f:
                    f.write(body)
                    f.flush()
                    os.fchmod(dest, 0o644)
                    os.fsync(dest)
                try:
                    os.link(tmp, name, src_dir_fd=fd, dst_dir_fd=fd)
                except FileExistsError:
                    return 412, b''
                os.fsync(fd)
                return 201, b''
            finally:
                os.unlink(tmp, dir_fd=fd)
        finally:
            os.close(fd)
    return request


def webdav(credentials):
    if credentials.is_symlink() or credentials.stat().st_mode & 0o077 or credentials.stat().st_uid != os.getuid():
        raise ValueError('WebDAV credentials must be private')
    return authenticated(credentials.read_bytes().rstrip(b'\r\n'))


def authenticated(raw):
    user, _, password = raw.partition(b':')
    if not user or not password or b'\n' in raw or b'\r' in raw:
        raise ValueError('invalid WebDAV credentials')
    auth = 'Basic ' + base64.b64encode(raw).decode('ascii')

    def request(method, path, body=None, headers=None):
        conn = http.client.HTTPSConnection('share.litewms.ru', timeout=180)
        try:
            conn.request(method, path, body, {**(headers or {}), 'Authorization': auth})
            response = conn.getresponse()
            return response.status, response.read()
        finally:
            conn.close()
    return request


def immutable(request, path, data):
    status, saved = request('GET', path)
    if status == 404:
        status, _ = request('PUT', path, data, {'If-None-Match': '*'})
        if status not in (201, 412):
            raise ValueError(f'PUT {path}: {status}')
        status, saved = request('GET', path)
    if status != 200 or saved != data:
        raise ValueError(f'conflict or verification failure: {path} ({status})')


def deliver(request, version, sha, output, *, signing_root=None):
    if not re.fullmatch(r'[1-9][0-9]{0,3}\.0\.0', version) or not re.fullmatch('[a-f0-9]{40}', sha):
        raise ValueError('invalid release identity')
    if output.name == 'android':
        if signing_root is None:
            raise ValueError('trusted Android controller required')
        from android_release import verify
        verify(signing_root, output, version)
    checks = {}
    for name in sorted(outputs(output.name, (output/'vampn.pkg').exists())):
        file = output / name
        if file.is_symlink() or not file.is_file() or not file.stat().st_size:
            raise ValueError('invalid build file')
        digest = hashlib.sha256(file.read_bytes()).hexdigest()
        checks[name] = f'{digest}  {name}\n'.encode()
    if b''.join(checks.values()) != (output / 'SHA256SUMS').read_bytes():
        raise ValueError('local checksum mismatch')
    base = '/releases/vampn/master/'
    folder = base + version + '/'
    for path in (base, folder):
        status, _ = request('MKCOL', path)
        if status not in (201, 405):
            raise ValueError(f'MKCOL {path}: {status}')
    immutable(request, folder + 'commit.txt', (sha + '\n').encode())
    for name, check in checks.items():
        data = (output / name).read_bytes()
        if hashlib.sha256(data).hexdigest().encode() != check[:64]:
            raise ValueError('file changed before delivery')
        immutable(request, folder + name, data)
        immutable(request, folder + name + '.sha256', check)
