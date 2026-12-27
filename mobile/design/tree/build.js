// Готовит картинки новогодней ёлки: node mobile/design/tree/build.js (нужен Chrome; после правки art.js или меха в puppet.ts)
const {execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mobile = path.resolve(__dirname, '../..');
const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const puppet = /String\.raw`([\s\S]*?)`;/.exec(fs.readFileSync(path.join(mobile, 'src/sky/puppet.ts'), 'utf8'))[1];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vampn-tree-'));
const page = path.join(dir, 'tree.html');
// 5.4 точки на единицу: ёлка ростом 670 точек, хватает самым чётким экранам
fs.writeFileSync(page, `<!DOCTYPE html><meta charset="utf-8"><body><script>${puppet}${fs.readFileSync(path.join(__dirname, 'art.js'), 'utf8')};document.body.textContent = '@@' + bake(${process.env.TREE_SCALE || 3.9}) + '@@';</script></body>`);
const dom = execFileSync(chrome, ['--headless=new', '--user-data-dir=' + path.join(dir, 'chrome'), '--no-first-run', '--virtual-time-budget=20000', '--dump-dom', 'file:///' + page.replace(/\\/g, '/')], {encoding: 'utf8', maxBuffer: 1 << 27, stdio: ['ignore', 'pipe', 'ignore']});
const json = dom.split('@@').find(q => q.startsWith('{'));
if (!json) {
  throw new Error('ёлка не нарисовалась');
}
JSON.parse(json);
fs.writeFileSync(path.join(mobile, 'src/sky/treeArt.js'), '// Картинки ёлки - собраны mobile/design/tree/build.js, руками не править.\nexport default ' + json + ';\n');
console.log(`treeArt.js ${Math.round(json.length / 1024)} КБ`);
