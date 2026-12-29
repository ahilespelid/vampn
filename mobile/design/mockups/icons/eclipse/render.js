// node render.js [страница] [лист] [папка] [ширина]: снимает лист в mockups/ и значки в папку
const {spawn} = require('child_process'), fs = require('fs'), path = require('path'), os = require('os');
const [page = 'eclipse.html', sheet = '17-icons-eclipse.png', out = 'out', width = 1600] = process.argv.slice(2);
const w = t => new Promise(r => setTimeout(r, t));
(async () => {
  const c = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9378', '--user-data-dir=' + path.join(os.tmpdir(), 'vampn-eclipse'), '--allow-file-access-from-files', '--hide-scrollbars', '--window-size=1600,2300', 'file:///' + path.join(__dirname, page).replace(/\\/g, '/')]);
  let t; for (let i = 0; i < 40 && !t; i++) { await w(250); t = await fetch('http://127.0.0.1:9378/json').then(r => r.json()).then(l => l.find(x => x.type === 'page')).catch(() => 0); }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const wait = {}; ws.onmessage = e => { const m = JSON.parse(e.data); m.id && wait[m.id](m.result); };
  const S = (method, params = {}) => new Promise(r => { wait[++id] = r; ws.send(JSON.stringify({id, method, params})); });
  const J = async x => (await S('Runtime.evaluate', {expression: x, returnByValue: true})).result.value;
  for (let i = 0; i < 100 && await J('document.title') !== 'готово'; i++) await w(400);
  console.log(await J('document.title+" "+document.body.scrollHeight'));
  await w(500);
  const h = await J('Math.ceil(document.body.getBoundingClientRect().height)');
  await S('Emulation.setDeviceMetricsOverride', {width: +width, height: h, deviceScaleFactor: 1, mobile: false}); await w(300);
  fs.writeFileSync(path.join(__dirname, '../../' + sheet), Buffer.from((await S('Page.captureScreenshot')).data, 'base64'));
  fs.mkdirSync(path.join(__dirname, out), {recursive: true});
  for (const k of JSON.parse(await J('JSON.stringify(Object.keys(FILES))'))) fs.writeFileSync(path.join(__dirname, out, k + '.png'), Buffer.from((await J(`FILES['${k}']`)).split(',')[1], 'base64'));
  await S('Browser.close'); c.kill(); process.exit();
})();
