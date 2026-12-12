# Ночная сцена веб-админки

Исходники: `night.js` (сцена, вход, события) и `creature.js` (крылан-вампир). В браузер идёт собранный файл
`public/vampn/night.js` (three.js внутри, лицензия MIT сохранена в конце файла). Пересобрать после правки:

    npm i three@0.187.0 esbuild           # в любом временном каталоге
    NODE_PATH=<тот каталог>/node_modules <тот каталог>/node_modules/.bin/esbuild resources/night/night.js \
      --bundle --format=esm --minify --target=es2020 --legal-comments=eof --outfile=public/vampn/night.js
