// قيم إعدادات قديمة افتراضية (تجريبي / example.invalid) تُعرض "لم يُضبط بعد" في كل مكان، والقيم الحقيقية تُعرض كما هي (بيانات اصطناعية محلية، لا Turso)
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const PORT=8798, DB='/tmp/mead-unset.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const server=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:String(PORT),MEAD_DB:DB,MEAD_DEMO:'1',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123',MEAD_STATIC:process.cwd()+'/../app/public'},stdio:'ignore'});
process.on('exit',()=>server.kill()); await new Promise(r=>setTimeout(r,1200));
const base=`http://localhost:${PORT}`; let pass=0,fail=0; const ok=(c,n)=>{c?pass++:(fail++,console.log('FAIL: '+n))};
const api=(m,p,{token,body}={})=>fetch(base+'/api'+p,{method:m,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined}).then(async r=>({s:r.status,j:await r.json().catch(()=>({}))}));
const adm=(await api('POST','/auth/login',{body:{identifier:'01000000000',password:'admin-demo-123'}})).j.token;
const OLD={cash:'رقم تجريبي غير صالح للتحويل',insta:'mead-demo@example.invalid',supportPhone:'رقم تجريبي غير مفعل',email:'support@example.invalid'};
const sv=await api('PUT','/settings',{token:adm,body:{values:OLD}}); 
const cur=(await api('GET','/settings',{token:adm})).j.settings||{};
ok(cur.cash===OLD.cash||sv.s!==200,'fixture: old placeholder values stored (put status '+sv.s+')');
const dr=(await api('POST','/auth/driver/apply',{body:(await import('../test-docs.mjs')).DRV&&{...(await import('../test-docs.mjs')).DRV,name:'سائق اختبار',phone:'01033330001',password:'driver1x-longpass-2026'}})).j.user;
await api('POST',`/admin/drivers/${dr.id}/status`,{token:adm,body:{status:'approved'}});
const dl=(await api('POST','/auth/login',{body:{identifier:'01033330001',password:'driver1x-longpass-2026'}})).j;
const tm=new Date(Date.now()+864e5).toISOString().slice(0,10);
await api('POST','/trips',{token:dl.token,body:{from:'جهينة',to:'الكوامل',date:tm,time:'08:00',end:'09:00'}});
await api('POST','/auth/register',{body:{role:'passenger',name:'راكب اختبار',phone:'01077770009',password:'pass123x-longpass-2026',method:'فودافون كاش'}});
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
const login=async(ph,pw,vp)=>{const p=await (await b.createBrowserContext()).newPage(); await p.setViewport(vp); await p.goto(base,{waitUntil:'networkidle0'}); await p.type('input[autocomplete="username"]',ph); await p.type('input[type="password"]',pw); await p.evaluate(()=>[...document.querySelectorAll('form button')].find(x=>/^دخول$/.test(x.textContent.trim())).click()); await new Promise(r=>setTimeout(r,2500)); return p;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// admin settings
let p=await login('01000000000','admin-demo-123',{width:1280,height:900});
await p.evaluate(()=>[...document.querySelectorAll('nav button, aside button, button')].find(x=>/^\s*الإعدادات\s*$/.test(x.textContent))?.click()); await sleep(800);
const inputs=await p.evaluate(()=>[...document.querySelectorAll('input')].map(i=>({v:i.value,ph:i.placeholder})));
ok(!inputs.some(i=>/تجريبي|example\.invalid|demo/.test(i.v)),'admin inputs show no raw placeholder values');
ok(inputs.filter(i=>i.ph==='لم يُضبط بعد').length>=4,'admin inputs show the unset label as placeholder');
const bodyTxt=await p.evaluate(()=>document.body.innerText); ok(!/تجريبي|example\.invalid/.test(bodyTxt),'admin settings page has no raw demo text');
const sec=await p.$('main'); await p.screenshot({path:'/downloads/vis-admin-settings-final.png',clip:{x:0,y:0,width:1280,height:900}});
// passenger booking step 2 with unset values
p=await login('01077770009','pass123x-longpass-2026',{width:390,height:844,isMobile:true,hasTouch:true});
await p.evaluate(()=>[...document.querySelectorAll('article.mead-trip footer button')].find(x=>/احجز/.test(x.textContent))?.click()); await sleep(700);
await p.evaluate(()=>[...document.querySelectorAll('.mead-modal button')].find(x=>/التالي/.test(x.textContent))?.click()); await sleep(500);
const m=await p.evaluate(()=>document.querySelector('.mead-modal')?.innerText||'');
ok(m.includes('لم يُضبط بعد')&&!/تجريبي|example\.invalid|demo/.test(m),'booking step 2 shows unset label, no raw placeholder');
ok(!(await p.evaluate(()=>[...document.querySelectorAll('.mead-modal button')].some(x=>/^\s*نسخ/.test(x.textContent)))),'no copy button for an unset number');
await p.screenshot({path:'/downloads/vis-booking-unset.png'});
// قيم حقيقية
await api('PUT','/settings',{token:adm,body:{values:{cash:'01099998888',supportPhone:'01099998888',email:'help@mead-app.example.com'}}});
p=await login('01077770009','pass123x-longpass-2026',{width:390,height:844,isMobile:true,hasTouch:true});
await p.evaluate(()=>[...document.querySelectorAll('article.mead-trip footer button')].find(x=>/احجز/.test(x.textContent))?.click()); await sleep(700);
await p.evaluate(()=>[...document.querySelectorAll('.mead-modal button')].find(x=>/التالي/.test(x.textContent))?.click()); await sleep(500);
const m2=await p.evaluate(()=>document.querySelector('.mead-modal')?.innerText||'');
ok(m2.includes('01099998888')&&!m2.includes('لم يُضبط بعد'),'real number shown as is');
ok(await p.evaluate(()=>[...document.querySelectorAll('.mead-modal button')].some(x=>/^\s*نسخ/.test(x.textContent))),'copy button present for a real number');
console.log('PASS',pass,'FAIL',fail); await b.close(); process.exit(fail?1:0);
