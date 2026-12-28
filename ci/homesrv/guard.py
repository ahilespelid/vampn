"""Check release containers without executing their contents."""
from pathlib import Path
import struct
import xml.etree.ElementTree as ET
import zipfile
import zlib

from ios_share import validate_ipa
from transfer import outputs


def pe(stream, setup=False):
    head = stream.read(64)
    if len(head) != 64 or head[:2] != b'MZ':
        raise ValueError('missing DOS header')
    offset = int.from_bytes(head[60:], 'little')
    if not 64 <= offset <= 1048576:
        raise ValueError('invalid PE offset')
    stream.seek(offset)
    signature = stream.read(6)
    if signature != b'PE\0\0\x64\x86' and not (setup and signature == b'PE\0\0\x4c\x01'):
        raise ValueError('expected x64 PE')


def pkg(path, local):
    arch = path.stem.split('-')[-1]
    with path.open('rb') as stream:
        header = stream.read(28)
        if len(header) != 28 or header[:4] != b'xar!':
            raise ValueError('missing XAR header')
        size, version, compressed, length, _ = struct.unpack('>HHQQI', header[4:])
        if size < 28 or version != 1 or max(length, compressed) > 8 * 1024**2:
            raise ValueError('invalid XAR header')
        stream.seek(size)
        decoder = zlib.decompressobj()
        xml = decoder.decompress(stream.read(compressed), length + 1)
        if len(xml) != length or not decoder.eof:
            raise ValueError('invalid XAR table')
        toc = ET.fromstring(xml).find('toc')
        if toc is None:
            raise ValueError('missing XAR table')
        files = {node.findtext('name'): node for node in toc.findall('file')}
        arches = ('arm64', 'x64') if path.name == 'vampn.pkg' else (arch,)
        components = {f'vampn-{a}.pkg' for a in arches}
        if len(files) != len(toc.findall('file')):
            raise ValueError('duplicate XAR entry')
        if set(files) == {'Distribution'} | components:
            packages = [files[name] for name in components]
        elif local or path.name == 'vampn.pkg':
            raise ValueError('wrong macOS component')
        else:
            packages = [toc]
        for package in packages:
            parts = package.findall('file')
            if len(parts) != 4 or {p.findtext('name') for p in parts} != {'PackageInfo', 'Scripts', 'Payload', 'Bom'}:
                raise ValueError('missing macOS package files')
            if any(part.find('data') is None for part in parts):
                raise ValueError('missing macOS package files')
        heap = path.stat().st_size - size - compressed
        for data in toc.findall('.//file/data'):
            if int(data.findtext('offset', '-1')) < 0 or int(data.findtext('length', '0')) <= 0 or (
                    int(data.findtext('offset')) + int(data.findtext('length')) > heap):
                raise ValueError('truncated XAR')


def validate_outputs(folder, platform, version, local_mac=True):
    try:
        for name in outputs(platform, local_mac or (Path(folder)/'vampn.pkg').exists()):
            path = Path(folder) / name
            if path.is_symlink() or not path.is_file() or not path.stat().st_size:
                raise ValueError('missing or unsafe output')
            if platform == 'ios':
                validate_ipa(path.read_bytes(), version)
            elif platform == 'macos':
                pkg(path, local_mac)
            elif name.endswith('.exe'):
                with path.open('rb') as stream:
                    pe(stream, setup=True)
            else:
                with zipfile.ZipFile(path) as archive:
                    names = archive.namelist()
                    if len(names) != len(set(names)) or sum(x.file_size for x in archive.infolist()) > 2 * 1024**3:
                        raise ValueError('duplicate or oversized archive')
                    if platform == 'android':
                        prefix = 'base/' if name.endswith('.aab') else ''
                        for abi in ('arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'):
                            with archive.open(prefix + 'lib/' + abi + '/libwg-go.so') as lib:
                                if lib.read(4) != b'\x7fELF':
                                    raise ValueError('invalid tunnel library')
                        manifest = 'base/manifest/AndroidManifest.xml' if prefix else 'AndroidManifest.xml'
                        if not archive.getinfo(manifest).file_size:
                            raise ValueError('empty Android manifest')
                    else:
                        for binary in ('vampn.exe', 'core/amnezia-box.exe'):
                            with archive.open(binary) as stream:
                                pe(stream)
                        if not archive.getinfo('Ui/index.html').file_size:
                            raise ValueError('empty Windows UI')
                    if archive.testzip() is not None:
                        raise ValueError('bad archive CRC')
    except (zipfile.BadZipFile, KeyError, ET.ParseError, zlib.error, EOFError, RuntimeError) as error:
        raise ValueError('invalid ' + platform + ' container') from error
