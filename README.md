# vampn

Mobile app lives in [`mobile/`](mobile). Server-side code can be added later beside that folder.

GitHub Actions:

- [`.github/workflows/android.yml`](.github/workflows/android.yml) builds debug and release APKs on the React Native community Android image.
- [`.github/workflows/ios.yml`](.github/workflows/ios.yml) builds the iOS app on a macOS runner.

## Версии

Номер версии ставит сборка, руками его нигде не пишут. Он виден внизу «Настроек», в окне установщика и на vampn.ru рядом со «Скачать».

- Каждую новую сборку выкладывать на сайт только так: `server\site\publish.ps1 <файл сборки>`. Номер на сайте меняется сам, из имени файла.
- Файл на сайте никого не обновляет. Обновление у всех, у кого стоит vampn, запускает тег `desktop-vX.Y.Z` или `mobile-vX.Y.Z`: только с прямого разрешения владельца.
