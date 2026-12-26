"""Opt-in CircleCI Apple builds. One POST per pinned version and platform."""
import http.client
import io
import json
import os
import re
import tempfile
import urllib.parse
import zipfile
from pathlib import Path

from transfer import OUTPUTS, unpack

UUID = r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'


class Pending(Exception):
    """Return control to cron until the next scan."""


def api(token, path, payload=None):
    conn = http.client.HTTPSConnection('circleci.com', timeout=30)
    try:
        conn.request('POST' if payload else 'GET', '/api/v2/' + path,
                     json.dumps(payload) if payload else None,
                     {'Circle-Token': token, 'Content-Type': 'application/json', 'Accept': 'application/json'})
        response = conn.getresponse()
        if response.status != (201 if payload else 200):
            if not payload and (response.status == 429 or response.status >= 500):
                raise Pending()
            raise ValueError(f'CircleCI HTTP {response.status}')
        return json.loads(response.read(2 * 1024**2))
    finally:
        conn.close()


def artifact(url, token):
    # Never forward the API token across a redirect to object storage.
    for hop in range(4):
        parsed = urllib.parse.urlsplit(url)
        host = parsed.hostname or ''
        trusted = host == 'circleci.com' or host.endswith('.circle-artifacts.com')
        if (parsed.scheme != 'https' or parsed.netloc != host
                or not (trusted or hop and host.endswith('.amazonaws.com'))):
            raise ValueError('untrusted artifact URL')
        conn = http.client.HTTPSConnection(host, timeout=180)
        try:
            path = urllib.parse.urlunsplit(('', '', parsed.path, parsed.query, ''))
            conn.request('GET', path, headers={'Circle-Token': token} if trusted and not hop else {})
            res = conn.getresponse()
            if res.status in (301, 302, 303, 307, 308) and res.getheader('Location'):
                url = urllib.parse.urljoin(url, res.getheader('Location'))
                continue
            if res.status != 200:
                raise ValueError(f'artifact HTTP {res.status}')
            data = res.read(512 * 1024**2 + 1)
            if len(data) > 512 * 1024**2:
                raise ValueError('artifact too large')
            return data
        finally:
            conn.close()
    raise ValueError('too many redirects')


def load(path):
    if path.is_symlink() or path.stat().st_uid != os.getuid() or path.stat().st_mode & 0o077:
        raise ValueError('private CircleCI configuration required')
    conf = json.loads(path.read_text())
    token = conf['token']
    if not isinstance(token, str) or not re.fullmatch('[!-~]+', token) or conf.get('free_only_confirmed') is not True:
        raise ValueError('confirm a free account with paid usage disabled')
    return Cloud(conf['project'], conf['definition_id'],
                 lambda *args: api(token, *args), lambda url: artifact(url, token))


def single(data, key, value):
    matches = [item for item in data['items'] if item[key] == value]
    if not data['items']:
        raise Pending()
    if len(matches) != 1 or data.get('next_page_token'):
        raise ValueError('unexpected CircleCI response')
    return matches[0]


class Cloud:
    def __init__(self, project, definition, request, download):
        if not re.fullmatch(r'circleci/[\w-]+/[\w-]+', project) or not re.fullmatch(UUID, definition):
            raise ValueError('expected GitHub App project slug and pipeline definition UUID')
        self.project, self.definition = project, definition
        self.request, self.download = request, download

    def build(self, folder, tag, sha, version, platform, output):
        if platform not in ('ios', 'macos'):
            raise ValueError('Apple only')
        record = folder / (platform + '.circle.json')
        identity = [self.project, self.definition, sha, version, platform]
        if not record.exists():
            # A timeout after sending POST may still create a billable build.
            with record.open('x') as f:
                json.dump({'identity': identity, 'tag': tag}, f)
                f.flush()
                os.fsync(f.fileno())
            result = self.request(f'project/{self.project}/pipeline/run', {
                'definition_id': self.definition, 'config': {'tag': tag}, 'checkout': {'tag': tag},
                'parameters': {'target': platform, 'expected_sha': sha, 'release_version': version}})
            tmp = record.with_suffix('.tmp')
            tmp.write_text(json.dumps({'identity': identity, 'tag': tag, 'id': result['id']}))
            tmp.replace(record)
            raise Pending()
        saved = json.loads(record.read_text())
        pipeline = saved.get('id', '')
        if saved['identity'] != identity or not re.fullmatch(UUID, pipeline):
            raise ValueError('review saved CircleCI request before retry')
        try:
            self.collect(pipeline, saved['tag'], sha, platform, output)
        except (OSError, http.client.HTTPException) as exc:
            raise Pending() from exc

    def collect(self, pipeline, tag, sha, platform, output):
        info = self.request('pipeline/' + pipeline)
        if info['id'] != pipeline or info['project_slug'] != self.project or info['state'] == 'errored':
            raise ValueError('invalid or failed pipeline')
        if info['state'] != 'created':
            raise Pending()
        vcs = info['vcs']
        if vcs.get('revision') != sha or vcs.get('tag') != tag:
            raise ValueError('CircleCI checked out a different revision')
        flow = single(self.request(f'pipeline/{pipeline}/workflow'), 'name', 'apple-release')
        if flow['status'] in ('running', 'on_hold'):
            raise Pending()
        if flow['status'] != 'success' or not re.fullmatch(UUID, flow['id']):
            raise ValueError('Apple workflow failed')
        job = single(self.request(f"workflow/{flow['id']}/job"), 'name', 'apple')
        if job['status'] != 'success' or not isinstance(job['job_number'], int):
            raise ValueError('Apple job failed')
        files = self.request(f"project/{self.project}/{job['job_number']}/artifacts")
        url = single(files, 'path', 'vampn/result.zip')['url']
        data = self.download(url)
        with tempfile.TemporaryDirectory(dir=output) as temp:
            stage = Path(temp)
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                if set(archive.namelist()) != OUTPUTS[platform] | {'commit.txt'}:
                    raise ValueError('unexpected Apple artifacts')
            unpack(io.BytesIO(data), stage)
            if (stage / 'commit.txt').read_text().strip() != sha:
                raise ValueError('artifact commit mismatch')
            for name in OUTPUTS[platform]:
                (stage / name).rename(output / name)
