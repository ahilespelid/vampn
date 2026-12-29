"""Trusted controller only. Never mount the signing directory into a build."""
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile

from transfer import android_abis

CERT = 'fc70cae5f2b230fa3b7308d277e4fa91b655f2c744b1bd1ddeb034180c8864a2'
BUNDLETOOL = 'a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29'
COPIES = {'vampn.apk': 'vampn-rustore.apk', 'vampn.aab': 'vampn-google.aab'}


def require_updater(manifest):
    for marker in ('android.permission.BIND_VPN_SERVICE', 'android.permission.REQUEST_INSTALL_PACKAGES',
                   'android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION',
                   '.update.InstallResultReceiver', '.update.UpdatedReceiver', '.update.ResumeService'):
        if marker not in manifest:
            raise ValueError('missing Android service or updater: ' + marker)


def check_copies(folder):
    for source, copy in COPIES.items():
        with (folder/source).open('rb') as left, (folder/copy).open('rb') as right:
            while True:
                block = left.read(1024 * 1024)
                if block != right.read(1024 * 1024):
                    raise ValueError('Android channel mismatch: ' + copy)
                if not block:
                    break


def check_cert(text, bundle=False):
    field = r'^\s*SHA256:' if bundle else 'certificate SHA-256 digest:'
    values = re.findall(field + r'[ \t]*([a-fA-F0-9:]+)[ \t]*$', text, re.M)
    if {v.replace(':', '').lower() for v in values} != {CERT}:
        raise ValueError('unexpected Android signing certificate')


def check_bundle(text, version, code):
    ns = '{http://schemas.android.com/apk/res/android}'
    try:
        manifest = ET.fromstring(text)
    except ET.ParseError as error:
        raise ValueError('cannot read bundle manifest') from error
    app = manifest.find('application')
    if (manifest.get('package') != 'com.vampn' or manifest.get(ns+'versionName') != version
            or manifest.get(ns+'versionCode') != code or app is None
            or app.get(ns+'debuggable', 'false') != 'false'):
        raise ValueError('unexpected bundle identity')


def run(root, tool, *args):
    tools = root / 'android-tools'
    java = tools / 'java'
    directory = java / 'bin' if tool in ('java', 'keytool', 'jarsigner') else tools / 'sdk/build-tools/37.0.0'
    try:
        result = subprocess.run([directory / tool, *args], cwd=root,
                                env={'JAVA_HOME': str(java), 'PATH': str(java/'bin')+':/usr/bin:/bin',
                                     'LANG': 'C.UTF-8'},
                                capture_output=True, timeout=180)
    except subprocess.TimeoutExpired as error:
        raise ValueError('Android tool timeout: ' + tool) from error
    if result.returncode:
        raise ValueError('Android tool failed: ' + tool)
    return result.stdout.decode(errors='replace')


def inspect(root, folder, version, unsigned=False):
    if not re.fullmatch(r'[1-9][0-9]{0,2}\.0\.0', version):
        raise ValueError('invalid Android major')
    code = str(int(version.split('.')[0]) * 1000000)
    apk, aab = folder / 'vampn.apk', folder / 'vampn.aab'
    check_copies(folder)
    jar = root / 'bundletool.jar'
    if hashlib.sha256(jar.read_bytes()).hexdigest() != BUNDLETOOL:
        raise ValueError('unexpected bundletool')
    meta = run(root, 'aapt', 'dump', 'badging', apk)
    if (not meta.startswith(f"package: name='com.vampn' versionCode='{code}' versionName='{version}'")
            or 'application-debuggable' in meta):
        raise ValueError('unexpected APK identity')
    run(root, 'zipalign', '-c', '-P', '16', '4', apk)
    run(root, 'java', '-jar', jar, 'validate', '--bundle='+str(aab))
    xml = run(root, 'java', '-jar', jar, 'dump', 'manifest', '--bundle='+str(aab), '--module=base')
    check_bundle(xml, version, code)
    require_updater(xml)
    require_updater(run(root, 'aapt', 'dump', 'xmltree', apk, 'AndroidManifest.xml'))
    with zipfile.ZipFile(apk) as az, zipfile.ZipFile(aab) as bz:
        for z in (az, bz):
            if not any(b'Lcom/vampn/update/NativeVampnUpdateModule;' in z.read(n)
                       for n in z.namelist() if n.endswith('.dex')):
                raise ValueError('missing Android update module')
            if unsigned and any(n.upper().startswith('META-INF/') and
                                n.upper().endswith(('.RSA', '.DSA', '.EC', '.SF')) for n in z.namelist()):
                raise ValueError('unexpected input signature')
        check_payloads(az, bz)


def check_payloads(az, bz):
    abis = android_abis(az)
    if abis != android_abis(bz, "base/"):
        raise ValueError("different APK and AAB architectures")
    paths = ["assets/index.android.bundle"] + [f"lib/{abi}/libwg-go.so" for abi in abis]
    for path in paths:
        if path not in az.namelist() or "base/" + path not in bz.namelist():
            raise ValueError("missing Android payload")
        if not az.getinfo(path).file_size or az.read(path) != bz.read("base/" + path):
            raise ValueError("different APK and AAB payloads")


def sign(root, folder, version):
    inspect(root, folder, version, unsigned=True)
    keys = root / 'keys'
    key, password = keys / 'android.p12', keys / 'android.pass'
    for path in (keys, key, password):
        if path.is_symlink() or path.stat().st_uid != os.getuid() or path.stat().st_mode & 0o077:
            raise ValueError('unsafe Android key permissions')
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        out = Path(tmp)
        # PKCS12 uses one password. Repeating file: would read a second line.
        run(root, 'apksigner', 'sign', '--ks', key, '--ks-key-alias', 'vampn-release',
            '--ks-pass', 'file:'+str(password),
            '--v4-signing-enabled', 'false', '--out', out/'vampn.apk', folder/'vampn.apk')
        run(root, 'jarsigner', '-keystore', key, '-storepass:file', password,
            '-digestalg', 'SHA-256', '-sigalg', 'SHA256withRSA', '-signedjar',
            out/'vampn.aab', folder/'vampn.aab', 'vampn-release')
        # Sign once per format: jarsigner can emit distinct timestamps.
        for name, copy in COPIES.items():
            shutil.copyfile(out/name, out/copy)
        for name in (*COPIES, *COPIES.values()):
            (out/name).replace(folder/name)
    verify(root, folder, version)


def verify(root, folder, version):
    inspect(root, folder, version)
    check_cert(run(root, 'apksigner', 'verify', '--print-certs', folder/'vampn.apk'))
    aab = folder/'vampn.aab'
    result = run(root, 'jarsigner', '-J-Duser.language=en', '-verify', aab)
    if 'jar verified.' not in result or 'unsigned entries' in result:
        raise ValueError('incomplete AAB signature')
    check_cert(run(root, 'keytool', '-J-Duser.language=en', '-printcert', '-jarfile', aab), True)
