// الإنتاج (بلا MEAD_DEMO) لا يقبل وقتاً من العميل: لا حجز لرحلة فائتة بتمرير now قديم
import { spawn } from 'node:child_process'; import { rmSync } from 'node:fs'; import { DRV } from './test-docs.mjs';
const DB='/tmp/cc.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const env={...process.env,PORT:'8893',MEAD_DB:DB,MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123'}; delete env.MEAD_DEMO;
const srv=spawn('node',['app/server.mjs'],{env,stdio:'ignore'}); process.on('exit',()=>srv.kill()); await new Promise(r=>setTimeout(r,1500));
let p=0,f=0; const ok=(c,n)=>c?p++:(f++,console.log('FAIL '+n));
const api=async(m,path,{token,body}={})=>{const r=await fetch('http://localhost:8893/api'+path,{method:m,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,json:await r.json().catch(()=>({}))}};
const adm=(await api('POST','/auth/login',{body:{identifier:'01000000000',password:'admin-demo-123'}})).json.token;
const a=await api('POST','/auth/driver/apply',{body:{...DRV,name:'أحمد محمود علي',phone:'01033333333',password:'driver1x-longpass-2026'}});
await api('POST',`/admin/drivers/${a.json.user.id}/status`,{token:adm,body:{status:'approved'}});
const dt=(await api('POST','/auth/login',{body:{identifier:'01033333333',password:'driver1x-longpass-2026'}})).json.token;
const pt=(await api('POST','/auth/register',{body:{role:'passenger',name:'سارة محمد أحمد',phone:'01077777777',password:'pass123x-longpass-2026'}})).json.token;
const today=new Date(Date.now()+2*3600e3).toISOString().slice(0,10);
const cr=await api('POST','/trips',{token:dt,body:{from:'جهينة',to:'الكوامل',date:today,time:'00:01',end:'00:30'}});
ok(cr.status===200,'past-time trip created for the test: '+cr.status);
const T=(await api('GET','/trips',{token:dt})).json.trips.slice(-1)[0];
const r=await api('POST','/bookings',{token:pt,body:{trip_id:T.id,stop:T.stops[0].name,seats:1,name:'سارة محمد',phone:'01077777777',now:'2000-01-01 00:00'}});
ok(r.status===400,'client-supplied now is ignored, past trip refused: '+r.status+' '+JSON.stringify(r.json).slice(0,60));
const put=v=>api('PUT','/settings',{token:adm,body:{values:v}});
ok((await put({capacity:'abc'})).status===400&&(await put({capacity:'20'})).status===400&&(await put({fare:'-5'})).status===400&&(await put({driverShare:'1e3'})).status===400,'bad numeric settings refused');
ok((await put({capacity:'14',fare:'35',driverShare:'30'})).status===200&&(await put({'routeFare:جهينة|الكوامل':''})).status===200,'valid settings and empty route fare still accepted');
// جلسات منتهية تُنظَّف عند الدخول التالي دون المساس بالسارية
console.log('client-clock',p,'fail',f); process.exit(f?1:0);
