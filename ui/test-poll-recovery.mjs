import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const DB='/tmp/pr.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const srv=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:'8886',MEAD_DB:DB,MEAD_DEMO:'1',MEAD_STATIC:process.cwd()+'/dist',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123'},stdio:'ignore'});
process.on('exit',()=>srv.kill()); await new Promise(r=>setTimeout(r,1500));
const base='http://localhost:8886'; let p=0,f=0; const ok=(c,n)=>c?p++:(f++,console.log('FAIL '+n)); const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const api=async(m,path,{token,body}={})=>{const r=await fetch(base+'/api'+path,{method:m,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,json:await r.json().catch(()=>({}))}};
const adm=(await api('POST','/auth/login',{body:{identifier:'01000000000',password:'admin-demo-123'}})).json.token;
const bump=()=>api('POST','/auth/register',{body:{role:'passenger',name:'عميل رقم '+Math.random().toString(36).slice(2,6)+' تجربة',phone:'010'+String(Math.floor(10000000+Math.random()*89999999)),password:'pass123x-longpass-2026',method:'فودافون كاش'}});
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-dev-shm-usage']});
const pg=await b.newPage(); await pg.setViewport({width:1280,height:860});
const errors=[]; pg.on('pageerror',e=>errors.push(String(e)));
let mode='ok', slowUsers=0, delaySettings=false; const log=[]; let settingsRes=null, settingsFailed=false;
await pg.setRequestInterception(true);
pg.on('request',async r=>{const u=r.url().replace(base,''); if(u.startsWith('/api/'))log.push({t:Date.now(),u,m:r.method()});
  if(u==='/api/version'){ if(mode==='abort')return r.abort('failed'); if(mode==='500')return r.respond({status:500,contentType:'text/plain',body:'boom'}); if(mode==='html')return r.respond({status:200,contentType:'text/html',body:'<html>bad gateway</html>'}); }
  if(u==='/api/admin/users'&&slowUsers){await sleep(slowUsers)}
  if(u==='/api/settings'&&r.method()==='PUT'&&delaySettings){await sleep(3500)}
  r.continue()});
pg.on('response',r=>{if(r.url().endsWith('/api/settings')&&r.request().method()==='PUT')settingsRes=r.status()});
pg.on('requestfailed',r=>{if(r.url().endsWith('/api/settings')&&r.method()==='PUT')settingsFailed=true});
await pg.goto(base,{waitUntil:'networkidle0'});
await pg.type('input[autocomplete="username"]','01000000000'); await pg.type('input[type="password"]','admin-demo-123');
await pg.evaluate(()=>[...document.querySelectorAll('form button')].find(x=>/^دخول$/.test(x.textContent.trim())).click()); await sleep(2000);
await pg.evaluate(()=>{location.hash='admin/accounts'}); await sleep(1000);
const cnt=(re,since)=>log.filter(x=>x.t>=since&&re.test(x.u)).length;
for (const m of ['abort','500','html']) {
  mode=m; const t=Date.now(); await sleep(9000);
  const n=cnt(/^\/api\/version$/,t); ok(n>=3&&n<=6,`/version failing (${m}): ${n} attempts in 9s (no retry storm, polling continues)`);
  ok(cnt(/^\/api\/admin\/users/,t)<=1,`no reload storm while /version fails (${m}): ${cnt(/^\/api\/admin\/users/,t)} data reloads in 9s (at most one, from the page's own mark-as-seen)`);
  mode='ok'; await sleep(2600); const t2=Date.now(); await bump(); await sleep(3200);
  ok(cnt(/^\/api\/admin\/users/,t2)>=1,`recovers after ${m}: change picked up automatically`);
}
ok(errors.length===0,'no uncaught page errors: '+errors.slice(0,2).join(' ; '));
// slow refresh: polls do not pile up, one refresh at a time
slowUsers=6000; const t3=Date.now(); await bump(); await sleep(8500);
ok(cnt(/^\/api\/admin\/users/,t3)===1,'slow refresh (6s): exactly one refresh in flight, none stacked: '+cnt(/^\/api\/admin\/users/,t3));
ok(cnt(/^\/api\/version$/,t3)<=5,'no /version polling pile-up while refresh outstanding: '+cnt(/^\/api\/version$/,t3));
slowUsers=0; await sleep(3000);
// outstanding user action not interrupted by refresh: fares save delayed 3.5s, another user's change lands meanwhile
delaySettings=true;
await pg.evaluate(()=>{location.hash='admin/accounts'}); await sleep(900);
await pg.evaluate(()=>{const i=document.querySelector('.mead-card input[type=number]'); const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(i,'36'); i.dispatchEvent(new Event('input',{bubbles:true}))});
await pg.evaluate(()=>[...document.querySelectorAll('button')].find(x=>/حفظ أسعار الخطوط/.test(x.textContent))?.click());
await sleep(800); await bump(); await sleep(4500);
ok(settingsRes===200&&!settingsFailed,'in-flight save (delayed 3.5s) completed with 200 while polls and refresh ran: '+settingsRes);
const fare=(await api('GET','/settings',{token:adm})).json; ok(JSON.stringify(fare).includes('36'),'saved fare is 36 on the server');
console.log(`poll-recovery: ${p} passed, ${f} failed`); await b.close(); srv.kill(); process.exit(f?1:0);
