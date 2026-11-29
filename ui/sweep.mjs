// الجرس: الإغلاق بالضغط من بره، وفتح الإشعار لصفحته، لكل دور وبشاشة موبايل وديسكتوب (بيانات اصطناعية محلية)
import { DRV } from '../test-docs.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const PORT=8795, DB='/tmp/mead-sweep.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const server=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:String(PORT),MEAD_DB:DB,MEAD_DEMO:'1',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123',MEAD_STATIC:process.cwd()+'/../app/public'},stdio:'ignore'});
process.on('exit',()=>server.kill()); await new Promise(r=>setTimeout(r,900));
const base=`http://localhost:${PORT}`;
const api=(m,p,{token,body}={})=>fetch(base+'/api'+p,{method:m,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined}).then(async r=>({status:r.status,json:await r.json().catch(()=>({}))}));
let pass=0,fail=0; const ok=(c,n)=>{c?pass++:(fail++,console.log('FAIL: '+n))};
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const adm=(await api('POST','/auth/login',{body:{identifier:'01000000000',password:'admin-demo-123'}})).json.token;
// سائق معتمد + رحلة + راكب + حجز معلق + حجز مؤكد + شكوى + سائق جديد معلق
const d=(await api('POST','/auth/driver/apply',{body:{...DRV,name:'سائق إشعار',phone:'01033330001',password:'driver1x'}})).json.user;
await api('POST',`/admin/drivers/${d.id}/status`,{token:adm,body:{status:'approved'}});
const dl=(await api('POST','/auth/login',{body:{identifier:'01033330001',password:'driver1x'}})).json;
const tm=new Date(Date.now()+864e5).toISOString().slice(0,10);
const trip=(await api('POST','/trips',{token:dl.token,body:{from:'جهينة',to:'الكوامل',date:tm,time:'08:00',end:'09:00'}})).json.trips[0];
const pl=(await api('POST','/auth/register',{body:{role:'passenger',name:'راكب إشعار',phone:'01077770001',password:'pass123x',method:'فودافون كاش'}})).json;
const bk=()=>api('POST','/bookings',{token:pl.token,body:{trip_id:trip.id,stop:trip.stops[0].name,seats:1,name:'راكب إشعار',phone:'01077770001',sender:'01077770001',receipt:'data:image/png;base64,'+PNG}});
const b1=(await bk()).json.booking; await api('POST',`/bookings/${b1.id}/review`,{token:adm,body:{status:'approved'}}); const b2=(await bk()).json.booking;
await api('POST','/complaints',{token:pl.token,body:{text:'شكوى تجربة'}});
await api('POST','/auth/driver/apply',{body:{...DRV,name:'سائق جديد معلق',phone:'01033330002',password:'driver1x'}});

// بيانات إضافية: رحلة انتهاء بانتظار التأكيد + طلب سحب معلق + نتيجة سحب للسائق
const start=(t)=>api('POST',`/trips/${t}/start`,{token:dl.token,body:{}});
const t2=(await api('POST','/trips',{token:dl.token,body:{from:'جهينة',to:'الكوامل',date:tm,time:'12:00',end:'13:00'}})).json.trips[0];
await start(t2.id); await api('POST',`/trips/${t2.id}/end`,{token:dl.token,body:{}});
// رحلة أولى: انتهاء مؤكد لإنشاء رصيد
await start(trip.id);
// حجز معلق يمنع التأكيد: نرفضه
await api('POST',`/bookings/${b2.id}/review`,{token:adm,body:{status:'rejected'}});
await api('POST',`/trips/${trip.id}/end`,{token:dl.token,body:{}});
const ce=await api('POST',`/trips/${trip.id}/confirm-end`,{token:adm,body:{}}); ok(ce.status===200,'confirm-end '+ce.status);
const wd=await api('POST','/withdrawals',{token:dl.token,body:{amount:1,method:'فودافون كاش',dest:'01099990001'}}); ok(wd.status===200||wd.status===201,'withdraw '+wd.status);
const wd2=await api('POST','/withdrawals',{token:dl.token,body:{amount:1,method:'فودافون كاش',dest:'01099990002'}});
const wid=wd.json?.withdrawal?.id||wd.json?.withdrawals?.[0]?.id; 
if(wid) await api('POST',`/withdrawals/${wid}/review`,{token:adm,body:{status:'transferred'}});

const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
import('node:fs').then(f=>f.mkdirSync('/tmp/sweep',{recursive:true}));
const out=[];
for(const mobile of [true,false]) for(const [role,ph,pw] of [['admin','01000000000','admin-demo-123'],['driver','01033330001','driver1x'],['passenger','01077770001','pass123x']]){
  const p=await (await b.createBrowserContext()).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(String(e).slice(0,120))); p.on('console',m=>{if(m.type()==='error')errs.push(m.text().slice(0,120))});
  await p.setViewport(mobile?{width:390,height:844,isMobile:true,hasTouch:true}:{width:1366,height:800});
  await p.goto(base,{waitUntil:'networkidle0'}); await p.type('input[autocomplete="username"]',ph); await p.type('input[type="password"]',pw);
  await p.evaluate(()=>[...document.querySelectorAll('form button')].find(x=>/^دخول$/.test(x.textContent.trim())).click()); await sleep(2000);
  const secs=await p.$$eval(mobile?'nav.mead-bottom-nav button':'nav[aria-label="التنقل الرئيسي"] button',e=>e.map(x=>x.textContent.replace(/\d+$/,'').trim()));
  for(let i=0;i<secs.length;i++){
    const sel=mobile?'nav.mead-bottom-nav button':'nav[aria-label="التنقل الرئيسي"] button';
    await (await p.$$(sel))[i].click(); await sleep(500);
    const m=await p.evaluate(()=>({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth,txt:(document.querySelector('main')?.innerText||'').length,tiny:[...document.querySelectorAll('main *')].filter(e=>e.children.length===0&&e.textContent.trim()&&parseFloat(getComputedStyle(e).fontSize)<11).length}));
    out.push(`${mobile?'m':'d'} ${role} ${secs[i]}: overflow=${m.sw>m.cw} textlen=${m.txt} tiny=${m.tiny}`);
    await p.screenshot({path:`/tmp/sweep/${mobile?'m':'d'}-${role}-${i}.png`,fullPage:false});
  }
  if(errs.length) out.push(`ERR ${role}: ${[...new Set(errs)].join(' | ')}`);
  await p.close();
}
console.log(out.join('\n')); await b.close(); process.exit(0);
