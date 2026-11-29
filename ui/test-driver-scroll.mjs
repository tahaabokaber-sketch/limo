// تمرير نموذج تسجيل السائق على موبايل بطول عادي (٨٤٤ و٦٤٠): الوصول لكل الحقول وزر الإنشاء بعد رفع الصور
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const PORT=8796, DB='/tmp/mead-scroll.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const server=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:String(PORT),MEAD_DB:DB,MEAD_DEMO:'1',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123',MEAD_STATIC:process.cwd()+'/../app/public'},stdio:'ignore'});
process.on('exit',()=>server.kill()); await new Promise(r=>setTimeout(r,900));
let pass=0,fail=0; const ok=(c,n)=>{c?pass++:(fail++,console.log('FAIL: '+n))};
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
for (const [W,H] of [[390,844],[360,640]]) {
  const p=await (await b.createBrowserContext()).newPage(); await p.setViewport({width:W,height:H,isMobile:true,hasTouch:true});
  await p.goto(`http://localhost:${PORT}`,{waitUntil:'networkidle0'});
  const click=async t=>{const h=await p.evaluateHandle(t=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(t)),t);await h.asElement().click();await new Promise(r=>setTimeout(r,500))};
  await click('حساب جديد'); await click('سائق');
  const S='.mead-login-card input:not([type=file]):not([type=tel]):not([type=password])';
  const setv=async(sel,i,v)=>{const el=(await p.$$(sel))[i];await el.focus();await el.type(v)};
  await setv(S,0,'سائق تمرير'); await setv('.mead-login-card input[type=tel]',0,W===390?'01044443333':'01044443334'); await setv(S,1,'سيارة'); await setv(S,2,'ا ب ج 321');
  const files=await p.$$('input[type=file]'); const f=['t1','t2','t1','t2','t1'];
  for(let i=0;i<5;i++) await files[i].uploadFile(`/tmp/txt/${f[i]}.jpg`); await new Promise(r=>setTimeout(r,7000));
  const sc=()=>p.evaluate(()=>{const e=document.querySelector('.mead-login');return {top:e.scrollTop,max:e.scrollHeight-e.clientHeight,ch:e.clientHeight,page:document.documentElement.scrollHeight}});
  const s0=await sc(); ok(s0.max>500,`${W}: container scrollable (max ${s0.max})`); ok(s0.page<=H+2,`${W}: page itself not oversized (${s0.page})`);
  await p.screenshot({path:`/downloads/scroll-${W}-top.png`});
  // تمرير باللمس (swipe) فعلي
  const cdp=await p.createCDPSession();
  for(let i=0;i<8;i++){await cdp.send('Input.synthesizeScrollGesture',{x:W/2,y:H*0.7,yDistance:-H*0.8,speed:2500}); await new Promise(r=>setTimeout(r,250));}
  const s1=await sc(); ok(s1.top>s0.max*0.5,`${W}: touch swipe moved the form (scrollTop ${Math.round(s1.top)}/${s0.max})`);
  await p.screenshot({path:`/downloads/scroll-${W}-mid.png`});
  for(let i=0;i<10;i++){await cdp.send('Input.synthesizeScrollGesture',{x:W/2,y:H*0.7,yDistance:-H*0.8,speed:2500}); await new Promise(r=>setTimeout(r,250));}
  const s2=await sc(); ok(s2.top>=s2.max-2,`${W}: swipe reaches the bottom (${Math.round(s2.top)}/${s2.max})`);
  const r=await p.evaluate(()=>{const bt=[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith('إنشاء الحساب')).getBoundingClientRect();return {t:bt.top,b:bt.bottom,h:innerHeight}});
  ok(r.t>=0&&r.b<=r.h,`${W}: create button fully visible after scrolling (${Math.round(r.t)}-${Math.round(r.b)} of ${r.h})`);
  await p.screenshot({path:`/downloads/scroll-${W}-bottom.png`});
  // تركيز حقل كلمة السر (لوحة المفاتيح) يبقيه ظاهرًا
  await p.evaluate(()=>{document.querySelector('.mead-login').scrollTop=0}); await p.focus('.mead-login-card input[type=password]'); await new Promise(r=>setTimeout(r,500));
  const pr=await p.evaluate(()=>{const e=document.querySelector('.mead-login-card input[type=password]').getBoundingClientRect();return [e.top,e.bottom,innerHeight]});
  ok(pr[0]>=0&&pr[1]<=pr[2],`${W}: focused password field scrolled into view (${pr})`);
  const bt=(await p.evaluateHandle(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith('إنشاء الحساب')))).asElement();
  await bt.evaluate(e=>e.scrollIntoView({block:'center'})); await new Promise(r=>setTimeout(r,300));
  await p.type('.mead-login-card input[type=password]','driver1x-longpass-2026').catch(()=>{});
  await p.evaluate(()=>{const e=document.querySelector('.mead-login-card input[type=password]');e.scrollIntoView({block:'center'})}); await p.focus('.mead-login-card input[type=password]'); await p.keyboard.type('driver1x-longpass-2026');
  await bt.evaluate(e=>e.scrollIntoView({block:'center'})); await bt.click(); await new Promise(r=>setTimeout(r,3500));
  const txt=await p.evaluate(()=>document.body.innerText); ok(/قيد المراجعة/.test(txt),`${W}: submitted from the scrolled button, pending screen: `+(txt.match(/[^\n]*المراجعة[^\n]*/)||[''])[0]);
  if(W===390) await p.screenshot({path:'/downloads/scroll-390-after.png'});
  await p.close();
}
// نموذج جوجل
import crypto from 'node:crypto'; // (يُغطى في e2e-google-scroll)
console.log(`PASS ${pass} FAIL ${fail}`); await b.close(); process.exit(fail?1:0);
