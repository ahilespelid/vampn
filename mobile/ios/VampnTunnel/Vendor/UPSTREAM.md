# Происхождение кода в Vendor/

Каталог содержит неизменённые исходники расширения туннеля из проекта
amnezia-vpn/amneziawg-apple (лицензия MIT, см. LICENSE-amneziawg-apple.txt),
коммит 3bca528aca844bbe6b665d8ab5c6724cd261fd54.

Что взято: WireGuardKit, WireGuardKitC, Shared (Keychain, Logger, ringlogger, модель разбора .conf),
WireGuardKitGo (Makefile, api-apple.go, патчи среды Go).

Что изменено относительно upstream:
- WireGuardKitGo/go.mod, go.sum: убрана зависимость xray (не нужна, тянула лишнее);
  оставлены amneziawg-go v3.1.20260814 и golang.org/x/sys.
- WireGuardKitGo/wireguard.h: убраны объявления, относящиеся к xray.
- WireGuardKitGo/goruntime-http2-request-body-scratch-32k.diff удалён: патч нужен только для xray (XHTTP),
  а в Go 1.26 файла, который он правит, нет, из-за чего `make` падал на шаге patch.

Обновление: заменить файлы свежим клоном upstream, повторить две правки выше, пересобрать в CI.
