"""Forced SSH command. Only the controller can promote a staged IPA."""
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import sys
import tempfile
import time
from urllib.request import urlopen

if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from ios_share import NAME, validate_ipa

ISSUER = 'https://token.actions.githubusercontent.com'
REPO = 'ahilespelid/vampn'
LIMIT = 64 * 1024**2


def decode(s):
    return base64.urlsafe_b64decode(s + b'=' * (-len(s) % 4))


def authenticate(token):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    head, body, signature = token.split(b'.')
    header = json.loads(decode(head))
    if header['alg'] != 'RS256':
        raise ValueError('algorithm')
    with urlopen(ISSUER + '/.well-known/jwks', timeout=10) as response:
        keys = json.loads(response.read(1024**2))['keys']
    key, = [k for k in keys if k['kid'] == header['kid'] and k['kty'] == 'RSA']
    e, n = [int.from_bytes(decode(key[x].encode()), 'big') for x in ('e', 'n')]
    rsa.RSAPublicNumbers(e, n).public_key().verify(
        decode(signature), head + b'.' + body, padding.PKCS1v15(), hashes.SHA256())
    return identify(json.loads(decode(body)), time.time())


def identify(c, now):
    ref = c['ref']
    if (c['iss'] != ISSUER or c['repository'] != REPO or c['repository_id'] != '1467667071'
            or c['workflow_ref'] != REPO + '/.github/workflows/ios.yml@' + ref
            or not c['nbf'] <= now < c['exp'] or not now-600 <= c['iat'] <= now+30
            or c['sha'] != c['workflow_sha'] or not re.fullmatch('[a-f0-9]{40}', c['sha'])
            or not re.fullmatch('vampn-[a-f0-9]{64}', c['aud'])):
        raise ValueError('identity')
    if c['event_name'] == 'workflow_dispatch' and ref == 'refs/heads/master':
        tag = ''
    elif c['event_name'] == 'push' and ref.startswith('refs/tags/'):
        tag = ref[10:]
        from controller import parse_tag
        parsed = parse_tag(tag)
        if not parsed or 'ios' not in parsed[1]:
            raise ValueError('tag')
    else:
        raise ValueError('event')
    return tag, c['sha'], c['aud'][6:]


def store(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent) as tmp:
        tmp.write(data)
        tmp.flush()
        try:
            os.link(tmp.name, path)
        except FileExistsError:
            if path.read_bytes() != data:
                raise ValueError('conflict')


def receive(root, tag, sha, version, stage):
    path = root / 'inbox' / (tag + '.' + sha)
    if not path.is_file():
        return False
    data = path.read_bytes()
    validate_ipa(data, version)
    (stage / NAME).write_bytes(data)
    return True


def main():
    if os.environ.get('SSH_ORIGINAL_COMMAND') != 'upload-ipa':
        raise ValueError('command')
    os.umask(0o077)
    signal.alarm(150)
    root = Path(__file__).resolve().parents[1]
    inbox = root / 'inbox'
    with (root / 'drop.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        tag, sha, digest = authenticate(sys.stdin.buffer.readline(16384).strip())
        data = sys.stdin.buffer.read(LIMIT + 1)
        if len(data) > LIMIT or hashlib.sha256(data).hexdigest() != digest:
            raise ValueError('content')
        if tag:
            # Cron may be building another release. Only scan() can promote
            # this exact tag+SHA after fetching master and checking ancestry.
            from controller import parse_tag
            path = inbox / (tag + '.' + sha)
            if not path.exists():
                waiting = 0
                for item in inbox.iterdir():
                    label, _, commit = item.name.rpartition('.')
                    parsed = parse_tag(label)
                    if parsed:
                        sent = root / 'state/releases' / parsed[0] / 'ios.delivered'
                        if sent.is_file() and sent.read_text().strip() == commit:
                            continue
                    waiting += item.stat().st_size
                if waiting + len(data) > 512 * 1024**2:
                    raise ValueError('inbox full')
            validate_ipa(data, parse_tag(tag)[0])
            store(path, data)
        else:
            validate_ipa(data, '1.0')
        print('queued' if tag else 'verified only', sha, digest, len(data))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit('rejected')
