// node make.js СНИМОК_ЭКРАНА_ВХОДА.png: собирает ../23-buttons.html (живой, всё внутри) и снимает ../23-buttons.png
const fs = require('fs'), path = require('path'), os = require('os'), {execFileSync} = require('child_process');
const b64 = f => fs.readFileSync(f).toString('base64'), site = path.join(__dirname, '../../../../site/fonts/');
const X = [
  ['eclipse', 'Затмение', 'Чёрная кнопка с горящим краем и вспышкой, прямо как новый значок', 'край загорается целиком'],
  ['horizon', 'Горизонт', 'Графитовая плашка, из-под нижней кромки встаёт свет', 'свет поднимается выше'],
  ['glass', 'Стекло', 'То же тёмное стекло, что у большой кнопки VPN', 'стекло наливается светом'],
  ['mono', 'Монолит', 'Один ровный цвет, без эффектов. Самая строгая', 'темнеет'],
  ['disc', 'Диск', 'Слово слева, справа цветной диск со стрелкой', 'диск загорается, стрелка сдвигается'],
  ['cut', 'Срез', 'Косые углы, как срезы букв в слове vampn', 'срезы раскрываются шире'],
  ['orbit', 'Орбита', 'Тонкое кольцо, по нему идёт огонёк. Пока ждём, он бежит по кругу', 'внутри становится светлее'],
  ['steel', 'Металл', 'Светлый металл, как новые иконки, с красной точкой', 'металл темнеет'],
  ['phase', 'Фаза', 'Слева серп света, как у молодой луны', 'серп заполняет всю кнопку'],
  ['thread', 'Нить', 'Нить от шара входит сверху и растекается по контуру', 'контур загорается весь'],
];
const arrow = '<i class="ar"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M6 12h12m-5-5 5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></i>';
const btn = (k, t, {side, note, st = ''} = {}) => `<button class="b ${k} ${side ? 'side' : 'main'} ${st} ${note ? 'tall' : ''}"${st.includes('dis') ? ' disabled' : ''}><span>${st.includes('busy') && k !== 'orbit' && k !== 'disc' ? '<u></u>' : ''}${t}</span>${note ? `<small>${note}</small>` : ''}${k !== 'disc' ? '' : st.includes('busy') ? '<i class="ar"><u></u></i>' : arrow}</button>`;
const card = ([k, name, idea, press], n) => `<section><h2><b>${n + 1}</b>${name}</h2><p>${idea}. При нажатии ${press}.</p><div class="row">
<div class="phone dark"><div class="pair">${btn(k, 'Регистрация')}${btn(k, 'Вход', {side: 1})}</div></div>
<div class="demo"><div class="panel dark">${btn(k, 'Скачать QR-код')}${btn(k, 'Продлить', {note: 'от 180 ₽ в месяц'})}<div class="st"><div>${btn(k, 'Нажата', {st: 'pr'})}</div><div>${btn(k, 'Ждём', {st: 'busy'})}</div><div>${btn(k, 'Нельзя', {st: 'dis'})}</div></div></div>
<div class="panel light"><div class="pair">${btn(k, 'Принять')}${btn(k, 'Отказаться', {side: 1})}</div></div></div></div></section>`;
const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>vampn: 10 кнопок вместо клыков</title><style>
@font-face{font-family:P;src:url(data:font/ttf;base64,${b64(site + 'IBMPlexSans-Regular.ttf')})}@font-face{font-family:P;font-weight:600;src:url(data:font/ttf;base64,${b64(site + 'IBMPlexSans-SemiBold.ttf')})}
@property --a{syntax:'<angle>';inherits:false;initial-value:35deg}
*{box-sizing:border-box}body{margin:0;padding:36px;background:#e4e6ec;color:#15151a;font:400 16px/1.4 P;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,680px),1fr));gap:36px 32px;max-width:1500px;margin:auto}
h2{margin:0;font-size:24px;line-height:1.2}h2 b{display:inline-block;min-width:42px;color:#6f6f7c}p{margin:4px 0 14px 42px;color:#4d4d59;min-height:45px}
.row{display:flex;gap:16px;flex-wrap:wrap}.phone{width:360px;height:336px;border-radius:24px;overflow:hidden;position:relative;background:#09090c url(data:image/jpeg;base64,@SHOT@) 0 -430px/360px 780px no-repeat}
.phone:before{content:'';position:absolute;left:0;right:0;top:197px;height:84px;background:#09090c}.phone .pair{position:absolute;left:30px;right:30px;top:198px}
.pair{display:flex;gap:14px}.pair .b{flex:1;padding:0 6px;font-size:16px;min-width:0}
.demo{flex:1;min-width:290px;display:flex;flex-direction:column;gap:12px}.panel{border-radius:24px;padding:22px 18px;display:flex;flex-direction:column;align-items:center;gap:16px}.panel .pair{align-self:stretch}
.dark{background-color:#101014;--text:#f3eee4;--g1:#2a2a32;--g2:#19191e;--line:#4c4c58;--bg:#101014}.light{background:#f4f4f7;--text:#17171c;--g1:#ffffff;--g2:#e6e6ec;--line:#b4b4c0;--bg:#f4f4f7}
.st{display:flex;gap:10px;align-self:stretch}.st div{flex:1;min-width:0}.st .b{width:100%;padding:0 4px;font-size:14px;height:44px;min-width:0}
.b{position:relative;isolation:isolate;border:0;background:none;height:50px;min-width:190px;padding:0 28px;color:#fff;font:600 17px/1.2 P;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;cursor:pointer;transition:.2s;-webkit-tap-highlight-color:transparent;white-space:nowrap}
.b:focus-visible{outline:2px solid #7fb0ff;outline-offset:4px}.b.tall{height:60px}.b small{font:400 13.5px/1.2 P;opacity:.85}.b span{display:flex;gap:8px;align-items:center}.b.side{color:var(--text)}.b.dis{opacity:.42;cursor:default}
.b:before,.b:after{content:'';position:absolute;inset:0;border-radius:inherit;z-index:-1;pointer-events:none;transition:.25s}
u{width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:s .8s linear infinite}@keyframes s{to{transform:rotate(1turn)}}
/* 1 */.eclipse{border-radius:99px;background:#060507;color:#fff4ea!important}
.eclipse:before,.orbit:before,.thread:before{padding:2px;-webkit-mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
.eclipse:before{background:linear-gradient(200deg,#fff3e4 4%,#ff8a96 20%,#e0284a 48%,#5e1424)}.eclipse.main{box-shadow:0 0 20px -3px #e0284aa0,inset 0 0 14px -5px #ff5f7ab0}
.eclipse:after{left:auto;right:17%;top:-7px;width:16px;height:16px;z-index:1;background:radial-gradient(circle,#fff 0 14%,#ffd9cc80 26%,transparent 62%),linear-gradient(90deg,transparent,#fff,transparent) 50%/100% 1px no-repeat,linear-gradient(transparent,#fff,transparent) 50%/1px 100% no-repeat;transform:scale(1.7)}
.eclipse.side:before{background:linear-gradient(200deg,#d6d6df,#6a6a76 40%,#32323b)}.eclipse.side:after{display:none}.eclipse:active:not(.dis),.eclipse.pr{box-shadow:0 0 28px 0 #ff4a6acc,inset 0 0 22px -3px #ff5f7a}.eclipse:active:not(.dis):before,.eclipse.pr:before{background:linear-gradient(200deg,#fff,#ffb3b6 50%,#ff6a80)}
/* 2 */.horizon{border-radius:15px;overflow:hidden;background:linear-gradient(#25252c,#131317);color:#fff!important;box-shadow:inset 0 0 0 1px #ffffff14}
.horizon:before{background:radial-gradient(ellipse 60% 62% at 50% 114%,#ff8d95 0,#e8395aee 30%,#b81b3b80 62%,transparent 100%)}.horizon:after{top:auto;height:2px;border-radius:0;background:linear-gradient(90deg,transparent 4%,#ff5f7a 25%,#fff3e8 50%,#ff5f7a 75%,transparent 96%)}
.horizon.side:before{background:radial-gradient(ellipse 55% 55% at 50% 116%,#a9a9b8a0 0,#6a6a7850 55%,transparent 100%)}.horizon.side:after{background:linear-gradient(90deg,transparent 8%,#a5a5b3 50%,transparent 92%)}.horizon:active:not(.dis):before,.horizon.pr:before{transform:scaleY(1.9) scaleX(1.25);transform-origin:bottom}
/* 3 */.glass{border-radius:99px;color:#fff!important;background:radial-gradient(ellipse 75% 120% at 50% 112%,#ee2a46 0,#8d1026 48%,#1d070c 100%);box-shadow:inset 0 0 0 1.2px #ff7d8a66,inset 0 -8px 14px -8px #ffa9a5b0,0 8px 18px -10px #000}
.glass:after{background:radial-gradient(ellipse 58% 62% at 50% -8%,#ffffff52,#ffffff14 60%,transparent 100%)}.glass.side{background:radial-gradient(ellipse 75% 120% at 50% 112%,#62626f 0,#33333c 48%,#131317 100%);box-shadow:inset 0 0 0 1.2px #a0a0ae55,inset 0 -8px 14px -8px #c9c9d680,0 8px 18px -10px #000}
.glass:active:not(.dis),.glass.pr{filter:brightness(1.35);transform:scale(.97)}
/* 4 */.mono{border-radius:14px;background:#d42a4b}.mono.side{background:var(--g1);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--line) 55%,transparent)}.mono:active:not(.dis),.mono.pr{background:#a81d39}.mono.side:active{background:var(--g2)}
/* 5 */.disc{border-radius:99px;flex-direction:row;justify-content:space-between;gap:10px;padding:0 6px 0 22px;background:linear-gradient(var(--g1),var(--g2));color:var(--text);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--line) 60%,transparent)}
.disc .ar{flex:none;width:38px;height:38px;border-radius:50%;display:grid;place-items:center;color:#fff;background:radial-gradient(circle at 50% 100%,#ff5a72,#c41f41 75%);transition:.2s}.disc.side .ar{background:none;color:var(--text);box-shadow:inset 0 0 0 1.2px var(--line)}.disc.tall{flex-wrap:wrap;align-content:center;height:60px;padding-right:58px;flex-direction:column;align-items:flex-start;justify-content:center;gap:1px}.disc.tall .ar{position:absolute;right:8px;top:9px;width:42px;height:42px}
.pair .disc{padding:0 5px 0 13px;font-size:15px;gap:3px}.pair .disc .ar{width:32px;height:32px}.pair .disc .ar svg{width:15px}.st .disc{padding:0 5px 0 10px;font-size:12.5px;gap:2px}.st .disc .ar{width:26px;height:26px}.st .disc .ar svg{width:13px}.st .disc span{gap:4px}.st .disc u{width:10px;height:10px}.disc:active:not(.dis) .ar,.disc.pr .ar{box-shadow:0 0 16px 2px #ff4a6acc;filter:brightness(1.25);transform:translateX(2px)}
/* 6 */.cut{--c:13px}.cut:before,.cut:after{border-radius:0;clip-path:polygon(var(--c) 0,100% 0,100% calc(100% - var(--c)),calc(100% - var(--c)) 100%,0 100%,0 var(--c))}
.cut:before{background:linear-gradient(#ea3d5e,#bf1d3e)}.cut:after{display:none}.cut.side:before{background:var(--line);z-index:-2}.cut.side:after{display:block;inset:1px;background:linear-gradient(var(--g1),var(--g2))}.cut:active:not(.dis),.cut.pr{--c:22px}
/* 7 */.orbit{border-radius:99px;color:var(--text);background:#e0284a2e}.light .orbit.main{background:#e0284a1c}.orbit:before{padding:1.8px;background:conic-gradient(from var(--a),#fff 0,#ff7088 14deg,#e0284a 60deg,#e0284a66 200deg,#e0284a 330deg,#fff 360deg)}.orbit:after{display:none}
.orbit.side{background:none}.orbit.side:before{background:var(--line)}.orbit.busy:before{animation:o 1.5s linear infinite;background:conic-gradient(from var(--a),transparent 90deg,#e0284a 270deg,#fff 360deg)}@keyframes o{to{--a:395deg}}.orbit:active:not(.dis),.orbit.pr{background:#e0284a80!important}
/* 8 */.steel{border-radius:15px;color:#17171c;background:linear-gradient(#ffffff,#b9b9c5);box-shadow:inset 0 1px 0 #fff}.light .steel.main{color:#fff;background:linear-gradient(#4b4b57,#1b1b21);box-shadow:none}.steel.main span:before{content:'';width:8px;height:8px;border-radius:50%;background:#e0284a}.steel.busy span:before{display:none}.steel.side{background:linear-gradient(var(--g1),var(--g2));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--line) 70%,transparent)}.steel:active:not(.dis),.steel.pr{filter:brightness(.78)}
/* 9 */.phase{border-radius:99px;color:var(--text);background:linear-gradient(var(--g1),var(--g2));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--line) 60%,transparent)}.phase:before{box-shadow:inset 17px 0 5px -7px #ff4d6c,inset 26px 0 22px -12px #e0284a90;overflow:hidden}.phase.side:before{box-shadow:inset 15px 0 5px -8px #a9a9b8}.phase:active:not(.dis),.phase.pr{color:#fff}.phase:active:not(.dis):before,.phase.pr:before{box-shadow:inset 320px 0 5px -7px #d42a4b,inset 0 0 0 0 #0000}
/* 10 */.thread{border-radius:15px;color:var(--text);background:color-mix(in srgb,var(--g1) 55%,transparent)}.thread:before{padding:1.8px;background:radial-gradient(ellipse 62% 125% at 50% 0,#fff 0,#ff6b83 22%,#e0284a 60%,#e0284a38 100%)}.thread:after{inset:-4px auto auto calc(50% - 4px);width:8px;height:8px;border-radius:50%;background:#fff;box-shadow:0 0 12px 3px #ff4a6a;z-index:1}
.thread.side:before{background:radial-gradient(ellipse 62% 125% at 50% 0,var(--text) 0,var(--line) 45%,color-mix(in srgb,var(--line) 40%,transparent) 100%)}.thread.side:after{background:var(--text);box-shadow:none;width:6px;height:6px;inset:-3px auto auto calc(50% - 3px)}.thread:active:not(.dis),.thread.pr{background:#e0284a4d}.thread:active:not(.dis):before,.thread.pr:before{background:#ff6b83}
@media(max-width:700px){body{padding:16px}.phone{width:100%;max-width:360px}}@media(prefers-reduced-motion:reduce){.b,.b:before,.b:after{transition:none}}
</style>${X.map(card).join('')}</html>`;
const chrome = (...a) => execFileSync('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--hide-scrollbars', '--allow-file-access-from-files', '--user-data-dir=' + path.join(os.tmpdir(), 'vampn-btn'), ...a], {encoding: 'latin1', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28, timeout: 40000});
const url = f => 'file:///' + path.resolve(f).replace(/\\/g, '/');
if (process.argv[2]) { // снимок экрана ужимается в jpg
  const t = path.join(os.tmpdir(), 'shot.html'); fs.writeFileSync(t, `<img id=i src="data:image/png;base64,${b64(process.argv[2])}"><script>i.onload=()=>{const c=document.createElement('canvas');c.width=720;c.height=1560;c.getContext('2d').drawImage(i,0,0);document.title='x';document.body.textContent='@@'+c.toDataURL('image/jpeg',.86).split(',')[1]+'@@'}</script>`);
  fs.writeFileSync(path.join(__dirname, 'login.jpg'), Buffer.from(chrome('--dump-dom', '--virtual-time-budget=3000', url(t)).split('@@').filter(x => x.startsWith('/9j')).pop(), 'base64'));
}
const out = path.join(__dirname, '../23-buttons.html'); fs.writeFileSync(out, html.replace('@SHOT@', b64(path.join(__dirname, 'login.jpg'))));
chrome('--window-size=1500,2350', '--screenshot=' + path.join(__dirname, '../23-buttons.png'), url(out)); console.log('готово', fs.statSync(out).size);
