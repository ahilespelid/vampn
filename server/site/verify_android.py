"""Verify the exact Android release file before a public upload."""
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys

CERT = 'fc70cae5f2b230fa3b7308d277e4fa91b655f2c744b1bd1ddeb034180c8864a2'


def matches(tag, version):
    prefix = 'homesrv-v' + version + '-'
    if not tag.startswith(prefix):
        return False
    labels = tag[len(prefix):].split('-')
    return labels == ['all'] or (
        'android' in labels and len(set(labels)) == len(labels)
        and set(labels) <= {'android', 'ios', 'windows', 'macos'})


def check(signature, metadata, version):
    signers = re.findall(r'certificate SHA-256 digest:\s*([0-9a-fA-F]+)\s*$',
                         signature, re.MULTILINE)
    if [v.lower() for v in signers] != [CERT]:
        raise ValueError('unexpected Android publisher')
    if not re.fullmatch(r'[1-9]\d{0,2}\.\d{1,2}\.\d{1,2}', version):
        raise ValueError('expected a three-part Android release version')
    major, minor, patch = map(int, version.split('.'))
    code = major * 1000000 + minor * 10000 + patch * 100
    expected = f"package: name='com.vampn' versionCode='{code}' versionName='{version}'"
    if (code <= 1010800 or not metadata.startswith(expected)
            or 'application-debuggable' in metadata):
        raise ValueError('unexpected Android release identity or old versionCode')


if __name__ == '__main__':
    if sys.argv[1] == '--check-tags':
        if not any(matches(line.strip(), sys.argv[2]) for line in sys.stdin):
            raise SystemExit('missing matching homeserv Android tag on release commit')
        sys.exit(0)
    apk = Path(sys.argv[1]).resolve(strict=True)
    sdk = Path(os.environ.get('ANDROID_HOME') or os.environ['ANDROID_SDK_ROOT'])
    tools = sdk / 'build-tools' / '37.0.0'
    before = hashlib.sha256(apk.read_bytes()).hexdigest()
    signature = subprocess.check_output([
        'java', '-jar', tools/'lib/apksigner.jar', 'verify', '--print-certs', apk
    ], text=True)
    metadata = subprocess.check_output([
        tools/('aapt.exe' if os.name == 'nt' else 'aapt'), 'dump', 'badging', apk
    ]).decode('utf-8', errors='replace')
    check(signature, metadata, sys.argv[2])
    if hashlib.sha256(apk.read_bytes()).hexdigest() != before:
        raise ValueError('APK changed during verification')
    print(before)
