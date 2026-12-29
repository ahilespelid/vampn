import re
import stat
import zipfile


OUTPUTS = {
    'android': {'vampn.apk', 'vampn.aab', 'vampn-rustore.apk', 'vampn-google.aab'},
    'ios': {'vampn-unsigned.ipa'},
    'macos': {'vampn-osx-arm64.pkg', 'vampn-osx-x64.pkg'},
    'windows': {'vampn-setup.exe', 'vampn-portable.zip'},
}


def android_abis(archive, prefix=""):
    """Support phone and universal builds; every shipped ABI needs a tunnel."""
    lib = prefix + "lib/"
    abis = {
        name[len(lib) :].split("/")[0]
        for name in archive.namelist()
        if name.startswith(lib) and name.endswith(".so")
    }
    arm = {"armeabi-v7a", "arm64-v8a"}
    if abis not in (arm, arm | {"x86", "x86_64"}):
        raise ValueError("unexpected Android ABIs: " + ",".join(sorted(abis)))
    for abi in abis:
        path = f"{lib}{abi}/libwg-go.so"
        if path not in archive.namelist():
            raise ValueError("missing " + path)
        with archive.open(path) as file:
            if file.read(4) != b"\x7fELF":
                raise ValueError("invalid " + path)
    return abis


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
