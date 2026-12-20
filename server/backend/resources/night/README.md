# Ночная сцена и заставка vampn

Исходники:
- `night.js` (сцена, вход, события) и `creature.js` (крылан-вампир);
- `intro.css` - стили заставки (сцена под страницей, эпиграф, надпись vampn), общие для сайта и приложений;
- `intro.html` - заготовка заставки для приложений (сцена, стили и шрифт Cormorant Garamond из `fonts/` внутри одного файла);
- `../cabinet/` - кабинет на сайте (`/`), работает через API `/v1`, как приложения.

Собранные файлы:
- `public/vampn/night.js` - сцена сайта (админка и кабинет, three.js внутри, лицензия MIT в конце файла);
- `public/vampn/intro.html` - заставка приложений: desktop берёт файл при сборке, мобильное - копию строкой
  `mobile/src/intro/introHtml.js`;
- `public/vampn/cabinet.js` - кабинет.

Пересобрать всё после правки (нужен только node):

    bash resources/night/build.sh

Заставка в приложении: после надписи vampn страница шлёт приложению `vampn:intro-done` (мостом окна или переходом
на `vampn-intro://done`); эпиграф приложение подставляет между метками `EPIGRAPH` или зовёт `window.vampnSetEpigraph(...)`
до конца полёта крылана. Шрифт - Cormorant Garamond (SIL OFL 1.1, `fonts/OFL.txt`).
