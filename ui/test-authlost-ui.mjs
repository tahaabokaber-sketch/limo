import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { DRV } from '../test-docs.mjs';
const DB='/tmp/al.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const PORT=8896;
const srv=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:String(PORT),MEAD_DB:DB,MEAD_DEMO:'1',MEAD_STATIC:process.cwd()+'/dist',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123'},stdio:'ignore'});
process.on('exit',()=>srv.kill()); await new Promise(r=>setTimeout(r,1500));
const base='http://localhost:'+PORT; let p=0,f=0; const ok=(c,n)=>c?p++:(f++,console.log('FAIL '+n));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const api=async(m,path,{token,body}={})=>{const r=await fetch(base+'/api'+path,{method:m,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,json:await r.json().catch(()=>({}))}};
const adm=(await api('POST','/auth/login',{body:{identifier:'01000000000',password:'admin-demo-123'}})).json.token;
const a=await api('POST','/auth/driver/apply',{body:{...DRV,name:'أحمد محمود علي',phone:'01033333333',password:'driver1x-longpass-2026'}});
await api('POST',`/admin/drivers/${a.json.user.id}/status`,{token:adm,body:{status:'approved'}});
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-dev-shm-usage']});
const pg=await (await b.createBrowserContext()).newPage();await pg.setViewport({width:430,height:900});await pg.goto(base,{waitUntil:'networkidle0'});
await pg.type('input[autocomplete="username"]','01033333333');await pg.type('input[type="password"]','driver1x-longpass-2026');
await pg.evaluate(()=>[...document.querySelectorAll('form button')].find(x=>/^دخول$/.test(x.textContent.trim())).click());await sleep(2200);
ok(await pg.evaluate(()=>!!localStorage.getItem('mead.api.session')),'logged in');
// الخادم يفقد الجلسة (مثل ما حدث للمستخدم): نلغي كل جلسات السائق من جهة الإدارة عبر كلمة سر مؤقتة
const drv=(await api('GET','/admin/users?role=driver',{token:adm})).json.users[0];
await api('POST',`/admin/users/${drv.id}/reset-password`,{token:adm,body:{reason:'اختبار فقدان الجلسة'}});
await pg.evaluate(()=>window.dispatchEvent(new Event('focus'))); 
// أي إجراء يتطلب الخادم يعيد 401 -> الواجهة ترجع لشاشة الدخول برسالة
await sleep(7000);
const st=await pg.evaluate(()=>({stored:!!localStorage.getItem('mead.api.session'),login:!!document.querySelector('input[type="password"]'),txt:document.body.innerText.includes('انتهت جلستك')}));
ok(!st.stored&&st.login,'401 sends the user back to login (stored cleared, login form visible) '+JSON.stringify(st));
await pg.screenshot({path:'/tmp/shot-authlost.png'});
console.log('authlost',p,'fail',f); await b.close(); process.exit(f?1:0);
