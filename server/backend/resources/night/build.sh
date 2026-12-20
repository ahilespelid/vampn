#!/usr/bin/env bash
# Сборка ночной сцены vampn из resources/night:
#   public/vampn/night.js    - сцена сайта (модуль, three.js внутри);
#   public/vampn/intro.html  - заставка приложений: сцена, стили и шрифт внутри одного файла, работает без сети
#                              (desktop берёт этот файл при сборке);
#   mobile/src/intro/introHtml.js - та же заставка строкой для мобильного приложения;
#   public/vampn/cabinet.js  - кабинет на сайте (resources/cabinet).
# Нужен только node: three и esbuild ставятся во временный каталог и потом удаляются.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
backend=$(cd "$here/../.." && pwd)
repo=$(cd "$backend/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf -- "${tmp:?}"' EXIT

(cd "$tmp" && npm i --silent --no-audit --no-fund three@0.187.0 qrcode-generator@2.0.4 esbuild >/dev/null)
esb="$tmp/node_modules/.bin/esbuild"
export NODE_PATH="$tmp/node_modules"
"$esb" "$here/night.js" --bundle --format=esm --minify --target=es2020 --legal-comments=eof --log-level=warning \
  --outfile="$backend/public/vampn/night.js"
"$esb" "$here/night.js" --bundle --format=iife --minify --target=es2020 --legal-comments=eof --log-level=warning \
  --outfile="$tmp/intro.js"
"$esb" "$backend/resources/cabinet/cabinet.js" --bundle --format=esm --minify --target=es2020 --legal-comments=eof --log-level=warning \
  --outfile="$backend/public/vampn/cabinet.js"

node --input-type=module - "$here" "$tmp/intro.js" "$backend/public/vampn/intro.html" "$repo/mobile/src/intro/introHtml.js" <<'JS'
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
const [src, js, outHtml, outMobile] = process.argv.slice(2);
const fonts = [
  ['CormorantGaramond-Medium', 500, 'normal'],
  ['CormorantGaramond-MediumItalic', 500, 'italic'],
  ['CormorantGaramond-SemiBold', 600, 'normal'],
  ['CormorantGaramond-Bold', 700, 'normal'],
].map(([f, w, s]) => `@font-face { font-family: 'Cormorant Garamond'; font-weight: ${w}; font-style: ${s}; font-display: block; `
  + `src: url(data:font/woff2;base64,${readFileSync(join(src, 'fonts', f + '.woff2')).toString('base64')}) format('woff2'); }`).join('\n');
const put = (text, mark, value) => {
  if (!text.includes(mark)) {
    throw new Error('нет метки ' + mark);
  }
  return text.split(mark).join(value);
};
let html = readFileSync(join(src, 'intro.html'), 'utf8');
html = put(html, '/*FONTS*/', fonts);
html = put(html, '/*INTRO_CSS*/', readFileSync(join(src, 'intro.css'), 'utf8'));
html = put(html, '/*INTRO_JS*/', readFileSync(js, 'utf8').replace(/<\/script/gi, '<\\/script').trim());
writeFileSync(outHtml, html);
mkdirSync(dirname(outMobile), {recursive: true});
writeFileSync(outMobile, '// Заставка vampn (крылан, эпиграф, надпись vampn) - собрана server/backend/resources/night/build.sh, руками не править.\n'
  + 'export default ' + JSON.stringify(html) + ';\n');
console.log(`intro.html ${Math.round(html.length / 1024)} КБ`);
JS
