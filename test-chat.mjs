import https from 'node:https'; import { spawn } from 'node:child_process'; import { rmSync, readFileSync } from 'node:fs'; import crypto from 'node:crypto';
import { DRV } from './test-docs.mjs'; import { generateVapid } from './app/push.mjs';
const DB='/tmp/chat.db'; for (const s of ['','-wal','-shm']) rmSync(DB+s,{force:true});
const got=[]; const mock=https.createServer({key:readFileSync('/tmp/pk.pem'),cert:readFileSync('/tmp/pc.pem')},(q,r)=>{q.on('data',()=>{});q.on('end',()=>{got.push(q.url);r.writeHead(201);r.end()})});
await new Promise(r=>mock.listen(8879,r)); const v=generateVapid();
const srv=spawn('node',['app/server.mjs'],{env:{...process.env,PORT:'8878',MEAD_DB:DB,MEAD_DEMO:'1',MEAD_ADMIN_PHONE:'01000000000',MEAD_ADMIN_PASSWORD:'admin-demo-123',VAPID_PUBLIC_KEY:v.publicKey,VAPID_PRIVATE_KEY:v.privateKey,NODE_TLS_REJECT_UNAUTHORIZED:'0'},stdio:'ignore'});
process.on('exit',()=>{srv.kill();mock.close()}); await new Promise(r=>setTimeout(r,1500));
const base='http://localhost:8878/api'; let p=0,f=0; const ok=(c,n)=>c?p++:(f++,console.log('FAIL '+n));
const api=async(m,path,{token,body}={})=>{const r=await fetch(base+path,{method:m,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,json:await r.json().catch(()=>({}))}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sub=n=>{const e=crypto.createECDH('prime256v1');e.generateKeys();return{endpoint:'https://localhost:8879/push/'+n,keys:{p256dh:e.getPublicKey().toString('base64url'),auth:crypto.randomBytes(16).toString('base64url')}}};
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const adm=(await api('POST','/auth/login',{body:{identifier:'01000000000',password:'admin-demo-123'}})).json.token;
const mkd=async(n,ph)=>{const a=await api('POST','/auth/driver/apply',{body:{...DRV,name:n,phone:ph,password:'driver1x-longpass-2026'}});await api('POST',`/admin/drivers/${a.json.user.id}/status`,{token:adm,body:{status:'approved'}});const t=(await api('POST','/auth/login',{body:{identifier:ph,password:'driver1x-longpass-2026'}})).json.token;await api('POST','/push/subscribe',{token:t,body:{subscription:sub('d'+ph)}});return t};
const d1=await mkd('أحمد محمود علي','01033333333'), d2=await mkd('سائق آخر محمد','01044444444');
const mk=async(n,ph)=>{const t=(await api('POST','/auth/register',{body:{role:'passenger',name:n,phone:ph,password:'pass123x-longpass-2026',method:'فودافون كاش'}})).json.token;await api('POST','/push/subscribe',{token:t,body:{subscription:sub('p'+ph)}});return t};
const p1=await mk('سارة محمد أحمد','01077777777'),p2=await mk('علي حسن محمود','01011111111');
const day=new Date(Date.now()+864e5).toISOString().slice(0,10);
await api('POST','/trips',{token:d1,body:{from:'جهينة',to:'الكوامل',date:day,time:'15:00',end:'16:00'}});
const T=((await api('GET','/trips',{token:d1})).json.trips).slice(-1)[0];
const bk=(await api('POST','/bookings',{token:p1,body:{trip_id:T.id,stop:T.stops[0].name,seats:1,name:'سارة محمد',phone:'01077777777',sender:'01077777777',receipt:PNG}})).json.booking;
const bk2=(await api('POST','/bookings',{token:p2,body:{trip_id:T.id,stop:T.stops[0].name,seats:1,name:'علي حسن',phone:'01011111111',sender:'01011111111',receipt:PNG}})).json.booking;
ok((await api('GET','/chats/'+bk.id,{token:p1})).status===404,'chat closed until booking approved');
await api('POST','/bookings/'+bk.id+'/review',{token:adm,body:{status:'approved'}});
await api('POST','/bookings/'+bk2.id+'/review',{token:adm,body:{status:'approved'}});
const send=(tok,id,text)=>api('POST','/chats/'+id,{token:tok,body:{text}});
await sleep(1200);
got.length=0;
ok((await send(p1,bk.id,'السلام عليكم، هستناك عند الموقف')).status===200,'rider sends'); await sleep(500);
ok(got.filter(x=>x==='/push/d01033333333').length===1&&got.length===1,'only the driver pushed: '+JSON.stringify(got));
got.length=0;
ok((await send(d1,bk.id,'تمام، هوصل 3 إلا ربع')).status===200,'driver replies'); await sleep(500);
ok(got.length===1&&got[0]==='/push/p01077777777','only the rider pushed');
const th=(await api('GET','/chats/'+bk.id,{token:p1})).json; ok(th.messages.length===2&&th.messages[0].mine===true&&th.messages[1].mine===false&&th.thread.writable&&th.thread.other_name.includes('أحمد'),'rider sees both, mine flag, writable');
const dv=(await api('GET','/chats/'+bk.id,{token:d1})).json; ok(dv.messages[0].mine===false&&dv.thread.other_name.includes('سارة'),'driver view');
ok((await api('GET','/chats/'+bk.id,{token:p2})).status===404&&(await api('GET','/chats/'+bk.id,{token:d2})).status===404,'outsiders blocked (other rider, other driver)');
ok((await send(p2,bk.id,'x')).status===404&&(await send(d2,bk.id,'x')).status===404,'outsiders cannot send');
ok((await send(p1,bk.id,'  ')).status===400&&(await send(p1,bk.id,'ا'.repeat(501))).status===400,'empty and too long rejected');
ok((await api('GET','/chats/'+bk.id,{token:adm})).json.messages.length===2,'admin reads thread');
ok((await api('POST','/chats/'+bk.id,{token:adm,body:{text:'x'}})).status===403,'admin cannot post (monitor only)');
ok((await api('GET','/admin/chats',{token:p1})).status===403,'rider cannot list all chats');
const ls=(await api('GET','/admin/chats',{token:adm})).json; ok(ls.chats.length===1&&ls.chats[0].n===2&&ls.chats[0].passenger_name.includes('سارة'),'admin list');
// close / reopen
await api('POST','/admin/chats/'+bk.id+'/close',{token:adm,body:{}}); ok((await send(p1,bk.id,'هل قفلت؟')).status===400,'closed thread refuses'); ok((await api('GET','/chats/'+bk.id,{token:p1})).json.thread.writable===false,'not writable when closed');
await api('POST','/admin/chats/'+bk.id+'/close',{token:adm,body:{closed:false}}); ok((await send(p1,bk.id,'تمام')).status===200,'reopened');
// mute
const pid=ls.chats[0].passenger_id;
ok((await api('POST','/admin/chat-mutes',{token:adm,body:{user_id:pid}})).status===200,'mute rider'); ok((await send(p1,bk.id,'؟')).status===400,'muted rider cannot send'); ok((await send(d1,bk.id,'أنا لسه هنا')).status===200,'driver still can');
await api('POST','/admin/chat-mutes',{token:adm,body:{user_id:pid,muted:false}}); ok((await send(p1,bk.id,'رجعت')).status===200,'unmuted');
// rate limit
let last; for(let i=0;i<16;i++) last=await send(d1,bk.id,'م'+i); ok(last.status===429,'rate limit after 15/min: '+last.status);
// read-only after trip ends
await api('POST','/trips/'+T.id+'/start',{token:d1}); ok((await send(p1,bk.id,'في الطريق؟')).status!==404,'still open while enroute');
await api('POST','/trips/'+T.id+'/end',{token:d1}); await api('POST','/trips/'+T.id+'/confirm-end',{token:adm});
ok((await send(p1,bk.id,'شكراً')).status===400,'read-only after trip completes'); ok((await api('GET','/chats/'+bk.id,{token:p1})).json.messages.length>5,'history still readable');
// delete
const n0=(await api('GET','/admin/chats',{token:adm})).json.chats[0].n; const del=await api('POST','/admin/chats/'+bk.id+'/delete',{token:adm}); ok(del.status===200&&del.json.removed===n0,'admin deletes thread');
ok((await api('GET','/admin/chats',{token:adm})).json.chats.length===0&&(await api('GET','/chats/'+bk.id,{token:p1})).json.messages.length===0,'thread gone');
console.log('chat',p,'fail',f); process.exit(f?1:0);
