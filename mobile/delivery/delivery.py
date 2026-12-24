"""Publish verified builds to the dedicated vampn WebDAV paths, without redirects."""
import base64
import hashlib
import http.client
import json
import os
import re
import sys
from pathlib import Path


def dav(method, path, body=None, headers=None):
    user, password = os.environ['DAV_USER'], os.environ['DAV_PASSWORD']
    if not user or not password:
        raise RuntimeError('Missing WebDAV credentials')
    options = dict(headers or {})
    if method == 'PUBLIC':
        method = 'GET'
        options['Cache-Control'] = 'no-cache'
    else:
        auth = base64.b64encode(f'{user}:{password}'.encode()).decode()
        options['Authorization'] = 'Basic ' + auth
    conn = http.client.HTTPSConnection('share.litewms.ru', timeout=180)
    try:
        conn.request(method, '/' + path, body, options)
        response = conn.getresponse()
        return response.status, {k.lower(): v for k, v in response.getheaders()}, response.read()
    finally:
        conn.close()


def require(status, allowed, path):
    if status not in allowed:
        raise RuntimeError(f'WebDAV {path}: HTTP {status}')


def immutable(request, path, data):
    status, _, saved = request('GET', path)
    if status == 404:
        status, _, _ = request('PUT', path, data, {'If-None-Match': '*'})
        require(status, (201, 412), path)
        status, _, saved = request('GET', path)
    require(status, (200,), path)
    if saved != data:
        raise RuntimeError(f'Content mismatch: {path}')


def stage(request, number, apk, ipa):
    directory = 'releases/'
    for part in ('vampn', 'v_ease_lo', str(number)):
        directory += part + '/'
        require(request('MKCOL', directory)[0], (201, 405), directory)
    files = {'vampn.apk': apk, 'vampn-unsigned.ipa': ipa}
    for name, data in files.items():
        if data is None:
            continue
        immutable(request, directory + name, data)
        check = f'{hashlib.sha256(data).hexdigest()}  {name}\n'
        immutable(request, directory + name + '.sha256', check.encode())


def publish(request, number, apk):
    directory = 'vampn-ota/v_ease_lo/'
    latest = directory + 'latest.json'
    status, headers, body = request('GET', latest)
    require(status, (200, 404), latest)
    condition = {'If-None-Match': '*'}
    if status == 200:
        match = re.fullmatch(r'0\.1\.([1-9]\d{0,7})-veaselo', json.loads(body)['version'])
        if not match or int(match[1]) >= number or not headers.get('etag'):
            raise RuntimeError('Missing ETag or non-increasing version')
        condition = {'If-Match': headers['etag']}
    path = f'{directory}{number}.apk'
    immutable(request, path, apk)
    status, _, saved = request('PUBLIC', path)
    if status != 200 or saved != apk:
        raise RuntimeError('APK unavailable to devices')
    data = json.dumps({'version': f'0.1.{number}-veaselo', 'size': len(apk),
                       'sha256': hashlib.sha256(apk).hexdigest()}).encode()
    status, _, _ = request('PUT', latest, data, {**condition, 'Content-Type': 'application/json'})
    require(status, (200, 201, 204), latest)
    status, _, saved = request('PUBLIC', latest)
    if status != 200 or saved != data:
        raise RuntimeError('Manifest verification failed')


if __name__ == '__main__':
    number = int(os.environ['GITHUB_RUN_NUMBER'])
    if not 0 < number < 100000000 or os.environ['GITHUB_REF'] != 'refs/heads/v_ease_lo':
        raise RuntimeError('Invalid branch or build number')
    if sys.argv[1:] == ['android']:
        stage(dav, number, Path('signed/vampn.apk').read_bytes(), None)
    elif sys.argv[1:] == ['ios']:
        stage(dav, number, None, Path('ios/vampn-release.ipa').read_bytes())
    elif sys.argv[1:] == ['publish'] and os.environ.get('APPROVED_SHA') == os.environ['GITHUB_SHA']:
        publish(dav, number, Path('signed/vampn.apk').read_bytes())
    else:
        raise RuntimeError('Missing release approval')
