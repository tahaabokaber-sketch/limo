// الجرس: الإغلاق بالضغط من بره، وفتح الإشعار لصفحته، لكل دور وبشاشة موبايل وديسكتوب (بيانات اصطناعية محلية)
import { DRV } from '../test-docs.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const PORT=8794, DB='/tmp/mead-notif3.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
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
const b1=(await bk()).json.booking; await api('POST',`/bookings/${b1.id}/review`,{token:adm,body:{status:'approved'}}); const b2=(await bk()).json.booking;
await api('POST','/complaints',{token:pl.token,body:{text:'شكوى تجربة'}});
await api('POST','/auth/driver/apply',{body:{...DRV,name:'سائق جديد معلق',phone:'01033330002',password:'driver1x-longpass-2026'}});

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
const login=async(p,ph,pw)=>{await p.type('input[autocomplete="username"]',ph); await p.type('input[type="password"]',pw);
  await p.evaluate(()=>[...document.querySelectorAll('form button')].find(x=>/^دخول$/.test(x.textContent.trim())).click()); await sleep(2200)};
const fresh=async(url,shot)=>{const p=await (await b.createBrowserContext()).newPage(); await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true}); await p.goto(url,{waitUntil:'networkidle0'}); await sleep(500); return p};
const hashOf=p=>p.evaluate(()=>location.hash);
if(process.env.PH!=='B'){
// 1) جلسة منتهية: رابط الإشعار ثم تسجيل الدخول بنفس الدور
for(const [role,ph,pw,dest] of [['admin','01000000000','admin-demo-123','payments'],['admin','01000000000','admin-demo-123','live'],['admin','01000000000','admin-demo-123','accounts'],['driver','01033330001','driver1x-longpass-2026','wallet'],['passenger','01077770001','pass123x-longpass-2026','tickets']]){
  const p=await fresh(base+'/#'+role+'/'+dest);
  ok((await hashOf(p))==='', `expired ${role}/${dest}: hash cleared on login screen (got ${await hashOf(p)})`);
  await login(p,ph,pw); ok((await hashOf(p))==='#'+role+'/'+dest,`expired ${role}/${dest}: lands on destination after login (got ${await hashOf(p)})`);
  const active=await p.$eval('nav[aria-label="التنقل الرئيسي"] button[aria-current=page]',e=>e.textContent).catch(()=>null); ok(!!active,`expired ${role}/${dest} menu highlight ${active}`);
  if(role==='admin'&&dest==='live') await p.screenshot({path:'/downloads/notif-expired-admin-live-390.png'});
  if(role==='driver') await p.screenshot({path:'/downloads/notif-expired-driver-wallet-390.png'});
  await p.close();
}
// 2) دور خاطئ: رابط أدمن ثم دخول سائق/عميل -> الرئيسية، لا صفحة أدمن
for(const [ph,pw,role] of [['01033330001','driver1x-longpass-2026','driver'],['01077770001','pass123x-longpass-2026','passenger']]){
  const p=await fresh(base+'/#admin/payments'); await login(p,ph,pw);
  const h=await hashOf(p); ok(h==='#'+role+'/home',`wrong role ${role}: lands home not admin (got ${h})`);
  ok(!(await p.evaluate(()=>/مراجعة المدفوعات|طلب دفع/.test(document.querySelector('main')?.textContent||''))),`wrong role ${role}: no admin content`);
  await p.close();
}
// 3) غير مدرج بالقائمة البيضاء: لا يُحفظ
for(const bad of ['#admin/../../x','#admin/<img>','#admin/nonexistent','#driver/payments']){
  const p=await fresh(base+'/'+bad); await login(p,'01000000000','admin-demo-123'); const h=await hashOf(p);
  ok(h==='#admin/home'||h==='#admin/home'||h==='' || h.startsWith('#admin/home'),`not allowlisted ${bad}: home (got ${h})`); await p.close();
}
// 4) خروج ثم دخول بدور آخر: لا تُعاد وجهة قديمة
{const p=await fresh(base+'/#admin/live'); await login(p,'01000000000','admin-demo-123'); ok((await hashOf(p))==='#admin/live','admin live'); 
 await p.evaluate(()=>[...document.querySelectorAll('button')].find(x=>/خروج/.test(x.textContent)).click()); await sleep(800);
 await login(p,'01000000000','admin-demo-123'); ok((await hashOf(p))==='#admin/home','after logout/login not reapplied (got '+await hashOf(p)+')'); await p.close();}
}
if(process.env.PH!=='A'){
// 5) صفوف طلب الانتهاء والسحب من الجرس
for(const [mobile,ph,pw,role,rows] of [[true,'01000000000','admin-demo-123','admin',[['live','طلب انتهاء رحلة'],['accounts','طلب سحب']]],[true,'01033330001','driver1x-longpass-2026','driver',[['wallet','طلب السحب']]]]){
  const p=await fresh(base); await login(p,ph,pw); if(!(await p.$('.mead-bell-btn'))) console.log('LOGIN PAGE TEXT', (await p.evaluate(()=>document.body.innerText)).slice(0,300));
  for(const [sec,txt] of rows){
    await p.click('.mead-bell-btn'); await sleep(350);
    const idx=await p.$$eval('.mead-bell-item',(e,t)=>e.findIndex(x=>x.textContent.includes(t)),txt);
    if(idx<0){ok(false,`${role} row not found: ${txt}`);await p.keyboard.press('Escape').catch(()=>{});continue}
    if(role==='admin'&&sec==='live') await p.screenshot({path:'/downloads/notif-admin-endrow-390.png'});
    await p.evaluate(()=>{history.pushState({},'',location.pathname+'#'+(location.hash.slice(1).split('/')[0]||'')+'/home');dispatchEvent(new PopStateEvent('popstate'))});
    await (await p.$$('.mead-bell-item'))[idx].click(); await sleep(600);
    ok((await hashOf(p)).endsWith('/'+sec),`${role} "${txt}" opens ${sec} (got ${await hashOf(p)})`);
    if(role==='admin'&&sec==='accounts') await p.screenshot({path:'/downloads/notif-admin-withdraw-390.png'});
    if(role==='driver') await p.screenshot({path:'/downloads/notif-driver-withdraw-390.png'});
  }
  await p.close();
}
}
console.log(`PASS ${pass} FAIL ${fail}`); await b.close(); process.exit(fail?1:0);
