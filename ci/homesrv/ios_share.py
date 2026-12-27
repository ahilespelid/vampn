"""Verify an unsigned iPhone build before team delivery or read-only import."""
import hashlib
import io
import os
from pathlib import Path
import plistlib
import re
import sys
import tempfile
import zipfile
from xml.parsers.expat import ExpatError

from storage import authenticated, deliver

NAME = 'vampn-unsigned.ipa'


def validate_ipa(data, version):
    app = 'Payload/vampn.app/'
    ext = app + 'PlugIns/VampnTunnel.appex/'
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if (len(archive.namelist()) != len(set(archive.namelist())) or
                sum(f.file_size for f in archive.infolist()) > 512 * 1024**2):
            raise ValueError('invalid IPA archive')
        for path, suffix in [(app, ''), (ext, '.network-extension')]:
            if archive.getinfo(path + 'Info.plist').file_size > 1024**2:
                raise ValueError('oversize Info.plist')
            try:
                info = plistlib.loads(archive.read(path + 'Info.plist'))
            except (ExpatError, plistlib.InvalidFileException, OverflowError, IndexError) as error:
                raise ValueError('malformed Info.plist') from error
            if (not isinstance(info, dict) or info.get('CFBundleIdentifier') != 'com.vampn' + suffix
                    or info.get('CFBundleShortVersionString') != version):
                raise ValueError('IPA identity mismatch')
        for name in (app + 'vampn', ext + 'VampnTunnel'):
            with archive.open(name) as stream:
                header = stream.read(16)
            if header[:8] != bytes.fromhex('cffaedfe0c000001') or header[12:] != b'\x02\0\0\0':
                raise ValueError('expected arm64 Mach-O executable')
        with archive.open(app + 'main.jsbundle') as stream:
            if stream.read(8) != bytes.fromhex('c61fbc03c103191f'):
                raise ValueError('missing Hermes bytecode')
        binary = archive.read(ext + 'VampnTunnel')
        if (b'PacketTunnelProvider' not in binary
                or b'amneziawg' not in binary or archive.testzip() is not None):
            raise ValueError('invalid app or VPN extension')


def checksum(data):
    return (hashlib.sha256(data).hexdigest() + '  ' + NAME + '\n').encode()


def receive_ios(request, version, sha, stage):
    base = '/releases/vampn/master/' + version + '/'
    parts = []
    for name in ('commit.txt', NAME + '.sha256', NAME):
        try:
            status, data = request('GET', base + name)
        except FileNotFoundError:
            return False
        if status == 404:
            return False
        if status != 200:
            raise ValueError('unexpected share status')
        parts.append(data)
    commit, digest, data = parts
    if commit != (sha + '\n').encode() or digest != checksum(data):
        raise ValueError('iOS commit or digest mismatch')
    validate_ipa(data, version)
    (stage / NAME).write_bytes(data)
    return True


if __name__ == '__main__':
    version, sha, path = sys.argv[1:]
    if not re.fullmatch(r'[1-9][0-9]{0,3}\.0\.0', version):
        raise SystemExit('invalid major')
    data = Path(path).read_bytes()
    validate_ipa(data, version)
    with tempfile.TemporaryDirectory() as tmp:
        output = Path(tmp) / 'ios'
        output.mkdir()
        (output / NAME).write_bytes(data)
        (output / 'SHA256SUMS').write_bytes(checksum(data))
        auth = (os.environ['DAV_USER'] + ':' + os.environ['DAV_PASSWORD']).encode()
        deliver(authenticated(auth), version, sha, output)
