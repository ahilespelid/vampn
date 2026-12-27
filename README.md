# vampn

Одно приложение для Windows, Mac и телефонов, сервер с админкой и сайт. Всё в этом репозитории:

| Что | Папка | Где работает |
|---|---|---|
| Экраны приложения (общие для всех) и телефоны | [`mobile/`](mobile/README.md) | vampn.ru |
| Программа для Windows и Mac | [`desktop/`](desktop/README.md) | vampn.ru |
| Сервер, личный кабинет и админка | [`server/backend/`](server/backend/README.md) | vamp.new.litewms.ru |
| Программа `vampn` на самом сервере (ячейки, ключи) | [`server/vampn/`](server/vampn/README.md) | homeserv, `/usr/local/sbin/vampn` |
| Сайт | `site/`, его настройки `server/site/` | vampn.ru |

Отправка в GitHub сама ничего не выкладывает ни на сервер, ни на сайт.
Реквизиты и ссылки сайта - только в `site/site.js`. Готовые установщики в гит не кладём, они лежат на сайте в `download/`.

GitHub Actions:

- [`.github/workflows/android.yml`](.github/workflows/android.yml) builds debug and release APKs on the React Native community Android image.
- [`.github/workflows/ios.yml`](.github/workflows/ios.yml) builds the iOS app on a macOS runner.

## Версии

Номер версии ставит сборка, руками его нигде не пишут. Он виден внизу «Настроек», в окне установщика и на vampn.ru рядом со «Скачать».

- Каждую новую сборку выкладывать на сайт только так: `server\site\publish.ps1 <файл сборки>`. Номер на сайте меняется сам, из имени файла.
- Файл на сайте никого не обновляет. Обновление у всех, у кого стоит vampn, запускает тег `desktop-vX.Y.Z` или `mobile-vX.Y.Z`: только с прямого разрешения владельца.
