import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const PORT=8795, DB='/tmp/mead-bell.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const server=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:String(PORT),MEAD_DB:DB,MEAD_DEMO:'1',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123',MEAD_STATIC:process.cwd()+'/../app/public'},stdio:'ignore'});
process.on('exit',()=>server.kill()); await new Promise(r=>setTimeout(r,900));
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
for (const mobile of [true,false]) {
const p=await (await b.createBrowserContext()).newPage(); await p.setViewport(mobile?{width:390,height:844,isMobile:true,hasTouch:true}:{width:1280,height:800});
await p.goto(`http://localhost:${PORT}`,{waitUntil:'networkidle0'});
const inputs=await p.$$('.mead-login-card input'); await inputs[0].type('01000000000'); await inputs[1].type('admin-demo-123');
await p.evaluate(()=>{const bs=[...document.querySelectorAll('.mead-login-card button')];bs.filter(b=>/^دخول/.test(b.textContent.trim())).pop().click()}); await new Promise(r=>setTimeout(r,2500));
const bell=await p.$('.mead-bell-btn'); console.log(mobile?'MOBILE':'DESKTOP','bell',!!bell);
if(!bell){console.log((await p.evaluate(()=>document.body.innerText)).slice(0,200));continue}
await bell.click(); await new Promise(r=>setTimeout(r,400));
console.log('open', !!(await p.$('.mead-bell-panel')));
const panelBox=await (await p.$('.mead-bell-panel')).boundingBox(); console.log('panel',JSON.stringify(panelBox));
const pt={x:mobile?195:640,y:Math.min(panelBox.y+panelBox.height+60,mobile?800:760)}; console.log('tap at',pt, 'elem', await p.evaluate(({x,y})=>{const e=document.elementFromPoint(x,y);return e&&(e.tagName+'.'+e.className)},pt));
if(mobile) await p.touchscreen.tap(pt.x,pt.y); else await p.mouse.click(pt.x,pt.y);
await new Promise(r=>setTimeout(r,500)); console.log('after outside tap open?', !!(await p.$('.mead-bell-panel')));
await p.screenshot({path:`/tmp/bell-${mobile?'m':'d'}.png`});
}
await b.close(); process.exit(0);
