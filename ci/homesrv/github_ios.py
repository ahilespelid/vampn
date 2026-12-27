"""Read a tag build from GitHub Actions. No dispatch, write scopes or WebDAV."""
import hashlib
import http.client
import io
import json
import os
import re
import stat
from urllib.parse import urlencode, urlsplit
import zipfile

from ios_share import NAME, validate_ipa

REPO = 'ahilespelid/vampn'
LIMIT = 256 * 1024**2


def read(response, limit):
    if response.status == 429 or 500 <= response.status < 600:
        raise ConnectionError(f'GitHub iOS temporary HTTP {response.status}')
    if response.status != 200:
        raise ValueError(f'GitHub iOS response: HTTP {response.status}')
    data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('oversize GitHub response')
    return data


def download(url):
    # Never follow redirects with the API token or log the signed query string.
    dest = urlsplit(url)
    if (dest.scheme != 'https' or dest.username is not None or dest.port not in (443, None)
            or not re.fullmatch(r'[a-z0-9]+\.blob\.core\.windows\.net', dest.hostname or '')):
        raise ValueError('unrecognized GitHub artifact location')
    conn = http.client.HTTPSConnection(dest.hostname, timeout=120)
    try:
        conn.request('GET', dest.path + '?' + dest.query)
        return read(conn.getresponse(), LIMIT)
    finally:
        conn.close()


def api(token, path):
    conn = http.client.HTTPSConnection('api.github.com', timeout=45)
    try:
        conn.request('GET', '/repos/' + REPO + '/actions/' + path,
                     headers={'Authorization': 'Bearer ' + token, 'User-Agent': 'vampn-homesrv'})
        response = conn.getresponse()
        if path.endswith('/zip'):
            if response.status != 302:
                if response.status != 200:
                    read(response, 0)
                raise ValueError(f'GitHub artifact: HTTP {response.status}')
            return download(response.getheader('Location', ''))
        return json.loads(read(response, 8 * 1024**2))
    finally:
        conn.close()


def select(runs, tag, sha):
    matches = [r for r in runs if r['head_sha'] == sha and r['event'] == 'push'
               and r['head_branch'] == tag and r['path'] == '.github/workflows/ios.yml'
               and all((r.get(k) or {}).get('full_name') == REPO for k in ('repository', 'head_repository'))]
    if not matches:
        return None
    if len(matches) != 1:
        raise ValueError('ambiguous GitHub tag run')
    run = matches[0]
    if run['status'] != 'completed':
        return None
    if run['conclusion'] != 'success':
        raise ValueError(f"GitHub iOS run {run['id']} was not successful")
    return int(run['id'])


def extract(artifact, data, run_id, sha, name):
    run = artifact['workflow_run']
    if (artifact['expired'] or artifact['name'] != name or run['id'] != run_id
            or run['head_sha'] != sha or len(data) != artifact['size_in_bytes']
            or artifact['digest'] != 'sha256:' + hashlib.sha256(data).hexdigest()):
        raise ValueError('GitHub artifact identity or digest mismatch')
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if archive.namelist() != ['vampn-release.ipa'] or archive.infolist()[0].file_size > LIMIT:
            raise ValueError('unexpected GitHub archive layout')
        return archive.read('vampn-release.ipa')


def receive(keys, tag, sha, version, stage):
    credentials = keys / 'ios.actions'
    info = credentials.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError('unsafe Actions credentials')
    token = credentials.read_text().strip()
    if not re.fullmatch('[a-zA-Z0-9_]+', token):
        raise ValueError('invalid Actions credentials')
    query = urlencode(dict(event='push', head_sha=sha, per_page=100))
    runs = api(token, 'workflows/ios.yml/runs?' + query)
    if runs.get('total_count', 0) > 100:
        raise ValueError('too many GitHub runs for one SHA')
    run_id = select(runs['workflow_runs'], tag, sha)
    if run_id is None:
        return False
    name = 'vampn-ipa-' + tag
    artifacts = api(token, f'runs/{run_id}/artifacts')['artifacts']
    candidates = [a for a in artifacts if a['name'] == name and not a['expired']]
    if len(candidates) != 1 or not 0 < candidates[0]['size_in_bytes'] <= LIMIT:
        raise ValueError(f'missing, ambiguous or oversized IPA for run {run_id}')
    item = candidates[0]
    data = api(token, f"artifacts/{int(item['id'])}/zip")
    ipa = extract(item, data, run_id, sha, name)
    validate_ipa(ipa, version)
    (stage / NAME).write_bytes(ipa)
    print('verified GitHub iOS run', run_id, 'artifact', item['id'])
    return True
