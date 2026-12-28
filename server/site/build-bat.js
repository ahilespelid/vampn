// Крылан для сайта: тот же, что в приложении (mobile/src/sky). После правки puppet.ts или festive.ts:
//   node server/site/build-bat.js
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../..');
const script = file => {
  const code = /String\.raw`([\s\S]*?)`;/.exec(fs.readFileSync(path.join(root, 'mobile/src/sky', file), 'utf8'));
  if (!code) {
    throw new Error('нет скрипта в ' + file);
  }
  return code[1].replace(/\r\n/g, '\n').trim();
};
fs.copyFileSync(path.join(root, 'mobile/design/bat/still.webp'), path.join(root, 'site/bat.webp'));
const out = "// Крылан из приложения - собран server/site/build-bat.js, руками не править.\nvar BAT_ART = {still: 'bat.webp'};\n"
  + script('festive.ts') + '\n' + script('puppet.ts') + '\n';
fs.writeFileSync(path.join(root, 'site/bat.js'), out);
console.log(`bat.js ${Math.round(out.length / 1024)} КБ`);
