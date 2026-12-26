# Автосборка vampn на homesrv

Контроллер читает из `ahilespelid/vampn` только `master` и теги `homesrv-v*`. Работает независимо от GitHub Actions. На homeserv cron запускает проверку каждые пять минут. Локальные исполнители запускают сборочные скрипты в Bubblewrap.

## Выбор выпуска

Метка платформы входит в имя тега. Примеры для одного коммита:

* `homesrv-v2.0.0-android` собирает APK.
* `homesrv-v2.0.0-ios-macos` собирает IPA и пакеты macOS для ARM64 и Intel.
* `homesrv-v2.0.0-windows` собирает установщик x64 и переносной ZIP.
* `homesrv-v2.0.0-all` выбирает все четыре платформы.

Подходят обычные и аннотированные теги формата `homesrv-vN.0.0-метки`. N от 1 до 9999. Контроллер принимает только коммиты в цепочке первых родителей `master`, включая коммиты слияния. Коммит из боковой ветки не подходит. Порядок меток не важен. У одного выпуска один SHA. Новая метка добавляет недостающие платформы. Удаление тега не удаляет файлы. Номер тега определяет папку выпуска и передаётся сборщикам. Версия внутри приложения зависит от поддержки параметров проектом.

Перед включением ограничьте создание и изменение тегов `homesrv-v*` доверенными авторами в правилах GitHub. При первом запуске подходящие теги обрабатываются по возрастанию номера. Затем новый номер должен превышать максимальный зарегистрированный, даже после удаления тега. Для уже зарегистрированной версии можно добавить платформу на прежнем SHA и повторить доставку. Используйте `--preview` для просмотра без сборки.

## Исполнители

Для каждой платформы нужен изолированный пользователь сборки без доступа к production, личным аккаунтам и ключам публикации. Контроллер обращается к SSH-алиасам `vampn-android`, `vampn-ios`, `vampn-macos`, `vampn-windows`. Для iOS и macOS можно указать один Mac. На каждом исполнителе положите `worker.py` и `transfer.py` в `vampn-ci` в домашнем каталоге. В неинтерактивном SSH должны работать `python3` версии 3.9 или новее и инструменты сборки. На Windows используйте настоящий `python3.exe`. Отключите вывод приветствий в stdout. По SSH передаются ZIP с выбранным каталогом Git и ZIP с результатами. Логи пишутся в stderr.

* Android: Linux или macOS, Node 22, npm, JDK 17 или совместимый, Android SDK 37, NDK 27.1.12297006, `ANDROID_HOME`, Go для версий с AmneziaWG. В `master` на `67098287` версия и debug-подпись жёстко заданы в Gradle. Файл `vampn-test.apk` нельзя распространять поверх подписанного канала.
* iOS: macOS, Xcode с iPhoneOS SDK, Ruby, Bundler, Node 22, npm, zip и Go для версий с расширением. IPA без подписи.
* macOS: Mac ARM64, Xcode, .NET 10, Git, Go 1.25.5. Пакеты используют ad-hoc подпись приложения.
* Windows: Windows x64, Git, Go 1.25.5, .NET 10, Inno Setup 6 в `Program Files (x86)`. Wintun проверяется по SHA-256. Ревизия amnezia-box закреплена в `worker.py`.

Для настольных сборок тег должен указывать на коммит `master` с каталогом `desktop`. При отсутствии проекта контроллер сообщает `missing in tagged master` и продолжает сборку доступных платформ. Не подмешивает другие ветки.

Если проект содержит `desktop/ui/package.json`, исполнителям Windows и macOS нужны Node.js 22 и npm. Контроллер передаёт `desktop`, мобильные исходники и публичную заставку `server/backend/public/vampn/intro.html` из одного коммита. Исполнитель собирает `Ui/index.html` по lock-файлам проекта и проверяет его побайтное совпадение после `dotnet publish`. Для нового окна установщика Windows нужны PowerShell 7 (`pwsh`) и компилятор .NET Framework 4 с WPF. До запуска Inno Setup исполнитель вызывает `desktop/installer/windows/ui/build.ps1`. При изменении кода исполнителя обновите `worker.py` на всех сборочных машинах.

## Установка в домашнем каталоге homeserv

Рабочий каталог `~/.local/share/vampn-build/` с правами 700. Код в `bin/`, данные в `state/`, ключ чтения GitHub в `keys/github`, проверенный ключ хоста в `keys/known_hosts`. Запуск от владельца каталога через cron:

```cron
*/5 * * * * /bin/sh "$HOME/.local/share/vampn-build/bin/check.sh"
```

