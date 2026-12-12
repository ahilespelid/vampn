# Происхождение awg-tunnel

Исходники модуля `tunnel` из amnezia-vpn/amneziawg-android (лицензия Apache-2.0, файл LICENSE),
коммит ff15093bf3856fea0947923474870b86efb682f0 (версия 3.1.4, сентябрь 2026).
Это та же библиотека, на которой работает Android-приложение AmneziaVPN. Go-часть: amneziawg-go v3.1.20260814
(как на серверах vampn и в iOS-расширении VampnTunnel).

Изменения относительно upstream:
- не взяты AwgQuickBackend, ToolsInstaller, RootShell (режим с root и утилиты awg / awg-quick не нужны);
- tools/CMakeLists.txt собирает только libwg-go.so;
- tools/libwg-go/Makefile: Go берётся из PATH, а не скачивается (версия из go.mod), патч рантайма
  (CLOCK_BOOTTIME) накладывается на копию GOROOT, путь сокета UAPI задан для модуля amneziawg-go/v3
  (в upstream флаг -X указывал на путь без /v3 и не действовал);
- build.gradle на Groovy вместо build.gradle.kts, версии SDK и NDK берутся из android/build.gradle.

- учёт соединений для «тестировать VPN»: tools/libwg-go/flowtrack.go (обёртка над TUN: байты, пакеты, рукопожатие TCP,
  задержка по подтверждениям, повторы; содержимое пакетов не читается), в api-android.go TUN завёрнут в неё и добавлены
  awgTrackStart / awgTrackStop / awgTrackSnapshot, в jni.c и GoBackend.java - их JNI-обёртки. Проверка Go на компьютере:
  скопировать flowtrack.go и flowtrack_test.go с go.mod в отдельный каталог и запустить go test.

Остальные Java-файлы, go.mod, go.sum и патч рантайма не менялись.
Обновление: заменить файлы из свежего upstream, повторить изменения выше, проверить сборку в CI.
