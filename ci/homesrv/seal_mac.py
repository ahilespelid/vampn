"""Include .NET resources omitted by rcodesign 0.29 in Contents/MacOS."""
import hashlib
from pathlib import Path
import plistlib
import subprocess
import sys


def seal_resources(contents):
    resources = contents / '_CodeSignature/CodeResources'
    signature = plistlib.loads(resources.read_bytes())
    entries = signature['files2']
    for file in (contents / 'MacOS').rglob('*'):
        if file.is_symlink():
            raise ValueError('unexpected symlink in publish output')
        name = file.relative_to(contents).as_posix()
        if file.is_file() and name != 'MacOS/vampn' and name not in entries:
            entries[name] = {'hash2': hashlib.sha256(file.read_bytes()).digest()}
    resources.write_bytes(plistlib.dumps(signature))
    return resources


if __name__ == '__main__':
    contents = Path(sys.argv[1]) / 'Contents'
    resources = seal_resources(contents)
    subprocess.run(['rcodesign', 'sign', '--binary-identifier', 'com.vampn',
                    '--code-resources-file', resources, '--info-plist-file', contents / 'Info.plist',
                    contents / 'MacOS/vampn'], check=True)
