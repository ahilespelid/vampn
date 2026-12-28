"""Run on an isolated build host. stdin and stdout are ZIP streams."""
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

from transfer import OUTPUTS, outputs, unpack

CORE = '16724484cfa00d9b2c14d8280dc055564e2e12ba'
CORE_TAG = 'v1.260910.0'
TAGS = 'with_gvisor,with_quic,with_dhcp,with_wireguard,with_utls,with_clash_api,with_awg'
WINTUN_SHA = '07c256185d6ee3652e09fa55c0b673e2624b565e02c4b9091c79ca7d2f24ef51'


def run(folder, *command, **env):
    subprocess.run(command, cwd=folder, env={**os.environ, **env}, check=True,
                   stdin=subprocess.DEVNULL, stdout=sys.stderr, timeout=3600)


def android_version(gradle, version):
    if not re.fullmatch(r'[1-9][0-9]{0,2}\.0\.0', version):
        raise ValueError('Android requires major version 1..999')
    code = str(int(version.split('.')[0]) * 1000000)
    text = gradle.read_text(encoding='utf-8')
    if 'vampnVersionName' not in text or 'vampnVersionCode' not in text:
        for field, literal, value in [('versionCode', '1', code), ('versionName', '"1.0"', f'"{version}"')]:
            text, count = re.subn(r'(?m)^([ \t]*' + field + r'[ \t]+)' + re.escape(literal) + r'[ \t]*$',
                                  lambda match: match[1] + value, text)
            if count != 1:
                raise ValueError('unknown Android version layout: ' + field)
        gradle.write_text(text, encoding='utf-8')
    return code


def verify_tunnel(file, platform):
    with zipfile.ZipFile(file) as package:
        if platform == 'android':
            for abi in ('armeabi-v7a', 'arm64-v8a', 'x86', 'x86_64'):
                name = f'lib/{abi}/libwg-go.so'
                if name not in package.namelist() or not package.read(name).startswith(b'\x7fELF'):
                    raise ValueError('missing or invalid ' + name)
        else:
            name = 'Payload/vampn.app/PlugIns/VampnTunnel.appex/VampnTunnel'
            binary = package.read(name) if name in package.namelist() else b''
            if b'PacketTunnelProvider' not in binary or b'amneziawg' not in binary:
                raise ValueError('IPA missing AmneziaWG tunnel extension')


def mobile(root, platform, version):
    app = root / 'mobile'
    run(app, 'npm', 'ci', '--no-audit', '--no-fund')
    if platform == 'android':
        android = app / 'android'
        code = android_version(android / 'app/build.gradle', version)
        init = root / 'unsigned.gradle'
        init.write_text("""beforeProject { p ->
    p.pluginManager.withPlugin('com.android.application') {
        p.androidComponents.finalizeDsl { dsl -> dsl.buildTypes.release.signingConfig = null }
    }
}
""")
        run(android, 'sh', './gradlew', ':app:assembleRelease', ':app:bundleRelease',
            '--init-script', str(init), '--no-daemon',
            '-PvampnVersionName=' + version, '-PvampnVersionCode=' + code)
        apk = android / 'app/build/outputs/apk/release/app-release-unsigned.apk'
        aab = android / 'app/build/outputs/bundle/release/app-release.aab'
        tools = Path(os.environ['ANDROID_HOME']) / 'build-tools/37.0.0'
        info = subprocess.check_output([tools / 'aapt', 'dump', 'badging', apk], text=True)
        if not info.startswith(f"package: name='com.vampn' versionCode='{code}' versionName='{version}'"):
            raise ValueError('APK metadata does not match release tag')
        verify_tunnel(apk, platform)
        return {'vampn.apk': apk, 'vampn.aab': aab,
                'vampn-rustore.apk': apk, 'vampn-google.aab': aab}
    ios = app / 'ios'
    run(app, 'bundle', 'config', 'set', '--local', 'path', 'vendor/bundle')
    run(app, 'bundle', 'install')
    run(ios, 'bundle', 'exec', 'pod', 'install')
    (ios / '.xcode.env.local').write_text('export NODE_BINARY=$(command -v node)\n')
    run(ios, 'xcodebuild', '-workspace', 'vampn.xcworkspace', '-scheme', 'vampn',
        '-configuration', 'Release', '-sdk', 'iphoneos', '-destination', 'generic/platform=iOS',
        '-derivedDataPath', 'build/Release', 'CODE_SIGNING_ALLOWED=NO', 'CODE_SIGNING_REQUIRED=NO',
        'CODE_SIGN_IDENTITY=-', 'CODE_SIGN_STYLE=Manual', 'DEVELOPMENT_TEAM=',
        'PROVISIONING_PROFILE_SPECIFIER=', 'VALIDATE_PRODUCT=NO', 'MARKETING_VERSION=' + version, 'build')
    payload = root / 'Payload'
    payload.mkdir()
    run(root, 'ditto', ios / 'build/Release/Build/Products/Release-iphoneos/vampn.app', payload / 'vampn.app')
    run(root, 'zip', '-qry', 'vampn-unsigned.ipa', 'Payload')
    verify_tunnel(root / 'vampn-unsigned.ipa', platform)
    return {'vampn-unsigned.ipa': root / 'vampn-unsigned.ipa'}


