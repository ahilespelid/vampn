const fs=require('fs'),{execFileSync}=require('child_process'),M='C:/Users/MMPC/Desktop/VAMPN/mobile';
let p=/String\.raw`([\s\S]*?)`;/.exec(fs.readFileSync(M+'/src/sky/puppet.ts','utf8'))[1];
const r=(a,b)=>{if(p.split(a).length!==2)throw 'нет или не одно: '+a;p=p.replace(a,()=>b)};
r('[[1080, 14]','[[2000, 22]');
r('if (!o.coat) paint(solid(','if (o.only) ; else if (!o.coat) paint(solid(');
r("  [-1, 1].forEach(function (m) {\n    var sp =","  if (!o.only) [-1, 1].forEach(function (m) {\n    var sp =");
r("  [-1, 1].forEach(function (m) {\n    var w = wingAt","  if (o.only !== 'head') [-1, 1].forEach(function (m) {\n    var w = wingAt");
r('return {draw: draw,','return {view: function (v, y) { VIEW = v; OY = y; }, draw: draw,');
exports.run=(js,out)=>{fs.writeFileSync('page.html',`<!DOCTYPE html><meta charset="utf-8"><body><script>${p}
function bat(px,view,oy,o){puppet.view(view,oy);var c=document.createElement('canvas');c.width=c.height=px;var g=c.getContext('2d');g.setTransform(px/view/2,0,0,px/view/2,px/2,px/2);puppet.draw(g,Object.assign({t:.6,alive:0,pose:'rest',turn:0,pitch:0,climb:0,flap:0,phase:0,ear:0,earS:0,leg:0,splay:0,gx:0,gy:0,shut:0,happy:0,big:0,sad:0,dizzy:0,tongue:0,tilt:0,swing:0,lift:0,gift:0},o));return c}
${js}</script></body>`);
const dom=execFileSync('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--user-data-dir='+process.cwd()+'/prof2','--no-first-run','--virtual-time-budget=20000','--dump-dom','file:///'+process.cwd().replace(/\\/g,'/')+'/page.html'],{encoding:'utf8',maxBuffer:1<<28,stdio:['ignore','pipe','ignore']});
const q=dom.split('@@')[1];if(!q)throw 'не нарисовалось: '+dom.slice(-300);const d=JSON.parse(q);for(const k in d)fs.writeFileSync(out+k+'.png',Buffer.from(d[k].split(',')[1],'base64'));return Object.keys(d)};
