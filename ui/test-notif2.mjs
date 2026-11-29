// الجرس: الإغلاق بالضغط من بره، وفتح الإشعار لصفحته، لكل دور وبشاشة موبايل وديسكتوب (بيانات اصطناعية محلية)
import { DRV } from '../test-docs.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const PORT=8793, DB='/tmp/mead-notif.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const server=spawn('node',['../app/server.mjs'],{env:{...process.env,PORT:String(PORT),MEAD_DB:DB,MEAD_DEMO:'1',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123',MEAD_STATIC:process.cwd()+'/../app/public'},stdio:'ignore'});
process.on('exit',()=>server.kill()); await new Promise(r=>setTimeout(r,900));
const base=`http://localhost:${PORT}`;
const api=(m,p,{token,body}={})=>fetch(base+'/api'+p,{method:m,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined}).then(async r=>({status:r.status,json:await r.json().catch(()=>({}))}));
let pass=0,fail=0; const ok=(c,n)=>{c?pass++:(fail++,console.log('FAIL: '+n))};
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const adm=(await api('POST','/auth/login',{body:{identifier:'01000000000',password:'admin-demo-123'}})).json.token;
// سائق معتمد + رحلة + راكب + حجز معلق + حجز مؤكد + شكوى + سائق جديد معلق
const d=(await api('POST','/auth/driver/apply',{body:{...DRV,name:'سائق إشعار',phone:'01033330001',password:'driver1x-longpass-2026'}})).json.user;
await api('POST',`/admin/drivers/${d.id}/status`,{token:adm,body:{status:'approved'}});
const dl=(await api('POST','/auth/login',{body:{identifier:'01033330001',password:'driver1x-longpass-2026'}})).json;
const tm=new Date(Date.now()+864e5).toISOString().slice(0,10);
const trip=(await api('POST','/trips',{token:dl.token,body:{from:'جهينة',to:'الكوامل',date:tm,time:'08:00',end:'09:00'}})).json.trips[0];
const pl=(await api('POST','/auth/register',{body:{role:'passenger',name:'راكب إشعار',phone:'01077770001',password:'pass123x-longpass-2026',method:'فودافون كاش'}})).json;
const bk=()=>api('POST','/bookings',{token:pl.token,body:{trip_id:trip.id,stop:trip.stops[0].name,seats:1,name:'راكب إشعار',phone:'01077770001',sender:'01077770001',receipt:'data:image/png;base64,'+PNG}});
const b1=(await bk()).json.booking; await api('POST',`/bookings/${b1.id}/review`,{token:adm,body:{status:'approved'}}); await bk();
await api('POST','/complaints',{token:pl.token,body:{text:'شكوى تجربة'}});
await api('POST','/auth/driver/apply',{body:{...DRV,name:'سائق جديد معلق',phone:'01033330002',password:'driver1x-longpass-2026'}});
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
const roles=[['admin','01000000000','admin-demo-123',[['payments','طلب دفع'],['drivers','سائق جديد'],['disputes','شكوى']]],['driver','01033330001','driver1x-longpass-2026',[['home','حجز'],['account','حالة حسابك']]],['passenger','01077770001','pass123x-longpass-2026',[['tickets','تم تأكيد حجزك']]]];
for(const mobile of [true,false]) for(const [role,ph,pw,targets] of roles){
  const p=await (await b.createBrowserContext()).newPage(); await p.setViewport(mobile?{width:390,height:844,isMobile:true,hasTouch:true}:{width:1280,height:800});
  await p.goto(base,{waitUntil:'networkidle0'}); await p.type('input[autocomplete="username"]',ph); await p.type('input[type="password"]',pw);
  await p.evaluate(()=>[...document.querySelectorAll('form button')].find(x=>/^دخول$/.test(x.textContent.trim())).click()); await new Promise(r=>setTimeout(r,2200));
  const tag=`${mobile?'m':'d'}/${role}`;
  const openBell=async()=>{await p.click('.mead-bell-btn');await new Promise(r=>setTimeout(r,350))};
  const isOpen=()=>p.$('.mead-bell-panel').then(x=>!!x);
  const tap=async(x,y)=>{mobile?await p.touchscreen.tap(x,y):await p.mouse.click(x,y);await new Promise(r=>setTimeout(r,450))};
  await openBell(); ok(await isOpen(),tag+' opens');
  const items=await p.$$eval('.mead-bell-item',e=>e.map(x=>x.textContent)); ok(items.length>0,tag+' has items '+items.length);
  // إغلاق بالضغط خارج اللوحة: أماكن مختلفة
  const W=mobile?390:1280,H=mobile?844:800;
  for(const [nm,x,y] of [['lower page',W/2,H*0.6],['middle',W/2,H*0.8],['right edge',W-10,H*0.5]]){
    if(!(await isOpen()))await openBell();
    const box=await (await p.$('.mead-bell-panel')).boundingBox();
    if(y>box.y&&y<box.y+box.height&&x>box.x&&x<box.x+box.width) continue;
    await tap(x,y); ok(!(await isOpen()),tag+' closes on outside tap: '+nm);
  }
  // Escape
  if(!mobile){await openBell(); await p.keyboard.press('Escape'); await new Promise(r=>setTimeout(r,200)); ok(!(await isOpen()),tag+' Escape closes');}
  // سحب/تمرير خارجي لا يترك اللوحة (لمس) — الضغط على زر الجرس يبدّل
  await openBell(); {const r=await p.evaluate(()=>{const b=document.querySelector('.mead-bell-btn').getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]});console.log('DBG',tag,r,await p.evaluate(([x,y])=>{const e=document.elementFromPoint(x,y);return e.tagName+'.'+e.className},r));await tap(r[0],r[1]);} ok(!(await isOpen()),tag+' bell button toggles closed');
  // فتح كل إشعار لصفحته
  for(const [sec,txt] of targets){
    await openBell();
    const idx=await p.$$eval('.mead-bell-item',(e,t)=>e.findIndex(x=>x.textContent.includes(t)),txt);
    if(idx<0){ok(false,tag+' notification not found: '+txt);await p.keyboard.press('Escape').catch(()=>{});continue}
    // نعود لصفحة الرئيسية أولًا
    await p.evaluate(()=>{history.pushState({},'',location.pathname+'#'+(location.hash.slice(1).split('/')[0]||'')+'/home');dispatchEvent(new PopStateEvent('popstate'))}); 
    const els=await p.$$('.mead-bell-item'); await els[idx].click(); await new Promise(r=>setTimeout(r,600));
    ok(!(await isOpen()),tag+' panel closes after opening "'+txt+'"');
    const h=await p.evaluate(()=>location.hash); ok(h.endsWith('/'+sec),tag+' "'+txt+'" opens section '+sec+' (hash '+h+')');
    const active=await p.$eval('nav[aria-label="التنقل الرئيسي"] button[aria-current=page]',e=>e.textContent).catch(()=>null); ok(sec==='home'?true:!!active,tag+' menu highlights: '+active);
    if(mobile&&role==='admin'&&sec==='payments') await p.screenshot({path:'/downloads/notif-admin-payments-390.png'});
  }
  // علامة مقروء: بعد الفتح يقل العداد
  if(mobile&&role==='admin'){ await openBell(); await p.screenshot({path:'/downloads/notif-admin-open-390.png'}); }
  await p.close();
}
console.log(`PASS ${pass} FAIL ${fail}`); await b.close(); process.exit(fail?1:0);
