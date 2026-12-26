#!/bin/bash
# build.sh ВЕРСИЯ : /t-osx-arm64 и /t-osx-x64 -> /out/vampn-ВЕРСИЯ.pkg
set -euo pipefail
V=$1; W=/w; mkdir -p $W/pkg
one() { # rid короткое
  local T=/in/t-$1 R=$W/$2/root A=$W/$2/root/Applications/vampn.app P=$W/pkg/vampn-$2.pkg
  mkdir -p "$A/Contents/MacOS/core" "$A/Contents/Resources" "$R/Library/LaunchDaemons" "$W/$2/scripts" "$P"
  cp -r $T/publish/. "$A/Contents/MacOS/"; cp $T/amnezia-box "$A/Contents/MacOS/core/amnezia-box"
  sed "s/__VERSION__/$V/g" $T/desktop/installer/macos/Info.plist > "$A/Contents/Info.plist"
  python3 - $T/desktop/installer/macos/vampn.iconset "$A/Contents/Resources/vampn.icns" <<'PY'
import struct,sys
src,out=sys.argv[1:]
t=[('icp4','16x16'),('icp5','32x32'),('ic11','16x16@2x'),('ic12','32x32@2x'),('ic07','128x128'),('ic13','128x128@2x'),('ic08','256x256'),('ic14','256x256@2x'),('ic09','512x512'),('ic10','512x512@2x')]
b=b''
for k,n in t:
    d=open(f'{src}/icon_{n}.png','rb').read(); b+=k.encode()+struct.pack('>I',len(d)+8)+d
open(out,'wb').write(b'icns'+struct.pack('>I',len(b)+8)+b)
PY
  cp $T/desktop/installer/macos/com.vampn.service.plist "$R/Library/LaunchDaemons/"
  cp $T/desktop/installer/macos/scripts/* "$W/$2/scripts/"
  chmod -R u=rwX,go=rX "$W/$2"; find "$R" -type f -exec chmod 644 {} +
  chmod 755 "$A/Contents/MacOS/vampn" "$A/Contents/MacOS/core/amnezia-box" "$W/$2/scripts/"*
  rcodesign sign "$A" > $W/$2.sign 2>&1 || { tail -20 $W/$2.sign; exit 1; }
  (cd "$R" && find . | sort | cpio -o --format odc -R 0:80 2>/dev/null | gzip -9 > "$P/Payload")
  (cd "$W/$2/scripts" && find . | sort | cpio -o --format odc -R 0:0 2>/dev/null | gzip -9 > "$P/Scripts")
  mkbom -u 0 -g 80 "$R" "$P/Bom"
  cat > "$P/PackageInfo" <<X
<?xml version="1.0" encoding="utf-8"?>
<pkg-info overwrite-permissions="false" relocatable="false" identifier="com.vampn.pkg.$2" postinstall-action="none" version="$V" format-version="2" install-location="/" auth="root">
  <payload numberOfFiles="$(find "$R" | wc -l)" installKBytes="$(du -sk "$R" | cut -f1)"/>
  <scripts><preinstall file="./preinstall"/><postinstall file="./postinstall"/></scripts>
</pkg-info>
X
}
one osx-arm64 arm64 & a=$!; one osx-x64 x64 & b=$!; wait $a; wait $b
kb() { du -sk $W/$1/root | cut -f1; }
cat > $W/pkg/Distribution <<X
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="1">
  <title>vampn</title>
  <options customize="never" require-scripts="false" hostArchitectures="arm64,x86_64"/>
  <domains enable_localSystem="true" enable_currentUserHome="false" enable_anywhere="false"/>
  <volume-check><allowed-os-versions><os-version min="12.0"/></allowed-os-versions></volume-check>
  <script>function arm() { try { return system.sysctl('hw.optional.arm64') == 1; } catch (e) { return false; } }</script>
  <choices-outline><line choice="arm64"/><line choice="x64"/></choices-outline>
  <choice id="arm64" title="vampn" visible="false" start_selected="arm()" selected="arm()"><pkg-ref id="com.vampn.pkg.arm64"/></choice>
  <choice id="x64" title="vampn" visible="false" start_selected="!arm()" selected="!arm()"><pkg-ref id="com.vampn.pkg.x64"/></choice>
  <pkg-ref id="com.vampn.pkg.arm64" version="$V" installKBytes="$(kb arm64)" auth="Root">#vampn-arm64.pkg</pkg-ref>
  <pkg-ref id="com.vampn.pkg.x64" version="$V" installKBytes="$(kb x64)" auth="Root">#vampn-x64.pkg</pkg-ref>
</installer-gui-script>
X
cd $W/pkg; xar --compression none -cf /out/vampn-$V.pkg Distribution vampn-arm64.pkg vampn-x64.pkg
echo "--- проверка готового файла"; mkdir /chk; cd /chk; xar -xf /out/vampn-$V.pkg; ls -la . vampn-arm64.pkg; ls -la /out
for s in arm64 x64; do mkdir r$s; (cd r$s; gzip -dc ../vampn-$s.pkg/Payload | cpio -i 2>/dev/null; M=Applications/vampn.app/Contents/MacOS
 diff -rq . $W/$s/root && echo "$s содержимое цело, файлов $(find . -type f | wc -l), в Bom $(lsbom -f ../vampn-$s.pkg/Bom | wc -l)"; file -b $M/vampn $M/core/amnezia-box | cut -c1-40; ls -l $M/vampn $M/core/amnezia-box
 n=0; for f in $(find . -type f); do if file -b $f | grep -q Mach-O; then n=$((n+1)); rcodesign print-signature-info $f 2>/dev/null | grep -q "signature:\|code_directory" || echo "без подписи: $f"; fi; done; echo "программных файлов $n"
 cmp $M/Ui/index.html /in/t-osx-$s/publish/Ui/index.html && echo "экраны на месте"; ls Applications/vampn.app/Contents
 rcodesign print-signature-info $M/vampn | grep -E "identifier|flags|ident" | head -4); done; tail -3 $W/arm64.sign
