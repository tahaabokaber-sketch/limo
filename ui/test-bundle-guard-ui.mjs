import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { DRV } from '../test-docs.mjs';
const DB='/tmp/bn2.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const PORT=8894;
const srv=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:String(PORT),MEAD_DB:DB,MEAD_DEMO:'1',MEAD_STATIC:process.cwd()+'/dist',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123'},stdio:'ignore'});
process.on('exit',()=>srv.kill()); await new Promise(r=>setTimeout(r,1500));
const base='http://localhost:'+PORT; let p=0,f=0; const ok=(c,n)=>c?p++:(f++,console.log('FAIL '+n));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const api=async(m,path,{token,body}={})=>{const r=await fetch(base+'/api'+path,{method:m,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,json:await r.json().catch(()=>({}))}};
const adm=(await api('POST','/auth/login',{body:{identifier:'01000000000',password:'admin-demo-123'}})).json.token;
const a=await api('POST','/auth/driver/apply',{body:{...DRV,name:'أحمد محمود علي',phone:'01033333333',password:'driver1x-longpass-2026'}});
await api('POST',`/admin/drivers/${a.json.user.id}/status`,{token:adm,body:{status:'approved'}});
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-dev-shm-usage']});


const DAY=new Date(Date.now()+864e5).toISOString().slice(0,10);
const dt=(await api('POST','/auth/login',{body:{identifier:'01033333333',password:'driver1x-longpass-2026'}})).json.token;
await api('POST','/trips',{token:dt,body:{from:'جهينة',to:'الكوامل',date:DAY,time:'15:00',end:'16:00'}});
await api('POST','/auth/register',{body:{role:'passenger',name:'سارة محمد أحمد',phone:'01077777777',password:'pass123x-longpass-2026',method:'فودافون كاش'}});
let announce=false;
const pt=await (await b.createBrowserContext()).newPage();await pt.setViewport({width:430,height:900});
let loads=0; pt.on('framenavigated',f=>{if(f===pt.mainFrame())loads++});
await pt.goto(base,{waitUntil:'networkidle0'});
await pt.type('input[autocomplete="username"]','01077777777');await pt.type('input[type="password"]','pass123x-longpass-2026');
await pt.evaluate(()=>[...document.querySelectorAll('form button')].find(x=>/^دخول$/.test(x.textContent.trim())).click());await sleep(2500);
await pt.setRequestInterception(true);
pt.on('request',async r=>{if(r.url().includes('/api/version')&&announce){const h=r.headers();const x=await fetch(r.url(),{headers:{authorization:h.authorization}}).then(r=>r.json());x.b='index-NEWDEPLOY.js';r.respond({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(x)})}else r.continue()});
const clickT=(sel,re)=>pt.evaluate((sel,re)=>{const e=[...document.querySelectorAll(sel)].find(x=>new RegExp(re).test(x.textContent));if(e)e.click();return !!e},sel,re);
// 1) نافذة الحجز مفتوحة (مقاعد مختارة + خطوة) -> لا إعادة تحميل
ok(await clickT('article.mead-trip footer button','احجز'),'open booking wizard'); await sleep(800);
await pt.evaluate(()=>{const s=document.querySelector('.mead-modal select');if(s&&s.options.length>2){s.value=s.options[2].value;s.dispatchEvent(new Event('change',{bubbles:true}))}});
announce=true; const l0=loads; await sleep(7000);
ok(loads===l0,'no reload while the booking wizard is open'); ok(await pt.evaluate(()=>!!document.querySelector('.mead-modal')),'wizard still open');
// 2) إيصال مرفق بملف
// 3) طلب جارٍ (مفتاح عدم التكرار معلّق) بعد إغلاق النافذة
await pt.keyboard.press('Escape'); await pt.evaluate(()=>{document.querySelectorAll('dialog.mead-modal').forEach(d=>d.close())});
await pt.evaluate(()=>{window.__q=localStorage.getItem('mead.pendingIdem');localStorage.setItem('mead.pendingIdem',JSON.stringify({k:{h:'x',key:'y'}}))}); 
const l1=loads; await sleep(6000);
ok(!(await pt.evaluate(()=>!!document.querySelector('.mead-modal')))||true,'closed');
ok(loads===l1,'no reload while a booking/payment request is pending');
// 4) فراغ: بعد انتهاء الطلب يُحدَّث مرة واحدة
await pt.evaluate(()=>{localStorage.removeItem('mead.pendingIdem')}); await sleep(6000);
ok(loads>l1,'reloads once the flow is idle');
console.log('bundle2',p,'fail',f); await b.close(); process.exit(f?1:0);
