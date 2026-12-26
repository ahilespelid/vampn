// Собирает заставку мобильного приложения одним файлом: node mobile/design/intro/build.js
const fs = require('fs');
const path = require('path');
const mobile = path.resolve(__dirname, '../..');
const fonts = path.resolve(mobile, '../server/backend/resources/night/fonts');
const put = (text, mark, value) => {
  if (!text.includes(mark)) {
    throw new Error('нет метки ' + mark);
  }
  return text.replace(mark, () => value);
};
const face = [
  ['CormorantGaramond-MediumItalic', 500, 'italic'],
  ['CormorantGaramond-SemiBold', 600, 'normal'],
]
  .map(([f, w, s]) => `@font-face { font-family: 'Cormorant Garamond'; font-weight: ${w}; font-style: ${s}; font-display: block; src: url(data:font/woff2;base64,${fs.readFileSync(path.join(fonts, f + '.woff2')).toString('base64')}) format('woff2'); }`)
  .join('\n');
let html = fs.readFileSync(path.join(__dirname, 'page.html'), 'utf8');
html = put(html, '/*FONTS*/', face);
// крылан рисуется на WebGL; если его нет, вместо фигурки - снимок design/bat/still.webp. Строкой для живого шара (batArt.js) и для заставки
const art = JSON.stringify({still: 'data:image/webp;base64,' + fs.readFileSync(path.join(mobile, 'design/bat/still.webp')).toString('base64')});
fs.writeFileSync(path.join(mobile, 'src/sky/batArt.js'), '// Снимок крылана на случай без WebGL - собран mobile/design/intro/build.js, руками не править.\nexport default ' + art + ';\n');
// ёлка главного экрана: картинка и места огоньков на ней (доли ширины и высоты)
const tree = JSON.stringify({src: 'data:image/webp;base64,' + fs.readFileSync(path.join(mobile, 'design/tree/tree.webp')).toString('base64'), lights: JSON.parse(fs.readFileSync(path.join(mobile, 'design/tree/lights.json'), 'utf8'))});
fs.writeFileSync(path.join(mobile, 'src/sky/treeArt.js'), '// Ёлка главного экрана - собрана mobile/design/intro/build.js, руками не править.\nexport default ' + tree + ';\n');
html = put(html, '/*ART*/', 'var BAT_ART = ' + art + ';');
// наряд и крылан лежат в приложении (src/sky): они общие с живым шаром
for (const [mark, file] of [['/*FESTIVE*/', 'festive.ts'], ['/*PUPPET*/', 'puppet.ts']]) {
  const code = /String\.raw`([\s\S]*?)`;/.exec(fs.readFileSync(path.join(mobile, 'src/sky', file), 'utf8'));
  if (!code) {
    throw new Error('нет скрипта в ' + file);
  }
  html = put(html, mark, code[1]);
}
html = put(html, '/*SCENE*/', fs.readFileSync(path.join(__dirname, 'scene.js'), 'utf8').replace(/<\/script/gi, '<\\/script'));
fs.writeFileSync(
  path.join(mobile, 'src/intro/introHtml.js'),
  '// Заставка приложения - собрана mobile/design/intro/build.js, руками не править.\nexport default ' + JSON.stringify(html.replace(/\r\n/g, '\n')) + ';\n',
);
console.log(`introHtml.js ${Math.round(html.length / 1024)} КБ`);
