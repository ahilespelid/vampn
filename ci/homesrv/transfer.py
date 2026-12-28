import re
import stat
import zipfile


OUTPUTS = {
    'android': {'vampn.apk', 'vampn.aab', 'vampn-rustore.apk', 'vampn-google.aab'},
    'ios': {'vampn-unsigned.ipa'},
    'macos': {'vampn-osx-arm64.pkg', 'vampn-osx-x64.pkg'},
    'windows': {'vampn-setup.exe', 'vampn-portable.zip'},
}


def outputs(platform, universal=False):
    if platform == 'macos' and universal:
        return OUTPUTS[platform] | {'vampn.pkg'}
    return OUTPUTS[platform]


def unpack(stream, folder, platform=None):
    try:
        with zipfile.ZipFile(stream) as archive:
            names = archive.namelist()
            if not names or len(set(names)) != len(names):
                raise ValueError('empty archive or duplicate names')
            if platform and set(names) != outputs(platform, 'vampn.pkg' in names):
                raise ValueError('unexpected build outputs')
            if sum(item.file_size for item in archive.infolist()) > 2 * 1024**3:
                raise ValueError('archive exceeds 2 GiB')
            for item in archive.infolist():
                name = item.filename
                mode = item.external_attr >> 16
                if (re.search(r'[:\\\x00-\x1f]', name) or stat.S_ISLNK(mode)
                        or any(part in ('', '.', '..') for part in name.rstrip('/').split('/'))):
                    raise ValueError('unsafe archive member')
                path = archive.extract(item, folder)
                if not item.is_dir() and mode & 0o111:
                    import os
                    os.chmod(path, 0o700)
    except zipfile.BadZipFile as error:
        raise ValueError('invalid ZIP') from error
