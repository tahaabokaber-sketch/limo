// تحكم الإدارة في النشرة: صلاحيات، تشغيل/إيقاف، اختيار الاتجاهات مستقلاً عن فتح الخط، المدة، المسح، وبلا أسماء
import { spawn } from 'node:child_process'; import { rmSync } from 'node:fs';
const DB='/tmp/bla.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const srv=spawn('node',['app/server.mjs'],{env:{...process.env,PORT:'8892',MEAD_DB:DB,MEAD_DEMO:'1',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123'},stdio:'ignore'});
process.on('exit',()=>srv.kill()); await new Promise(r=>setTimeout(r,1500));
const base='http://localhost:8892/api'; let p=0,f=0; const ok=(c,n)=>c?p++:(f++,console.log('FAIL '+n));
const api=async(m,path,{token,body}={})=>{const r=await fetch(base+path,{method:m,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,json:await r.json().catch(()=>({}))}};
const adm=(await api('POST','/auth/login',{body:{identifier:'01000000000',password:'admin-demo-123'}})).json.token;
const reg=async(n,ph)=>(await api('POST','/auth/register',{body:{role:'passenger',name:n,phone:ph,password:'pass123x-longpass-2026',method:'فودافون كاش'}})).json.token;
const P1=await reg('سارة محمد أحمد','01077777777'),P2=await reg('يوسف علي حسن','01066666666'),P3=await reg('منى سمير فؤاد','01055555555');
const K={from:'جهينة',to:'الكوامل'},R={from:'الكوامل',to:'جهينة'},O={from:'جهينة',to:'الجامعة القديمة'};
const cnt=(j,x)=>j.directions.find(y=>y.from===x.from&&y.to===x.to)?.count;
ok((await api('GET','/admin/bulletin',{token:P1})).status===403&&(await api('PUT','/admin/bulletin',{token:P1,body:{enabled:false}})).status===403&&(await api('POST','/admin/bulletin/clear',{token:P1,body:{}})).status===403,'passenger cannot use admin control');
const a0=(await api('GET','/admin/bulletin',{token:adm})).json;
ok(a0.enabled&&a0.directions.length>=2&&a0.directions.find(x=>x.from===R.from&&x.to===R.to)?.shown===true,'admin sees all lines; default shows both Kawamel directions: '+JSON.stringify(a0.directions.map(x=>[x.from,x.to,x.shown,x.line_open])));
const pub0=(await api('GET','/bulletin',{token:P1})).json;
ok(cnt(pub0,K)===0&&cnt(pub0,R)===0&&pub0.directions.length===2,'public shows exactly the two Kawamel directions by default (return direction works even if its line is closed for booking)');
ok((await api('POST','/bulletin',{token:P1,body:R})).status===200,'rider posts from-Kawamel direction');
await api('POST','/bulletin',{token:P2,body:K});
ok((await api('POST','/bulletin',{token:P3,body:O})).status===400,'hidden direction (Old University) not postable by default');
const a1=(await api('GET','/admin/bulletin',{token:adm})).json;
ok(a1.total===2&&!/سارة|يوسف|0107|0106/.test(JSON.stringify(a1)),'admin sees counts, no names/phones');
// إظهار اتجاه جديد
ok((await api('PUT','/admin/bulletin',{token:adm,body:{directions:[K,R,O]}})).status===200&&(await api('POST','/bulletin',{token:P3,body:O})).status===200,'admin shows Old University; rider can post it');
ok(cnt((await api('GET','/bulletin',{token:P1})).json,O)===1,'public now lists 3 directions');
// إخفاء اتجاه يمسح إعلاناته
await api('PUT','/admin/bulletin',{token:adm,body:{directions:[K,R]}});
const h=(await api('GET','/bulletin',{token:P3})).json;
ok(h.directions.length===2&&h.mine===null,'hiding a direction removes it and its posts');
// مسح اتجاه واحد ثم الكل
ok((await api('POST','/admin/bulletin/clear',{token:adm,body:R})).json.removed===1&&cnt((await api('GET','/bulletin',{token:P2})).json,K)===1,'clear one direction only');
await api('POST','/bulletin',{token:P1,body:R});
ok((await api('POST','/admin/bulletin/clear',{token:adm,body:{}})).json.removed===2&&(await api('GET','/bulletin',{token:P2})).json.total===0,'clear all');
// مدة الإعلان
ok((await api('PUT','/admin/bulletin',{token:adm,body:{ttl_min:10}})).status===400&&(await api('PUT','/admin/bulletin',{token:adm,body:{ttl_min:60}})).status===200,'ttl validated 30..240');
await api('POST','/bulletin',{token:P1,body:K});
const m=(await api('GET','/bulletin',{token:P1})).json.mine; ok(Math.abs(m.expires_ms-Date.now()-60*60000)<30000,'new post uses configured 60 min ttl');
ok((await api('PUT','/admin/bulletin',{token:adm,body:{directions:[{from:'x',to:'y'}]}})).status===400,'unknown direction rejected');
// إيقاف كامل
ok((await api('PUT','/admin/bulletin',{token:adm,body:{enabled:false}})).status===200,'admin turns off');
const off=(await api('GET','/bulletin',{token:P1})).json;
ok(off.enabled===false&&off.directions.length===0&&off.mine===null&&(await api('POST','/bulletin',{token:P1,body:K})).status===400,'when off: nothing shown, posting refused, old posts cleared');
await api('PUT','/admin/bulletin',{token:adm,body:{enabled:true}});
ok((await api('GET','/bulletin',{token:P2})).json.total===0&&(await api('POST','/bulletin',{token:P2,body:K})).status===200,'turning on again starts clean and works');
console.log(`bulletin-admin: ${p} passed, ${f} failed`); srv.kill(); process.exit(f?1:0);
