"""Immutable team releases. No OTA credentials, redirects or deletion."""
import base64
import hashlib
import http.client
import os
import re

from transfer import OUTPUTS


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


def deliver(request, version, sha, output):
    if not re.fullmatch(r'[1-9][0-9]{0,3}\.0\.0', version) or not re.fullmatch('[a-f0-9]{40}', sha):
        raise ValueError('invalid release identity')
    checks = {}
    for name in sorted(OUTPUTS[output.name]):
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
