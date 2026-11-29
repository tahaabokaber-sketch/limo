// واجهة نسيت كلمة السر: حالتا الإرسال معطّل/مفعّل (الحالة المفعّلة بمحاكاة رد /status فقط، بيانات اصطناعية محلية)
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const PORT=8796, DB='/tmp/mead-forgot.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const server=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:String(PORT),MEAD_DB:DB,MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123',MEAD_STATIC:process.cwd()+'/../app/public'},stdio:'ignore'});
process.on('exit',()=>server.kill()); await new Promise(r=>setTimeout(r,1200));
let pass=0,fail=0; const ok=(c,n)=>{c?pass++:(fail++,console.log('FAIL: '+n))};
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
for (const [vw,name] of [[{width:390,height:844,isMobile:true,hasTouch:true},'m'],[{width:1280,height:800},'d']]) {
  for (const enabled of [false,true]) {
    const p=await (await b.createBrowserContext()).newPage(); await p.setViewport(vw);
    let sent=0;
    if (enabled) { await p.setRequestInterception(true); p.on('request',r=>{ const u=r.url(); if(u.endsWith('/api/auth/recover/status')) r.respond({status:200,contentType:'application/json',body:'{"enabled":true}'}); else if(u.endsWith('/api/auth/recover')&&r.method()==='POST'){sent++; r.respond({status:200,contentType:'application/json',body:'{"ok":true}'});} else r.continue(); }); }
    await p.goto(`http://localhost:${PORT}`,{waitUntil:'networkidle0'}); await new Promise(r=>setTimeout(r,500));
    const txt=await p.evaluate(()=>document.body.innerText);
    ok(!/تجريب|محاكا|demo/i.test(txt), `${name}/${enabled} no experimental words`);
    if(!enabled){ ok(/لا يوجد إرسال كود تلقائي/.test(txt),`${name} disabled note shown`); ok(!(await p.$('input[type=tel][disabled], form input[autocomplete=one-time-code]')),'no code field'); }
    else { ok(/نسيت كلمة السر/.test(txt),'enabled link'); await p.evaluate(()=>[...document.querySelectorAll('button')].find(x=>/نسيت كلمة السر/.test(x.textContent)).click());
      await p.waitForSelector('form.mead-login-form + form, form ~ form input[type=tel]'); const tels=await p.$$('input[type=tel]'); await tels[tels.length-1].type('01012345678');
      await p.evaluate(()=>[...document.querySelectorAll('button')].find(x=>/أرسل الكود/.test(x.textContent)).click()); await new Promise(r=>setTimeout(r,500));
      ok(sent===1,'recover posted once'); ok(!!(await p.$('input[autocomplete=one-time-code]')),'code field appears'); }
    await p.screenshot({path:`/downloads/forgot-${name}-${enabled?'enabled-mocked':'disabled'}.png`,fullPage:true}); if(enabled&&name==='m'){await p.evaluate(()=>{const f=document.querySelectorAll('form');f[f.length-1].scrollIntoView({block:'start'})}); await p.screenshot({path:'/downloads/forgot-m-enabled-form.png'});}
  }
}
console.log('PASS',pass,'FAIL',fail); await b.close(); process.exit(fail?1:0);
