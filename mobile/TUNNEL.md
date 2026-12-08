# Встроенный туннель AmneziaWG

Рядом с кнопкой «открыть в VPN-клиенте» (передаёт ключ приложению Amnezia) в окне ключа есть блок
«подключение в приложении»: туннель поднимается прямо в vampn, без второго приложения.
Обе возможности работают независимо.

Ключ приходит с сервера в виде текста `.conf` (формат wg-quick с параметрами AmneziaWG 2.0:
Jc, Jmin, Jmax, S1–S4, H1–H4, I1–I5). Приложение отдаёт его системе как есть.

## Android

- Библиотека: `com.zaneschepke:amneziawg-android:2.3.7` (Maven Central, Apache-2.0), системный `VpnService`.
- Код: `android/app/src/main/java/com/vampn/tunnel/` (`NativeVampnTunnelModule`, `NativeVampnTunnelPackage`).
- При первом подключении система покажет запрос разрешения VPN.
- Собирается обычным `./gradlew assembleRelease`, отдельных шагов не нужно. Релизный APK подписан debug-ключом,
  как и раньше: для личной установки этого достаточно.

## iOS

- Туннель живёт в отдельном расширении `VampnTunnel` (Network Extension, Packet Tunnel Provider,
  bundle id `com.vampn.network-extension`). Приложение только сохраняет конфигурацию и запускает его
  (`ios/vampn/NativeVampnTunnel.mm`).
- Сам туннель — amneziawg-go через Go-мост `libwg-go.a`; мост собирается шагом «Build AmneziaWG Go bridge»
  перед компиляцией расширения. Нужны macOS, Xcode и Go (версия из `Vendor/WireGuardKitGo/go.mod`, сейчас 1.26).
- Проект Xcode менялся скриптом `ios/scripts/add_tunnel_target.rb` (повторный запуск ничего не делает).
- Network Extension требует платный Apple Developer Program: личный бесплатный аккаунт такое
  расширение не подпишет. Нужны два идентификатора и два профиля с capability Network Extensions:
  `com.vampn` и `com.vampn.network-extension`.
- В симуляторе туннель не работает (сборка расширения для симулятора намеренно останавливается с понятной ошибкой).
- Конфигурация (с приватным ключом) хранится в настройках системного VPN. Для личного использования это допустимо.

## Сборка пакетов (GitHub Actions)

- `android.yml`: APK (debug и release), артефакт `vampn-apk`.
- `ios.yml`: неподписанная сборка для проверки компиляции, артефакт `vampn-ipa` (на устройство без подписи не ставится).
- `ios-signed.yml`: запуск вручную, подписанный IPA (`vampn-ipa-signed`). Секреты перечислены в начале файла.

## Что проверено

JS-слой (типы, eslint, тесты) проверен автоматически. Kotlin, Swift, Objective-C++ и проект Xcode
проверяет компилятор в CI при сборке ветки; на устройствах работа не проверялась.