Для проверки без сборки выполните `bin/check.sh --preview` и прочитайте `last-check.log`. При отсутствии `keys/<платформа>.enabled` контроллер оставляет файл `.pending`. Включайте платформу только после проверки изолированного SSH-исполнителя и ограничения прав создания тегов. Обрабатываются только действующие теги. Удалённый тег останавливает дальнейшую обработку без очистки файлов.

Для доставки используйте отдельную учётную запись с доступом только к `https://share.litewms.ru/releases/vampn/master/`. В `keys/webdav` одна строка `логин:пароль`, права 600. Не используйте общую учётную запись ТСД. Следующая проверка после сборки загружает файлы в `releases/vampn/master/ВЕРСИЯ/` с `commit.txt` и отдельными `.sha256`. Тестовый Android сохраняет имя `vampn-test.apk`. После обратного чтения контроллер отмечает платформу как `.delivered`. Ошибки передачи повторяются без новой сборки. Существующие файлы с другим содержимым блокируют доставку. Автоудаления и публичной раздачи нет.

## Локальный Android на Debian

При наличии `keys/android.local` и `keys/android.enabled` контроллер передаёт архив каталога `mobile` скрипту `bin/android.sh`. Для проверки без тега подайте ZIP из `git archive --format=zip <SHA> mobile` на стандартный ввод скрипта с аргументом версии. Стандартный вывод содержит ZIP с тестовым APK. Вывод ошибок направляйте в отдельный журнал.

Установите инструменты Linux x64 в `android-tools/`: JDK 21 в `java/`, JDK 17 для плагина React Native в `java17/`, Node 22 в `node/`, Android SDK в `sdk/` с платформой 37.0, Build Tools 37.0.0 и 36.0.0, CMake 3.22.1 и NDK 27.1.12297006. Пакеты SDK должны содержать `package.xml`, поскольку каталог подключается только для чтения. Понадобятся Bubblewrap и пользовательский менеджер systemd, доступный после выхода из SSH. Проверьте `loginctl show-user "$USER" -p Linger` и доступ к пользовательской шине. Включение linger затрагивает все пользовательские службы этой учётной записи.

В `android-cache/gradle/gradle.properties` задайте `org.gradle.java.installations.paths=/tools/java17,/tools/java`, `org.gradle.java.installations.auto-download=false` и `org.gradle.workers.max=2` отдельными строками. При недоступности зеркала React Native задайте `react.internal.mavenLocalRepo=/tools/rn-maven` и поместите проверенные файлы POM, Gradle Module Metadata и Release AAR в `android-tools/rn-maven` по структуре Maven. Для `67098287` используются `com.facebook.react:react-android:0.88.1` и `com.facebook.hermes:hermes-android:260318099.0.5`.

Сборка ограничена двумя ядрами, 8 ГБ ОЗУ, 512 МБ подкачки и 400 задачами. Она видит только инструменты, системные библиотеки, файлы разрешения имён, сертификаты, рабочие скрипты и отдельный кеш `android-cache`. Сеть общая с хостом, кеш сохраняется между сборками. Запускайте только доверенный код. Для выключения местной сборки сначала уберите `keys/android.enabled`.

## Кросс-сборка Windows на Debian

Для `keys/windows.local` и `keys/windows.enabled` нужен `bin/windows.sh`. Он использует Node из `android-tools/node`, отдельный `windows-cache` и такие же лимиты, как Android. В `desktop-tools` нужны `go` версии 1.25.5, `dotnet` с SDK 10.0.405, `net48` с DLL из подписанного NuGet `Microsoft.NETFramework.ReferenceAssemblies.net48` 1.0.3 и `inno.exe` из Inno Setup 7.1.1 x64 (SHA-256 `8a5a6711c3766a6e5fb74f280ba0e3551e719ce94538d901fdbd1f8f9920b3f0`).

В `desktop-tools/wine` распакованы пакеты Debian 13 для amd64: wine64, libwine, libz-mingw-w64, libcapi20-3t64, libxkbregistry0 и xvfb. Поместите `i386-windows` из libwine для i386 той же версии в `usr/lib/x86_64-linux-gnu/wine/` рядом с `x86_64-windows`. Нужны системные `xauth` и `xkbcomp`. Временный профиль Wine создаётся заново для каждой сборки. В Linux окно установщика компилирует Roslyn. При изменении `ui/build.ps1` проверьте соответствие ресурсов функции `cross_setup`. Тесты конфигурации запускают Linux-ядро той же ревизии. Установку, службу и VPN проверяйте отдельно на Windows.

## Очередь на личном Mac

