#!/bin/sh
set -eu
export WINEDLLPATH=/tools/wine/usr/lib/x86_64-linux-gnu/wine
export WINEDEBUG=fixme-all DISPLAY=:99 XAUTHORITY="$HOME/.Xauthority"
wine=/tools/wine/usr/lib/wine/wine64
mkdir -p /tmp/.X11-unix
mkdir -p "$HOME/.wine/drive_c/windows/system32" "$HOME/.wine/drive_c/windows/syswow64"
cp /tools/wine/usr/i686-w64-mingw32/lib/zlib1.dll "$HOME/.wine/drive_c/windows/syswow64/"
cp /tools/wine/usr/x86_64-w64-mingw32/lib/zlib1.dll "$HOME/.wine/drive_c/windows/system32/"
touch "$XAUTHORITY"
xauth add "$DISPLAY" . "$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
/tools/wine/usr/bin/Xvfb "$DISPLAY" -auth "$XAUTHORITY" -nolisten tcp -screen 0 1024x768x24 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
timeout 90 "$wine" reg.exe add 'HKCU\Software\Wine' /v Version /t REG_SZ /d win11 /f
timeout 120 "$wine" /tools/inno.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CURRENTUSER '/DIR=C:\inno'
"$wine" 'C:\inno\ISCC.exe' /Qp "/DAppVersion=$1" 'installer\windows\vampn.iss'
