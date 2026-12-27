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
- Файл на сайте никого не обновляет. Обновление у всех, у кого стоит vampn, запускает только `server\site\release.ps1 <файл> 'Что нового' -ToEveryone`: только с прямого разрешения владельца. Без `-ToEveryone` команда лишь показывает, что изменится.
- Для выпуска нужен номер из трёх чисел, больше прежнего: 0.2.3 после 0.2.2.38. Для Android и код сборки (`vampnVersionCode`) должен быть больше, чем у всех прежних APK, иначе телефон не поставит.
- Проверить обновление на одном компьютере до выпуска всем: та же команда с `-OnlyFor <адрес>` (адрес, каким его видит сервер vampn). Пробный выпуск живёт сутки.
- Как это работает: выпуск записан в `download/release.json` на vampn.ru, сервер vampn читает его, сверяет файл и раздаёт приложениям. GitHub для обновления не нужен.
