# vampn

Мобильное приложение для пользователей VPN vampn.

- **Вход по коду.** Приложение спрашивает почту, на неё приходит код из 4 цифр (10 минут, 6 попыток, затем блокировка на час). Входят только те, чья почта есть в списке пользователей vampn.
- **Роли.** Суперадмин (`ahilespelid`) видит список пользователей, добавляет и отзывает их, меняет роль, почту, «без подписки» и срок подписки (продлить на 1, 3 или 12 месяцев, до даты, снять срок, снять подписку), меняет IP принудительно и управляет аварийным каналом. Обычный пользователь видит статистику, управляет службой (смена IP, перезагрузка), получает свои ключи и уведомления. Списка пользователей у него нет.
- **Ключи.** Новый ключ приходит на почту и в приложение: при закрытом приложении push, при открытом уведомление появляется сразу: приложение держит живой поток (SSE, `src/sse.ts`) с сервером и по событию перечитывает список; если потока нет (обрыв, сервер без этой возможности), список опрашивается раз в 15 секунд, а поток переподключается сам. История выдачи и статусы (на почте, доставлено, прочитано) хранятся на сервере.
- **Токен сессии** лежит в защищённом хранилище (`react-native-keychain`: Keychain на iOS, Keystore на Android, модуль `src/secureToken.ts`), а не в AsyncStorage; в AsyncStorage остаются адрес сервера, тема и данные пользователя. Токен прежней версии из AsyncStorage переносится в хранилище при первом запуске. На iOS запись не уходит в iCloud и переносимые копии, а после переустановки приложения (keychain удаление переживает) лишний токен стирается при запуске. Если хранилище недоступно (Expo Go) или не приняло запись, токен остаётся в AsyncStorage, как раньше, чтобы вход не терялся.
- **Оформление** как у сайта vampn (с 20.12.2026): ночь - тёмно-кровавый фон с заревом и звёздами (`src/night.tsx`), слоновая кость, золото и кровь, заголовки Cormorant Garamond, знак - крылан. Светлая тема - только по выбору в настройках.
- **Заставка при запуске** - та же, что на сайте: крылан летит от луны, проступает стих, встаёт надпись vampn, затем открывается приложение (нажатие пропускает). Это страница `src/intro/introHtml.js` в WebView (`react-native-webview`), собранная из `server/backend/resources/night` (`build.sh`); работает без сети. Стих берётся с сервера (`/v1/epigraph`, без входа) и запоминается на следующий запуск. Выключается в настройках, там же «показать заставку».
- **Ключи v2.** Выпускаете сами до трёх, принимаете от других сколько угодно. Свой ключ можно отозвать (не работает, пока не вернёте) и вернуть, удалить свой или отданный другу (место освобождается), отданный - отозвать у друга; любой - закрепить звёздочкой и подписать своими словами. Суперадмин в «Людях» отзывает, возвращает и удаляет любой ключ; удалённые и заменённые свёрнуты в историю. Передать - QR-кодом, файлом .vampn или ссылкой https://…/share/КОД (7 дней, один раз; на Android ссылка открывает vampn, без него - кабинет на сайте), по почте. Ключ друга - сканом QR, файлом .vampn («выбрать файл», «открыть с помощью» или «поделиться» в vampn), кодом или ссылкой. Для AmneziaVPN - ключ (токен), QR и файл .conf. Файлы - нативный модуль `NativeVampnFiles` (Android: FileProvider, выбор файла, VIEW/SEND; iOS: меню «Поделиться» и выбор файла).
- **Автообновление (Android).** Приложение само узнаёт о новой версии через свой сервер (`/v1/app/latest`; сервер берёт APK из выпуска `mobile-vX.Y.Z` на GitHub и проверяет SHA-256), качает её, сверяет SHA-256, пакет, подпись и номер версии и ставит поверх, когда приложение свернули: на Android 12+ без вопросов, на старых - одно «Установить». Включённый VPN после обновления поднимается снова (`update/ResumeService`). Нативный модуль `NativeVampnUpdate`, в настройках - выключатель и «проверить». Выпуск: `git tag -a mobile-v1.1.0 -m "что нового"` и push тега (`.github/workflows/mobile-release.yml`). На iPhone без App Store или TestFlight приложение само не обновляется.
- **Шрифты** support (IBM Plex Sans и Mono, Doto, DotGothic16) и Cormorant Garamond (заголовки, SIL OFL 1.1) лежат файлами в `android/app/src/main/assets/fonts` и `ios/vampn/Fonts` (на iOS ещё `UIAppFonts` в `Info.plist` и ресурсы в `project.pbxproj`). Имя файла равно PostScript-имени шрифта, поэтому одно имя работает на обеих платформах. Жирность задаётся семейством (`fontStyle` в `src/theme.ts`), а не `fontWeight`: на Android со своим шрифтом `fontWeight` подменил бы шрифт системным. В Expo Go файлов нет, там остаются системные шрифты. DotGothic16 лежит в сборке, но стилей с ним пока нет.
- **Иконка** приложения: точечные дуги, расходящиеся от красной точки, на светлом фоне. Исходники лежат в `assets/icon` (`icon.svg` для iOS, `adaptive-foreground.svg` для слоя адаптивной иконки Android). На Android это `mipmap-*/ic_launcher*.png` (обычная, круглая и передний слой), `mipmap-anydpi-v26` и `-v33` (адаптивная иконка; в `v33` ещё монохромный слой для тематических иконок) и цвет фона в `values/colors.xml`. На iOS это файлы `Icon-*.png` в `AppIcon.appiconset`, без прозрачности. PNG получены из SVG через `sharp`; если менять рисунок, их надо собрать заново по всем размерам.
- **Сервер.** Адрес API по умолчанию `https://vamp.new.litewms.ru`; на экране входа и в «ещё» его можно заменить своим.

Серверная часть лежит в `../server/api` (FastAPI, база Percona), описание: `../server/api/README.md`.

Не сделано: push-уведомления при закрытом приложении (нужны Firebase для Android и сертификат Apple Developer для iOS), точечный фон.

В коде остались прежние модули прямого управления через SSH и Telegram (`src/ssh.ts`, `src/agent.ts`, `src/telegram.ts`, `src/buttonState.ts`, нативный модуль `NativeVampnSsh`). Новые экраны ими не пользуются.

## Android

```sh
cd mobile
npm install
npm run android
```

Release APK:

```sh
cd mobile/android
./gradlew assembleRelease
```

The APK is `android/app/build/outputs/apk/release/app-release.apk`. The debug keystore signs release builds so CI can assemble them. Replace that before shipping.

## Mac / iOS

On a Mac, with Xcode:

```sh
cd mobile
npm install
bundle install
cd ios && bundle exec pod install && cd ..
npm run ios
```

## Expo Go

On the phone, in Debian under UserLand:

```sh
command -v git >/dev/null 2>&1 || { apt-get update && apt-get install -y git; }; git clone https://github.com/ahilespelid/vampn.git 2>/dev/null || git -C vampn pull; cd vampn/mobile && sh setup-expo.sh
```

The script installs Node.js 22 if it is missing, installs dependencies and Expo, and starts the dev server on port 8081. Open the printed `exp://` link in Expo Go on the same phone.

Вход, роли, ключи и управление работают и там: им нужен только доступ к API. SSH не работает: в Expo Go нет модуля `NativeVampnSsh`.

## Tests

```sh
cd mobile
npm test
```
