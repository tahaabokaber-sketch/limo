import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const DB='/tmp/ar.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const srv=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:'8882',MEAD_DB:DB,MEAD_DEMO:'1',MEAD_STATIC:process.cwd()+'/dist',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123'},stdio:'ignore'});
process.on('exit',()=>srv.kill());
await new Promise(r=>setTimeout(r,1500));
const base='http://localhost:8882'; let p=0,f=0; const ok=(c,n)=>c?p++:(f++,console.log('FAIL '+n));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-dev-shm-usage']});
const pg=await b.newPage(); await pg.setViewport({width:1280,height:860});
const reqs=[]; pg.on('request',r=>{ if(r.url().includes('/api/')) reqs.push({t:Date.now(),u:r.url().replace(base,'')}) });
let navs=0; pg.on('framenavigated',()=>navs++);
await pg.goto(base,{waitUntil:'networkidle0'});
await pg.type('input[autocomplete="username"]','01000000000'); await pg.type('input[type="password"]','admin-demo-123');
await pg.evaluate(()=>[...document.querySelectorAll('form button')].find(x=>/^دخول$/.test(x.textContent.trim())).click()); await sleep(2000);
await pg.evaluate(()=>{location.hash='admin/accounts'}); await sleep(1000);
await pg.evaluate(()=>{window.__m=1}); const n0=navs;
const inp=await pg.$('.mead-card input[type=number]'); await inp.click({clickCount:3}); await inp.type('41');
// idle: only /version polls at ~2s
reqs.length=0; await sleep(6500);
const vs=reqs.filter(r=>r.u==='/api/version').length; ok(vs>=3&&vs<=4,'idle polls ~every 2s: '+vs); ok(reqs.every(r=>r.u==='/api/version'),'idle makes only version polls');
// a change arrives from someone else
const r=await fetch(base+'/api/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({role:'passenger',name:'عميل جديد تجربة',phone:'01055550000',password:'pass123x-longpass-2026',method:'فودافون كاش'})}); 
const t0=Date.now(); reqs.length=0;
let seen=false; while(Date.now()-t0<5000){ if(reqs.some(r=>r.u.startsWith('/api/admin/users'))){seen=true;break} await sleep(100)}
ok(seen,'refresh fetched data after change within '+(Date.now()-t0)+'ms (register status '+r.status+')');
await sleep(600);
ok(await pg.evaluate(()=>window.__m===1),'page not reloaded');
ok(navs===n0,'no navigation');
const vv=await pg.evaluate(()=>document.querySelector('.mead-card input[type=number]')?.value);ok(vv==='3541','typed form value preserved after refresh');
await pg.evaluate(()=>{location.hash='admin/customers-accounts'}); await sleep(900);
ok((await pg.evaluate(()=>document.body.innerText)).includes('عميل جديد تجربة'),'new customer visible without pressing refresh');
console.log(`autorefresh: ${p} passed, ${f} failed`); await b.close(); srv.kill(); process.exit(f?1:0);
