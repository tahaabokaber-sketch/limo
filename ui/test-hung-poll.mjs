import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { DRV } from '../test-docs.mjs';
const DB='/tmp/hp.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const PORT=8885;
const srv=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:String(PORT),MEAD_DB:DB,MEAD_DEMO:'1',MEAD_STATIC:process.cwd()+'/dist',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123'},stdio:'ignore'});
process.on('exit',()=>srv.kill()); await new Promise(r=>setTimeout(r,1500));
const base='http://localhost:'+PORT; let p=0,f=0; const ok=(c,n)=>c?p++:(f++,console.log('FAIL '+n));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const api=async(m,path,{token,body}={})=>{const r=await fetch(base+'/api'+path,{method:m,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,json:await r.json().catch(()=>({}))}};
const adm=(await api('POST','/auth/login',{body:{identifier:'01000000000',password:'admin-demo-123'}})).json.token;
const a=await api('POST','/auth/driver/apply',{body:{...DRV,name:'أحمد محمود علي',phone:'01033333333',password:'driver1x-longpass-2026'}});
await api('POST',`/admin/drivers/${a.json.user.id}/status`,{token:adm,body:{status:'approved'}});
const dt=(await api('POST','/auth/login',{body:{identifier:'01033333333',password:'driver1x-longpass-2026'}})).json.token;
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-dev-shm-usage']});
const pg=await b.newPage(); await pg.setViewport({width:1280,height:860});
let hang=false,hung=0;await pg.setRequestInterception(true);pg.on('request',r=>{if(hang&&r.url().includes('/api/version')){hang=false;hung++;return}r.continue()});
await pg.goto(base,{waitUntil:'networkidle0'});
await pg.type('input[autocomplete="username"]','01000000000'); await pg.type('input[type="password"]','admin-demo-123');
await pg.evaluate(()=>[...document.querySelectorAll('form button')].find(x=>/^دخول$/.test(x.textContent.trim())).click()); await sleep(2000);
await pg.evaluate(()=>{location.hash='admin/live'}); await sleep(1000);
const count=(txt)=>pg.evaluate(t=>document.body.innerText.split(t).length-1,txt);
const waitFor=async(fn,ms)=>{const t0=Date.now();while(Date.now()-t0<ms){if(await fn())return Date.now()-t0;await sleep(100)}return -1};
const day=n=>new Date(Date.now()+864e5*n).toISOString().slice(0,10);
const results=[];
hang=true; // a stalled /version request, as on a flaky mobile connection
await sleep(2600);ok(hung===1,'stalled request injected');
for(let i=1;i<=2;i++){
  const before=await count('مجدولة');
  const r=await api('POST','/trips',{token:dt,body:{from:'جهينة',to:'الكوامل',date:day(i),time:'08:00',end:'09:00'}});
  const t=r.json.trips?.[0];
  const d1=await waitFor(async()=>(await count('مجدولة'))>before,14000);
  results.push('create#'+i+' status '+r.status+' appeared in '+d1+'ms');
  ok(d1>=0,'create '+i+' appears');
  if(t){ const en0=await count('في الطريق'); await api('POST',`/trips/${t.id}/start`,{token:dt});
    const d2=await waitFor(async()=>(await count('في الطريق'))>en0,14000); results.push('  start#'+i+' -> '+d2+'ms'); ok(d2>=0,'start '+i+' appears');}
  await sleep(i%3*700);
}
console.log(results.join('\n'));
console.log(`live-trips-repro: ${p} passed, ${f} failed`); await b.close(); srv.kill(); process.exit(f?1:0);