`apple.py` читает те же теги напрямую из GitHub после входа пользователя и каждые 900 секунд через `ru.litewms.vampn.apple`. В `~/Library/Application Support/vampn-build` находятся `bin`, `tools`, `state`, `queue.log` и `queue-errors.log`. Нужен доступ по SSH к GitHub. При выключенном Mac тег должен оставаться в репозитории до следующей проверки. Очередь Mac независима от серверной. Файлы `.pending` на сервере не отражают результат на Mac.

Сборка выполняется с правами пользователя после подтверждения коммита. При отказе или таймауте остаётся `state/releases/ВЕРСИЯ/ПЛАТФОРМА.hold`. Чтобы повторить запрос, переименуйте этот файл. При нехватке 12 ГБ свободного места запуск откладывается. Для остановки очереди используйте `launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/ru.litewms.vampn.apple.plist"` и переместите plist за пределы LaunchAgents.

Для ручной доставки на Mac выполните `python3 "$HOME/Library/Application Support/vampn-build/bin/relay.py" 2.0.0 ios`, заменив версию и платформу. Для Android и Windows скрипт получает файлы по SSH с homeserv, ключ хоста проверяется по `known_hosts` в каталоге очереди. Без `--upload` скрипт только сверяет привязку к действующему тегу. С `--upload` он запрашивает пароль WebDAV в терминале, проверяет SHA-256, записывает командные файлы и читает их обратно. Пароль остаётся в памяти процесса. Ручная доставка не меняет отметки контроллера и публичный OTA.

В `desktop-tools/wintun-0.14.1.zip` можно положить официальный архив Wintun. Перед распаковкой исполнитель всегда сверяет SHA-256 с `WINTUN_SHA`. В Bubblewrap `windows.sh` создаёт временный `/etc/passwd` с одним пользователем `builder`, чтобы NuGet мог определить каталог блокировок.

## Доставка через Mac

Пользовательская служба `ru.litewms.vampn.delivery` запускает `mac_delivery.py` при входе на Mac. Раз в 15 минут она сверяет действующие теги GitHub, первую родительскую цепочку `master` и SHA в локальной очереди. Удалённые теги и конфликтующие SHA пропускает. Для Android и Windows служба получает файлы с homeserv по SSH. Ключ хоста закреплён в `known_hosts`. Скрипт `bin/ask-ssh.sh` должен быть исполняемым. При необходимости он запрашивает пароль SSH. Соединение закрывается через 30 минут простоя.

При первой доставке служба запрашивает пароль WebDAV через защищённое поле и держит данные авторизации в памяти процесса. После отмены или HTTP 401/403 следующий запрос возможен через час. Пароль не записывается на диск и не пересылается на homeserv. Служба проверяет SHA-256 и читает результат с WebDAV. При успехе сохраняет локальную отметку `.delivered`. Одновременная работа с серверной доставкой не требуется. Журналы находятся в `delivery.log` и `delivery-errors.log`. Чтобы выгрузить службу и очистить пароль из памяти, выполните `launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/ru.litewms.vampn.delivery.plist"`. Для отключения автозапуска перенесите plist за пределы LaunchAgents.

## Альтернатива для Linux с systemd

Создайте отдельного пользователя и группу `vampn-build` с домашним каталогом `/var/lib/vampn-build`. Установите Git, OpenSSH client и Python 3.9+. Под этим пользователем настройте `~/.ssh/config`, проверенные ключи хостов в `known_hosts`, отдельный ключ GitHub только для чтения репозитория и SSH-доступ к исполнителям. Не используйте пересылку SSH-агента. Проверьте доступ без ввода пароля. Из каталога `ci/homesrv`:

```sh
sudo install -d -m 755 /opt/vampn-build
sudo install -m 644 controller.py transfer.py storage.py /opt/vampn-build/
sudo install -m 644 vampn-build.service vampn-build.timer /etc/systemd/system/
sudo systemd-analyze verify /etc/systemd/system/vampn-build.{service,timer}
sudo -u vampn-build -H python3 -B /opt/vampn-build/controller.py --state /var/lib/vampn-build/state --preview
sudo systemctl daemon-reload
sudo systemctl enable --now vampn-build.timer
sudo journalctl -u vampn-build.service
```

Файлы и `SHA256SUMS` появляются в `/var/lib/vampn-build/state/releases/ВЕРСИЯ/ПЛАТФОРМА/` после успешной сборки. Файлы настроек из раздела выше разместите в `/var/lib/vampn-build/keys/`. Параллельные запуски исключены блокировкой. Ошибка исполнителя записывается рядом в `ПЛАТФОРМА.failed`. Для повторной попытки после устранения причины переместите только этот файл за пределы каталога версии. Успешные результаты сохраняются. Остановка проверки: `sudo systemctl disable --now vampn-build.timer`.

Проверки без подключения к рабочему серверу: `python3 -B -m unittest -v` из `ci/homesrv`.
