#!/bin/bash
# Пакет vampn для macOS: vampn.app (окно + демон) и LaunchDaemon com.vampn.service.
# Запускается в GitHub Actions (.github/workflows/macos.yml) после dotnet publish и сборки ядра:
#   build-pkg.sh RID ВЕРСИЯ ПАПКА_PUBLISH ФАЙЛ_ЯДРА
set -euo pipefail
RID=$1
VERSION=$2
PUBLISH=$3
CORE=$4
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "$HERE/../.." && pwd)/out
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
APP="$STAGE/root/Applications/vampn.app"

mkdir -p "$APP/Contents/MacOS/core" "$APP/Contents/Resources" "$STAGE/root/Library/LaunchDaemons" "$OUT"
cp -R "$PUBLISH"/. "$APP/Contents/MacOS/"
cp "$CORE" "$APP/Contents/MacOS/core/amnezia-box"
chmod 755 "$APP/Contents/MacOS/vampn" "$APP/Contents/MacOS/core/amnezia-box"
sed "s/__VERSION__/$VERSION/g" "$HERE/Info.plist" > "$APP/Contents/Info.plist"
iconutil -c icns "$HERE/vampn.iconset" -o "$APP/Contents/Resources/vampn.icns"
cp "$HERE/com.vampn.service.plist" "$STAGE/root/Library/LaunchDaemons/"
chmod 755 "$HERE/scripts/preinstall" "$HERE/scripts/postinstall"

# Подпись без сертификата (ad-hoc): без неё macOS на Apple Silicon не запускает программы.
codesign --force --deep --sign - "$APP"

# Ставить всегда в /Applications: иначе установщик, найдя другую копию vampn.app, положит программу поверх неё.
pkgbuild --analyze --root "$STAGE/root" "$STAGE/parts.plist"
/usr/libexec/PlistBuddy -c 'Set :0:BundleIsRelocatable false' "$STAGE/parts.plist"

pkgbuild --root "$STAGE/root" --component-plist "$STAGE/parts.plist" --scripts "$HERE/scripts" --identifier com.vampn.pkg --version "$VERSION" \
  --install-location / "$OUT/vampn-$VERSION-$RID.pkg"
echo "готово: $OUT/vampn-$VERSION-$RID.pkg"