def wintun(core, cached=None):
    if cached is not None and cached.is_file():
        data = cached.read_bytes()
    else:
        with urllib.request.urlopen('https://www.wintun.net/builds/wintun-0.14.1.zip', timeout=60) as response:
            data = response.read(16 * 1024**2)
    if hashlib.sha256(data).hexdigest() != WINTUN_SHA:
        raise ValueError('unexpected Wintun hash')
    archive = core.parent / 'wintun.zip'
    archive.write_bytes(data)
    with zipfile.ZipFile(archive) as source:
        (core / 'wintun.dll').write_bytes(source.read('wintun/bin/amd64/wintun.dll'))
        (core / 'LICENSE-wintun.txt').write_bytes(source.read('wintun/LICENSE.txt'))


def build_screens(root):
    desktop = root / 'desktop'
    app = desktop / 'src/Vampn.App'
    project = (app / 'Vampn.App.csproj').read_text(encoding='utf-8').replace('\\', '/')
    ui = desktop / 'ui'
    if not (ui / 'package.json').is_file():
        if 'Ui/index.html' in project or (app / 'Views/ShellWindow.cs').exists():
            raise ValueError('missing desktop UI sources')
        return None
    npm = shutil.which('npm.cmd' if os.name == 'nt' else 'npm')
    if not npm:
        raise ValueError('Node.js and npm required for the desktop UI')
    run(root / 'mobile', npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund')
    run(ui, npm, 'ci', '--no-audit', '--no-fund')
    page = app / 'Ui/index.html'
    page.unlink(missing_ok=True)
    run(ui, npm, 'run', 'build')
    if not page.is_file() or not page.stat().st_size:
        raise ValueError('desktop UI was not built')
    return page


def check_screens(page, publish):
    if page is not None:
        target = publish / 'Ui/index.html'
        if not target.is_file() or target.read_bytes() != page.read_bytes():
            raise ValueError('desktop UI missing or changed after dotnet publish')


def cross_setup(app, compiler):
    (app / 'out/setup-ui').mkdir(parents=True, exist_ok=True)
    refs = 'mscorlib System System.Core System.Xml PresentationCore PresentationFramework WindowsBase System.Xaml System.Windows.Forms'
    fonts = ['IBMPlexSans-Regular.ttf', 'IBMPlexSans-SemiBold.ttf', 'CormorantGaramond-SemiBold.ttf']
    run(app, 'dotnet', compiler, '-noconfig', '-nostdlib+', '-target:winexe', '-platform:x64',
        '-optimize+', '-warnaserror+', '-out:out/setup-ui/vampn-setup-ui.exe',
        '-win32icon:src/Vampn.App/Assets/vampn.ico', '-win32manifest:installer/windows/ui/app.manifest',
        *['-r:/tools/net48/' + ref + '.dll' for ref in refs.split()],
        *[f'-resource:src/Vampn.App/Assets/Fonts/{font},{font}' for font in fonts],
        'installer/windows/ui/SetupWindow.cs', 'installer/windows/ui/Sky.cs')


def prepare_macos(script):
    # pkgbuild may omit the key. PlistBuddy Set fails if it is absent.
    old = "/usr/libexec/PlistBuddy -c 'Set :0:BundleIsRelocatable false' \"$STAGE/parts.plist\""
    new = '/usr/bin/plutil -replace 0.BundleIsRelocatable -bool NO "$STAGE/parts.plist"'
    text = script.read_text(encoding='utf-8')
    if old in text.splitlines():
        script.write_text(re.sub('(?m)^' + re.escape(old) + '$', new, text), encoding='utf-8')


def check_macho(mac, arch):
    cpu = {'arm64': 12, 'x64': 7}[arch]
    for file in (mac / 'vampn', mac / 'core/amnezia-box'):
        if not file.is_file() or file.is_symlink() or not os.access(file, os.X_OK):
            raise ValueError('missing executable: ' + str(file))
        with file.open('rb') as binary:
            if binary.read(8) != b'\xcf\xfa\xed\xfe' + bytes([cpu, 0, 0, 1]):
                raise ValueError('wrong Mach-O architecture: ' + arch)


def distribution(arch, version):
    host = {'arm64': 'arm64', 'x64': 'x86_64'}[arch]
    return f'''<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="1">
  <title>vampn</title>
  <options customize="never" require-scripts="false" hostArchitectures="{host}"/>
  <domains enable_localSystem="true" enable_currentUserHome="false" enable_anywhere="false"/>
  <volume-check><allowed-os-versions><os-version min="12.0"/></allowed-os-versions></volume-check>
  <choices-outline><line choice="{arch}"/></choices-outline>
  <choice id="{arch}" visible="false" start_selected="true"><pkg-ref id="com.vampn.pkg.{arch}"/></choice>
  <pkg-ref id="com.vampn.pkg.{arch}" version="{version}" auth="Root">#vampn-{arch}.pkg</pkg-ref>
</installer-gui-script>
'''


def linux_packages(app, version):
    # These absolute paths exist only inside macos.sh's private mount namespace.
    scripts = app / 'installer/macos/on-linux'
    for arch in ('arm64', 'x64'):
        rid = 'osx-' + arch
        job = app / 'out' / rid
        stage = Path('/in/t-' + rid)
        stage.mkdir()
        (stage / 'publish').symlink_to(job / 'publish')
        (stage / 'amnezia-box').symlink_to(job / 'core/amnezia-box')
        (stage / 'desktop').symlink_to(app)
    # Sign the complete resource manifest before the upstream script freezes the payload.
    script = (scripts / 'build.sh').read_text()
    marker = '  (cd "$R" && find . | sort | cpio'
    if script.count(marker) != 1 or 'rcodesign sign "$A"' not in script.split(marker)[0]:
        raise ValueError('review changed macOS packaging script')
    patched = app / 'out/package-linux.sh'
    patched.write_text(script.replace(marker, '  python3 /ci/seal_mac.py "$A"\n' + marker))
    run(app, 'bash', patched, version)
    results = {'vampn.pkg': Path('/out') / f'vampn-{version}.pkg'}
    for arch in ('arm64', 'x64'):
        payload = Path('/chk/r' + arch)
        mac = payload / 'Applications/vampn.app/Contents/MacOS'
        check_macho(mac, arch)
        run(app, 'diff', '-rq', payload, Path('/w') / arch / 'root')
        run(app, 'cmp', mac / 'Ui/index.html', app / 'src/Vampn.App/Ui/index.html')
        component = 'vampn-' + arch + '.pkg'
        report = subprocess.check_output(['python3', scripts / 'bomcheck.py',
                                          Path('/chk') / component / 'Bom', payload], text=True)
        print(report, file=sys.stderr)
        if not report.rstrip().endswith('лишних 0, расхождений 0'):
            raise ValueError('macOS bill of materials mismatch')
        # Preserve the two architecture-specific artifacts expected by the controller.
        dest = app / 'out' / component
        (Path('/chk') / 'Distribution').write_text(distribution(arch, version))
        run(Path('/chk'), 'xar', '--compression', 'none', '-cf', dest, 'Distribution', component)
        results['vampn-osx-' + arch + '.pkg'] = dest
    return results


def desktop(root, platform, version):
    windows = platform == 'windows'
    cross = sys.platform == 'linux'
    app = root / 'desktop'
    if platform == 'macos' and not cross:
        prepare_macos(app / 'installer/macos/build-pkg.sh')
    page = build_screens(root)
    out = app / 'out'
    src = root / 'amnezia-box'
    origin = 'file:///mac/box.git' if cross and not windows else 'https://github.com/amnezia-vpn/amnezia-box'
    run(root, 'git', 'clone', '--depth=1', '--branch', CORE_TAG, origin, src)
    if subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=src, text=True).strip() != CORE:
        raise ValueError('unexpected amnezia-box revision')
    results = {}
    for rid in (['win-x64'] if windows else ['osx-arm64', 'osx-x64']):
        core = out / rid / 'core'
        core.mkdir(parents=True)
        binary = core / ('amnezia-box.exe' if windows else 'amnezia-box')
        run(src, 'go', 'build', '-trimpath', '-tags', TAGS, '-ldflags',
            f'-X github.com/sagernet/sing-box/constant.Version={CORE_TAG[1:]} -s -w -buildid=',
            '-o', binary, './cmd/sing-box', CGO_ENABLED='0', GOOS='windows' if windows else 'darwin',
            GOARCH='arm64' if rid == 'osx-arm64' else 'amd64', GOWORK='off', GOTOOLCHAIN='local')
        if windows or rid == 'osx-arm64':
            test_core = binary
            if cross:
                test_core = out / 'linux-test-core'
                run(src, 'go', 'build', '-trimpath', '-tags', TAGS, '-o', test_core, './cmd/sing-box',
                    CGO_ENABLED='0', GOOS='linux', GOARCH='amd64', GOWORK='off', GOTOOLCHAIN='local')
            run(app, 'dotnet', 'test', 'tests/Vampn.Core.Tests', '-c', 'Release', VAMPN_SINGBOX=str(test_core))
        publish = out / 'app' if windows else out / rid / 'publish'
        run(app, 'dotnet', 'publish', 'src/Vampn.App', '-c', 'Release', '-r', rid,
            '--self-contained', 'true', '-p:Version=' + version, '-o', publish)
        check_screens(page, publish)
        if windows:
            wintun(core, Path('/tools/wintun-0.14.1.zip') if cross else None)
            shutil.copyfile(src / 'LICENSE', core / 'LICENSE-amnezia-box.txt')
            (core / 'SOURCE.txt').write_text(f'https://github.com/amnezia-vpn/amnezia-box/tree/{CORE}\n')
            shutil.copytree(core, publish / 'core', dirs_exist_ok=True)
            setup = app / 'installer/windows/ui/build.ps1'
            if setup.is_file():
                if cross:
                    cross_setup(app, next(Path('/tools/dotnet/sdk').glob('*/Roslyn/bincore/csc.dll')))
                else:
                    run(root, 'pwsh', '-NoProfile', '-NonInteractive', '-File', setup)
                window = out / 'setup-ui/vampn-setup-ui.exe'
                if not window.is_file() or not window.stat().st_size:
                    raise ValueError('installer UI was not built')
            if cross:
                run(app, '/bin/sh', '/ci/inno.sh', version)
            else:
                run(app, Path(os.environ['ProgramFiles(x86)']) / 'Inno Setup 6/ISCC.exe',
                    '/Qp', '/DAppVersion=' + version, 'installer/windows/vampn.iss')
            results['vampn-setup.exe'] = out / f'vampn-setup-{version}.exe'
            results['vampn-portable.zip'] = Path(shutil.make_archive(str(out / 'portable'), 'zip', publish))
        elif not cross:
            run(root, 'bash', 'desktop/installer/macos/build-pkg.sh', rid, version, publish, binary)
            results[f'vampn-{rid}.pkg'] = out / f'vampn-{version}-{rid}.pkg'
    if platform == 'macos' and cross:
        return linux_packages(app, version)
    return results


def package(platform, files, stream):
    if set(files) != outputs(platform, 'vampn.pkg' in files):
        raise ValueError('incomplete build')
    with zipfile.ZipFile(stream, 'w') as archive:
        for name, file in files.items():
            if file.is_symlink() or not file.is_file() or file.stat().st_size == 0:
                raise ValueError('invalid artifact')
            archive.write(file, name)


if __name__ == '__main__':
    platform, version = sys.argv[1:]
    if platform not in OUTPUTS or not re.fullmatch(r'[1-9][0-9]{0,3}\.0\.0', version):
        sys.exit('invalid target')
    linux_mac = platform == 'macos' and sys.platform == 'linux' and os.getenv('VAMPN_MAC_SANDBOX') == '1'
    if platform in ('ios', 'macos') and sys.platform != 'darwin' and not linux_mac:
        sys.exit('macOS worker required')
    if platform == 'windows' and sys.platform not in ('win32', 'linux'):
        sys.exit('Windows worker required')
    with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryFile() as source:
        root = Path(tmp)
        shutil.copyfileobj(sys.stdin.buffer, source)
        unpack(source, root)
        build = mobile if platform in ('android', 'ios') else desktop
        package(platform, build(root, platform, version), sys.stdout.buffer)
