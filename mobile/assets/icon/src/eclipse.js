// node mobile/assets/icon/src/eclipse.js: рисует пять картинок значка в mobile/assets/icon (нужен Chrome)
const {spawn} = require('child_process'), fs = require('fs'), path = require('path'), os = require('os');
const w = t => new Promise(r => setTimeout(r, t));
(async () => {
  const c = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9379', '--user-data-dir=' + path.join(os.tmpdir(), 'vampn-icon'), 'file:///' + path.join(__dirname, 'eclipse.html').replace(/\\/g, '/')]);
  let t; for (let i = 0; i < 40 && !t; i++) { await w(250); t = await fetch('http://127.0.0.1:9379/json').then(r => r.json()).then(l => l.find(x => x.type === 'page')).catch(() => 0); }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const wait = {}; ws.onmessage = e => { const m = JSON.parse(e.data); m.id && wait[m.id](m.result); };
  const J = x => new Promise(r => { wait[++id] = m => r(m.result.value); ws.send(JSON.stringify({id, method: 'Runtime.evaluate', params: {expression: x, returnByValue: true}})); });
  for (let i = 0; i < 100 && await J('document.title') !== 'готово'; i++) await w(300);
  for (const k of ['full', 'small', 'tiny', 'round', 'android']) fs.writeFileSync(path.join(__dirname, '..', k + '.png'), Buffer.from((await J(`FILES['${k}']`)).split(',')[1], 'base64'));
  c.kill(); process.exit();
})();
