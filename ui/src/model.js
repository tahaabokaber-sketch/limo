export let places=['جهينة','الكوامل'];

export let routes=[['جهينة','الكوامل'],['الكوامل','جهينة']];

export let routeStops={'جهينة|الكوامل':['الموقف','عصارة سروجه','الصيانة','الحميات','بنزينة كمال المرسى','الجامعة'],'الكوامل|جهينة':['الجامعة','بنزينة كمال المرسى','الحميات','الصيانة','عصارة سروجه','الموقف']};

// كل الخطوط (نشطة وغير نشطة) كما تأتي من الخادم؛ الواجهة تعرض للسائق/العميل النشطة فقط
export let routesAll=[{from:'جهينة',to:'الكوامل',stops:routeStops['جهينة|الكوامل'],active:true},{from:'الكوامل',to:'جهينة',stops:routeStops['الكوامل|جهينة'],active:true}];

export function setRouteData(all){
 if(!Array.isArray(all)||!all.length)return;
 routesAll=all.map(r=>({from:r.from,to:r.to,stops:Array.isArray(r.stops)&&r.stops.length?r.stops:[r.from,r.to],active:!!r.active}));
 const act=routesAll.filter(r=>r.active);
 if(!act.length)return;
 routes=act.map(r=>[r.from,r.to]);
 routeStops=Object.fromEntries(routesAll.map(r=>[r.from+'|'+r.to,r.stops]));
 places=[...new Set(act.flatMap(r=>[r.from,r.to]))];
}

const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
export const today=()=>{const c=cairoParts();return c.year+'-'+c.month+'-'+c.day};
export const tomorrow=()=>ymd(new Date(Date.now()+864e5));
export const nowHM=()=>{const c=cairoParts();return c.hour+':'+c.minute};
export const day=tomorrow();

export const toMin=x=>{const[a,b]=x.split(':').map(Number);return a*60+b};
export const toHM=m=>pad(Math.floor(m/60))+':'+pad(m%60);
export const addMin=(hm,m)=>toHM(toMin(hm)+m);

export const stopTimes=(from,to,time,end)=>{const stops=routeStops[from+'|'+to]||[];return stops.map((name,i)=>({name,time:i===0?time:i===stops.length-1?end:addMin(time,i===1?10:10+5*(i-1))}))};

export const id=()=>Math.random().toString(36).slice(2,9);

export const phoneOk=x=>/^01\d{9}$/.test(x);

export const emailOk=x=>/^.+@.+\..+$/.test(x);

export const nameOk=x=>x.trim().split(/\s+/).length>=2;

export const initial={version:4,theme:'light',drivers:[{id:'D1',name:'أحمد محمود علي حسن',phone:'01000000000',password:null,status:'approved',car:'تويوتا هاي إيس · أبيض',plate:'س و ج · ١٢٣٤ (تجريبي)',verification:null}],driverLogged:null,auth:{passengers:[],passengerId:null,recovery:null},passengerBlocked:false,blockedPhones:[],settings:{cash:'رقم تجريبي غير صالح للتحويل',insta:'mead-demo@example.invalid',supportPhone:'رقم تجريبي غير مفعل',adminWhatsApp:'01000000000',email:'support@example.invalid',fare:35},trips:[
{id:'M801',from:'جهينة',to:'الكوامل',date:day,time:'08:00',end:'09:00',driverId:'D1',driver:'أحمد محمود علي حسن',car:'تويوتا هاي إيس · أبيض',plate:'س و ج · ١٢٣٤ (تجريبي)',status:'open',arrived:null,fare:35,stops:[{name:'الموقف',time:'08:00'},{name:'عصارة سروجه',time:'08:10'},{name:'الصيانة',time:'08:15'},{name:'الحميات',time:'08:20'},{name:'بنزينة كمال المرسى',time:'08:25'},{name:'الجامعة',time:'09:00'}]},
{id:'M802',from:'الكوامل',to:'جهينة',date:day,time:'10:00',end:'11:00',driverId:'D1',driver:'أحمد محمود علي حسن',car:'تويوتا هاي إيس · أبيض',plate:'س و ج · ١٢٣٤ (تجريبي)',status:'open',arrived:null,fare:35,stops:[{name:'الجامعة',time:'10:00'},{name:'بنزينة كمال المرسى',time:'10:10'},{name:'الحميات',time:'10:15'},{name:'الصيانة',time:'10:20'},{name:'عصارة سروجه',time:'10:25'},{name:'الموقف',time:'11:00'}]}
],withdrawals:[],bookings:[],ledger:[],seen:{},complaints:[],log:[]};

export const occupied=(s,t)=>{const local=s.bookings.filter(b=>b.trip===t&&b.status!=='rejected'&&b.status!=='cancelled').reduce((n,b)=>n+b.seats,0);const srv=(s.trips||[]).find(x=>x.id===t)?.taken;return Math.max(local,Number.isInteger(srv)?srv:0)};

export const earnings=(s,driverId)=>s.ledger.filter(l=>!driverId||l.driverId===driverId).reduce((n,l)=>n+l.driver,0);
export const availableBalance=(s,driverId)=>s.ledger.filter(l=>!l.paid&&(!driverId||l.driverId===driverId)).reduce((n,l)=>n+l.driver,0)-s.withdrawals.filter(w=>(!driverId||w.driverId===driverId)&&w.status==='pending').reduce((n,w)=>n+w.amount,0);

export const money=(n)=>new Intl.NumberFormat('ar-EG').format(n)+' ج';

export const currentDriver=s=>s.drivers.find(d=>d.id===s.driverLogged)||s.drivers.find(d=>d.status==='approved')||s.drivers[0]||null;

export const currentPassenger=s=>s.auth.passengers.find(p=>p.id===s.auth.passengerId)||null;

export const tripPast=t=>t.date<today()||(t.date===today()&&t.time<=nowHM());

export const tripStatus=(t)=>t.status==='open'&&tripPast(t)?'past':t.status;

export const ROLE_SECTIONS={passenger:['home','tickets','support'],driver:['home','wallet'],admin:['payments','drivers','accounts','live','customers','disputes']};
export function unseenItems(s,role,section,ownerId){
 switch(role+':'+section){
  case 'passenger:home':return s.trips.filter(t=>t.status==='open'&&!tripPast(t)).map(t=>t.id);
  case 'passenger:tickets':return s.bookings.filter(b=>b.mine&&(ownerId==='guest'?!b.passengerId:b.passengerId===ownerId)&&(b.status==='approved'||b.status==='rejected')).map(b=>b.id);
  case 'passenger:support':return s.complaints.filter(c=>c.solved).map(c=>c.id);
  case 'driver:home':{if(!ownerId)return[];const my=new Set(s.trips.filter(t=>(t.driverId||'D1')===ownerId).map(t=>t.id));return s.bookings.filter(b=>my.has(b.trip)&&b.status!=='cancelled').map(b=>b.id);}
  case 'driver:wallet':{if(!ownerId)return[];return s.withdrawals.filter(w=>w.driverId===ownerId&&w.status!=='pending').map(w=>w.id);}
  case 'admin:payments':return s.bookings.filter(b=>b.status==='pending').map(b=>b.id);
  case 'admin:drivers':return s.drivers.filter(d=>d.status==='pending').map(d=>d.id);
  case 'admin:accounts':return s.withdrawals.filter(w=>w.status==='pending').map(w=>w.id);
  case 'admin:live':return s.trips.filter(t=>t.status==='ending').map(t=>t.id);
  case 'admin:customers':return s.auth.passengers.map(p=>p.id);
  case 'admin:disputes':return s.complaints.filter(c=>!c.solved).map(c=>c.id);
  default:return[];
 }
}
export const ownerOf=(s,role)=>role==='admin'?'admin':role==='driver'?(currentDriver(s)?.id||'none'):(currentPassenger(s)?.id||'guest');
export const seenKeyFor=(s,role,section)=>role+':'+section+'@'+role+':'+ownerOf(s,role);
export const unseenCount=(s,role,section)=>{const items=unseenItems(s,role,section,ownerOf(s,role));if(!items.length)return 0;const seen=Array.isArray(s.seen?.[seenKeyFor(s,role,section)])?s.seen[seenKeyFor(s,role,section)]:[];return items.reduce((n,x)=>n+(seen.includes(x)?0:1),0)};
export const isUnseen=(s,key,id)=>{const seen=s.seen?.[key];return Array.isArray(seen)&&!seen.includes(id)};

export function normalizeState(v){
 if(!v||typeof v!=='object')v=initial;
 if(v.version!==2&&v.version!==3&&v.version!==initial.version)return initial;
 const out={...initial,...v,settings:{...initial.settings,...(v.settings||{})}};
 if(!Array.isArray(out.drivers)||!out.drivers.length){
  out.drivers=[{id:'D1',name:v.driverName||initial.drivers[0].name,phone:v.driverPhone||initial.drivers[0].phone,password:v.driverPassword??null,status:v.driverStatus||'approved',car:v.vehicle?.car||initial.drivers[0].car,plate:v.vehicle?.plate||initial.drivers[0].plate,verification:v.verification||null}];
  out.driverLogged=v.driverLogged?'D1':null;
 }
 const a=v.auth||{};
 if(!Array.isArray(a.passengers)){
  out.auth={passengers:a.passenger?[{id:'P1',...a.passenger}]:[],passengerId:a.passengerLogged&&a.passenger?'P1':null,recovery:a.recovery||null};
 }else out.auth={...initial.auth,...a};
 out.trips=(out.trips||[]).map(t=>({driverId:'D1',arrived:null,...t}));
 if(!Array.isArray(out.withdrawals))out.withdrawals=[];
 out.version=initial.version;
 const owners=[{role:'admin',id:'admin'},...out.drivers.map(d=>({role:'driver',id:d.id})),...out.auth.passengers.map(p=>({role:'passenger',id:p.id})),{role:'passenger',id:'guest'}];
 const old=v.seen&&typeof v.seen==='object'?v.seen:{};
 out.seen={};
 for(const o of owners)for(const sec of ROLE_SECTIONS[o.role]){
  const k=o.role+':'+sec+'@'+o.role+':'+o.id;
  const legacy=v.version===3&&Array.isArray(old[o.role+':'+sec])&&old[o.role+':'+sec].length?old[o.role+':'+sec]:null;
  const cur=Array.isArray(old[k])?old[k]:null;
  out.seen[k]=(cur||legacy||unseenItems(out,o.role,sec,o.id)).filter(x=>typeof x==='string').slice(-200);
 }
 return out;
}

export function transact(s,a){
 const next={...s,log:[{text:a.type,at:new Date().toISOString()},...s.log].slice(0,30)};

 switch(a.type){
 case 'theme':return {...s,theme:s.theme==='light'?'dark':'light'};

 case 'fares':return {...next,trips:s.trips.map(t=>({...t,fare:t.status==='open'?(a.value[t.from+'|'+t.to]??t.fare):t.fare})),settings:{...s.settings,routeFares:a.value}};

 case 'settings':return {...next,settings:{...s.settings,...a.value}};

 case 'driver':{const d=s.drivers.find(x=>x.id===a.id);if(!d)throw Error('لا يوجد حساب سائق بهذا المعرف');return {...next,drivers:s.drivers.map(x=>x.id===a.id?{...x,status:a.status}:x)};}

 case 'verify':{
  if(!nameOk(a.name))throw Error('اكتب الاسم ثنائياً على الأقل');
  if(!phoneOk(a.phone))throw Error('اكتب رقم موبايل مصري صحيح');
  if(s.drivers.some(d=>d.phone===a.phone))throw Error('هذا الرقم مسجل لسائق آخر في هذه النسخة');
  const d={id:'D'+id(),name:a.name.trim(),phone:a.phone,password:a.password||null,status:'pending',car:'',plate:'',verification:{name:a.name,phone:a.phone,documents:a.documents,photo:a.photo}};
  return {...next,drivers:[...s.drivers,d]};
 }
 case 'driverLogin':{
  const d=s.drivers.find(x=>x.phone===a.value.phone);
  if(!d)throw Error('رقم الموبايل غير مسجل لأي سائق في هذه النسخة');
  if(d.status==='blocked')throw Error('الحساب محظور في هذه المحاكاة');
  if(d.password&&a.value.password!==d.password)throw Error('كلمة المرور التجريبية غير صحيحة');
  return {...next,driverLogged:d.id};
 }
 case 'driverLogout':return {...next,driverLogged:null};

 case 'driverPassword':{
  const d=currentDriver(s);if(!d)throw Error('لا يوجد حساب سائق');
  if(d.password&&a.value.current!==d.password)throw Error('كلمة المرور الحالية غير صحيحة');
  if(!a.value.next||a.value.next.length<6)throw Error('اختر كلمة تجريبية من ٦ أحرف على الأقل');
  return {...next,drivers:s.drivers.map(x=>x.id===d.id?{...x,password:a.value.next}:x)};
 }
 case 'driverProfile':{
  const d=currentDriver(s);if(!d)throw Error('لا يوجد حساب سائق');
  if(!phoneOk(a.value.phone))throw Error('اكتب رقم موبايل مصري صحيح');
  if(s.drivers.some(x=>x.id!==d.id&&x.phone===a.value.phone))throw Error('هذا الرقم مسجل لسائق آخر');
  if(!a.value.car.trim()||!a.value.plate.trim())throw Error('أكمل بيانات السيارة واللوحة');
  return {...next,drivers:s.drivers.map(x=>x.id===d.id?{...x,phone:a.value.phone,car:a.value.car.trim(),plate:a.value.plate.trim()}:x)};
 }
 case 'block':return a.phone?{...next,blockedPhones:(s.blockedPhones||[]).includes(a.phone)?s.blockedPhones.filter(x=>x!==a.phone):[...(s.blockedPhones||[]),a.phone]}:{...next,passengerBlocked:!s.passengerBlocked};

 case 'passengerRegister':{
  const v=a.value;
  if(!nameOk(v.name))throw Error('اكتب الاسم ثنائياً على الأقل');
  if(!phoneOk(v.phone))throw Error('اكتب رقم موبايل مصري صحيح');
  if(v.email&&!emailOk(v.email))throw Error('صيغة البريد الإلكتروني غير صحيحة');
  if(s.auth.passengers.some(p=>p.phone===v.phone||(v.email&&p.email===v.email)))throw Error('يوجد حساب بهذه البيانات؛ سجّل الدخول');
  if(!v.password||v.password.length<6)throw Error('اختر كلمة مرور تجريبية من ٦ أحرف على الأقل');
  const p={id:'P'+id(),name:v.name.trim(),phone:v.phone,email:v.email||'',password:v.password,method:v.method||'فودافون كاش'};
  return {...next,auth:{passengers:[...s.auth.passengers,p],passengerId:p.id,recovery:null}};
 }
 case 'passengerLogin':{
  const idf=(a.value.identifier||'').trim();
  const p=s.auth.passengers.find(p=>p.phone===idf||(p.email&&p.email===idf));
  if(!p)throw Error('لا يوجد حساب بهذه البيانات في هذه النسخة');
  if(a.value.password!==p.password)throw Error('بيانات الدخول غير صحيحة');
  return {...next,auth:{...s.auth,passengerId:p.id,recovery:null}};
 }
 case 'passengerLogout':return {...next,auth:{...s.auth,passengerId:null}};

 case 'passengerRecover':{
  const idf=(a.value.identifier||'').trim();
  const p=s.auth.passengers.find(p=>p.phone===idf||(p.email&&p.email===idf));
  if(!p)throw Error('لم نجد حساباً بهذه البيانات في هذه النسخة');
  return {...next,auth:{...s.auth,recovery:{code:String(1000+Math.floor(Math.random()*9000)),passengerId:p.id}}};
 }
 case 'passengerReset':{
  if(!s.auth.recovery)throw Error('اطلب كود الاسترجاع أولاً');
  if((a.value.code||'').trim()!==s.auth.recovery.code)throw Error('كود الاسترجاع غير صحيح');
  if(!a.value.password||a.value.password.length<6)throw Error('اختر كلمة مرور تجريبية من ٦ أحرف على الأقل');
  const pid=s.auth.recovery.passengerId;
  return {...next,auth:{passengers:s.auth.passengers.map(p=>p.id===pid?{...p,password:a.value.password}:p),passengerId:pid,recovery:null}};
 }
 case 'passengerUpdate':{
  const p=currentPassenger(s);
  if(!p)throw Error('لا يوجد حساب مسجل');
  const v=a.value;
  if(v.name!==undefined&&!nameOk(v.name))throw Error('اكتب الاسم ثنائياً على الأقل');
  if(v.phone!==undefined&&!phoneOk(v.phone))throw Error('اكتب رقم موبايل مصري صحيح');
  if(v.email&&!emailOk(v.email))throw Error('صيغة البريد الإلكتروني غير صحيحة');
  const updated={...p,name:v.name!==undefined?v.name.trim():p.name,phone:v.phone??p.phone,email:v.email!==undefined?v.email:p.email,method:v.method??p.method};
  return {...next,auth:{...s.auth,passengers:s.auth.passengers.map(x=>x.id===p.id?updated:x)},bookings:s.bookings.map(b=>b.passengerId===p.id?{...b,name:updated.name,phone:updated.phone}:b)};
 }
 case 'passengerPassword':{
  const p=currentPassenger(s);
  if(!p)throw Error('لا يوجد حساب مسجل');
  if(a.value.current!==p.password)throw Error('كلمة المرور الحالية غير صحيحة');
  if(!a.value.next||a.value.next.length<6)throw Error('اختر كلمة مرور تجريبية من ٦ أحرف على الأقل');
  return {...next,auth:{...s.auth,passengers:s.auth.passengers.map(x=>x.id===p.id?{...x,password:a.value.next}:x)}};
 }
 case 'passengerDelete':{
  const p=currentPassenger(s);
  return {...next,auth:{passengers:s.auth.passengers.filter(x=>x.id!==p?.id),passengerId:null,recovery:null}};
 }
 case 'book':{const t=s.trips.find(t=>t.id===a.value.trip);
 if(!t||t.status!=='open'||(s.passengerBlocked||(s.blockedPhones||[]).includes(a.value.phone)))throw Error('الحجز غير متاح لهذه الرحلة حالياً');
 if(s.drivers.find(d=>d.id===t.driverId)?.status!=='approved')throw Error('الحجز غير متاح لهذه الرحلة حالياً');
 if(tripPast(t))throw Error('فات ميعاد هذه الرحلة؛ اختار رحلة قادمة');
 if(!nameOk(a.value.name||''))throw Error('اكتب الاسم ثنائياً على الأقل');
 if(!phoneOk(a.value.phone||''))throw Error('اكتب رقم موبايل مصري صحيح');
 if(!t.stops.some(p=>p.name===a.value.stop))throw Error('نقطة الركوب ليست من محطات هذه الرحلة');
 if(!Number.isInteger(a.value.seats)||a.value.seats<1||occupied(s,t.id)+a.value.seats>14)throw Error('عدد المقاعد المطلوب غير متاح');
 return {...next,bookings:[...s.bookings,{...a.value,id:'B'+id(),fare:t.fare,status:'pending',boarded:false,mine:true}]};
 }
 case 'review':{const b=s.bookings.find(b=>b.id===a.id);
 if(!b||b.status!=='pending')throw Error('تمت مراجعة هذا الطلب بالفعل');
 return {...next,bookings:s.bookings.map(b=>b.id===a.id?{...b,status:a.status}:b)};
 }
 case 'cancelBooking':{throw Error('إلغاء الحجز غير متاح');const b=s.bookings.find(b=>b.id===a.id);
 if(!b||(b.status!=='pending'&&b.status!=='approved'))throw Error('لا يمكن إلغاء هذا الحجز');
 const t=s.trips.find(t=>t.id===b.trip);
 if(t&&(t.status==='completed'||t.status==='cancelled'))throw Error('لا يمكن إلغاء حجز رحلة منتهية أو ملغية');
 if(b.boarded)throw Error('تم تأكيد الركوب بالفعل؛ الإلغاء عبر الإدارة');
 return {...next,bookings:s.bookings.map(b=>b.id===a.id?{...b,status:'cancelled'}:b)};
 }
 case 'cancelTrip':{throw Error('إلغاء الرحلة غير متاح');const t=s.trips.find(t=>t.id===a.id);
 if(!t||(t.status!=='open'&&t.status!=='enroute'))throw Error('لا يمكن إلغاء هذه الرحلة');
 return {...next,trips:s.trips.map(x=>x.id===t.id?{...x,status:'cancelled'}:x),bookings:s.bookings.map(b=>b.trip===t.id&&(b.status==='pending'||b.status==='approved')?{...b,status:'cancelled'}:b)};
 }
 case 'start':{const t=s.trips.find(t=>t.id===a.id);
 if(!t||t.status!=='open')throw Error('لا يمكن بدء هذه الرحلة');
 return {...next,trips:s.trips.map(x=>x.id===t.id?{...x,status:'enroute',arrived:null}:x)};
 }
 case 'arrive':{const t=s.trips.find(t=>t.id===a.id);
 if(!t||t.status!=='enroute')throw Error('تسجيل الوصول متاح أثناء الرحلة فقط');
 if(!t.stops.some((p,i)=>i>0&&p.name===a.stop))throw Error('هذه المحطة ليست من محطات الرحلة');
 return {...next,trips:s.trips.map(x=>x.id===t.id?{...x,arrived:a.stop}:x)};
 }
 case 'endTrip':{const d=currentDriver(s);const t=s.trips.find(t=>t.id===a.id);
 if(!t||(t.status!=='open'&&t.status!=='enroute'))throw Error('لا يمكن طلب انتهاء هذه الرحلة');
 if(d&&t.driverId!==d.id)throw Error('هذه الرحلة مسجلة باسم سائق آخر');
 return {...next,trips:s.trips.map(x=>x.id===t.id?{...x,status:'ending'}:x)};
 }
 case 'recordRefund':{const b=s.bookings.find(b=>b.id===a.id);const t=b&&s.trips.find(t=>t.id===b.trip);if(!b||b.status!=='approved'||!t||t.status!=='ending')throw Error('تسجيل رد المبلغ متاح لحجز معتمد في رحلة بانتظار تأكيد الإنهاء فقط');if(b.resolution)throw Error('سُجّل قرار لهذا الحجز من قبل');const n=String(a.note||'').trim();if(n.length<3||n.length>300)throw Error('اكتب ملاحظة قصيرة عن كيفية رد المبلغ (3 إلى 300 حرفًا)');return {...next,bookings:s.bookings.map(x=>x.id===b.id?{...x,resolution:'refunded_outside',resolution_note:n}:x)};}
 case 'confirmEnd':{const t=s.trips.find(t=>t.id===a.id);
 if(!t||t.status!=='ending'||s.ledger.some(l=>l.trip===t.id))throw Error('لا يوجد طلب انتهاء بانتظار التأكيد لهذه الرحلة');
 if(s.bookings.some(b=>b.trip===t.id&&b.status==='pending'))throw Error('راجع طلبات الدفع المعلقة أولاً');
 const bs=s.bookings.filter(b=>b.trip===t.id&&b.status==='approved'&&!b.resolution);
 const seats=bs.reduce((n,b)=>n+b.seats,0);
 if(!seats)return {...next,trips:s.trips.map(x=>x.id===t.id?{...x,status:'completed'}:x)};
 return {...next,trips:s.trips.map(x=>x.id===t.id?{...x,status:'completed'}:x),ledger:[...s.ledger,{id:'L'+id(),trip:t.id,driverId:t.driverId||'D1',seats,driver:seats*30,platform:bs.reduce((n,b)=>n+(b.fare-30)*b.seats,0),paid:false}]};
 }
 case 'withdraw':{const d=currentDriver(s);
 if(!d||d.status!=='approved')throw Error('يلزم حساب سائق معتمد لطلب السحب');
 const v=a.value;
 const amount=+v.amount;
 if(!Number.isInteger(amount)||amount<1)throw Error('اكتب مبلغ سحب صحيحاً بالجنيه');
 if(!['فودافون كاش','إنستا باي'].includes(v.method))throw Error('اختار طريقة التحويل: فودافون كاش أو إنستا باي');
 if(!phoneOk(v.dest||''))throw Error('اكتب رقماً مصرياً صحيحاً يبدأ بـ 01 من ١١ رقماً لاستلام التحويل');
 const avail=availableBalance(s,d.id);
 if(amount>avail)throw Error('المبلغ أكبر من المتاح للسحب حالياً ('+avail+' ج)');
 return {...next,withdrawals:[{id:'W'+id(),driverId:d.id,amount,method:v.method,dest:v.dest,status:'pending',at:new Date().toISOString()},...s.withdrawals]};
 }
 case 'reviewWithdrawal':{const w=s.withdrawals.find(w=>w.id===a.id);
 if(!w||w.status!=='pending')throw Error('تمت مراجعة طلب السحب هذا بالفعل');
 if(!['transferred','rejected'].includes(a.status))throw Error('حالة مراجعة غير صحيحة');
 let ledger=s.ledger;
 if(a.status==='transferred'){let rest=w.amount;ledger=[];
 for(const l of s.ledger){if(rest>0&&!l.paid&&(l.driverId||'D1')===w.driverId){const t=Math.min(rest,l.driver);rest-=t;
 if(t===l.driver)ledger.push({...l,paid:true});
 else{ledger.push({...l,id:l.id+'-'+w.id,seats:0,platform:0,driver:t,paid:true});ledger.push({...l,driver:l.driver-t});}
 }else ledger.push(l);}
 if(rest>0)throw Error('رصيد السائق لا يغطي مبلغ هذا الطلب');}
 return {...next,ledger,withdrawals:s.withdrawals.map(x=>x.id===w.id?{...x,status:a.status}:x)};
 }
 case 'payout':{const entry=s.ledger.find(l=>l.id===a.id);
 if(!entry||entry.paid)throw Error('هذه المستحقات مسوّاة بالفعل');
 const did=entry.driverId||'D1';const pend=s.withdrawals.filter(w=>w.driverId===did&&w.status==='pending').reduce((n,w)=>n+w.amount,0);
 if(availableBalance(s,did)<entry.driver)throw Error('لا يمكن تسويتها الآن: '+(pend>0?'عليك طلب سحب معلق لهذا السائق بمبلغ '+pend+' ج محجوز من الرصيد، راجعه أولاً':'المتاح في محفظة السائق لا يغطي كامل هذه المستحقات')+'. المتاح الحالي '+availableBalance(s,did)+' ج');
 return {...next,ledger:s.ledger.map(l=>l.id===a.id?{...l,paid:true}:l)};}

 case 'trip':{const d=currentDriver(s);
 if(!d||d.status!=='approved')throw Error('يلزم اعتماد حساب السائق أولاً');
 const v=a.value;
 if(!routes.some(([f,t])=>f===v.from&&t===v.to))throw Error('خط السير غير متاح حالياً؛ التشغيل على جهينة ← الكوامل فقط');
 if(v.date<today())throw Error('اختر تاريخاً قادماً للرحلة');
 if(s.trips.some(t=>(t.status==='open'||t.status==='enroute')&&(t.driverId||'D1')===d.id&&t.date===v.date&&t.time<v.end&&t.end>v.time))throw Error('الميعاد يتعارض مع رحلة أخرى لك في نفس الوقت؛ اترك وقتاً كافياً للوصول');
 if(v.end<=v.time)throw Error('وقت الوصول يجب أن يكون بعد التحرك');
 if(v.stops.some((x,i)=>!x.name||x.time<v.time||x.time>v.end||(i>0&&x.time<=v.stops[i-1].time)))throw Error('راجع ترتيب المحطات وأوقاتها داخل زمن الرحلة');
 return {...next,trips:[...s.trips,{...v,id:'M'+id().toUpperCase(),status:'open',arrived:null,fare:s.settings.routeFares?.[v.from+'|'+v.to]??s.settings.fare,driverId:d.id,driver:d.name,car:d.car,plate:d.plate}]};
 }
 case 'schedule':{const d=currentDriver(s);
 if(!d||d.status!=='approved')throw Error('يلزم اعتماد حساب السائق أولاً');
 const v=a.value;
 if(!routes.some(([f,t])=>f===v.from&&t===v.to))throw Error('خط السير غير متاح حالياً؛ التشغيل على جهينة ← الكوامل فقط');
 if(v.date<today())throw Error('اختر تاريخاً قادماً للجدول');
 const times=(v.times||[]).filter(x=>/^\d{2}:\d{2}$/.test(x));
 if(!times.length)throw Error('أضف ميعاد تحرك واحداً على الأقل');
 const news=times.map(time=>({time,end:addMin(time,60)}));
 for(const n of news){if(s.trips.some(t=>(t.status==='open'||t.status==='enroute')&&(t.driverId||'D1')===d.id&&t.date===v.date&&t.time<n.end&&t.end>n.time)||news.filter(x=>x!==n).some(x=>x.time<n.end&&x.end>n.time))throw Error('ميعاد '+n.time+' يتعارض مع رحلة أخرى؛ راجع المواعيد')}
 const fare=s.settings.routeFares?.[v.from+'|'+v.to]??s.settings.fare;
 return {...next,trips:[...s.trips,...news.map(n=>({id:'M'+id().toUpperCase(),from:v.from,to:v.to,date:v.date,time:n.time,end:n.end,stops:stopTimes(v.from,v.to,n.time,n.end),status:'open',arrived:null,fare,driverId:d.id,driver:d.name,car:d.car,plate:d.plate}))]};
 }
 case 'complaint':{if(!a.value.text||a.value.text.trim().length<10)throw Error('اكتب تفاصيل المشكلة في ١٠ أحرف على الأقل');return {...next,complaints:[{id:id(),...a.value,solved:false},...s.complaints]};}
 case 'solve':return {...next,complaints:s.complaints.map(c=>c.id===a.id?{...c,solved:true}:c)};

 case 'markSeen':{if(typeof a.key!=='string'||a.key.length>100)return s;const cur=Array.isArray(s.seen?.[a.key])?s.seen[a.key]:[];const add=(Array.isArray(a.ids)?a.ids:[]).filter(x=>typeof x==='string'&&!cur.includes(x));if(!add.length)return s;return {...s,seen:{...(s.seen||{}),[a.key]:[...cur,...add].slice(-200)}};}

 case 'reset':return {...initial,theme:s.theme};

 default:return s;
 }
}

// وقت ١٢ ساعة بصيغة عادية: ٠٨:٣٠ → 8:30 ص ، ١٥:٠٠ → 3:00 م (التخزين والخادم يبقيان ٢٤ ساعة بلا تغيير)
export const h12=t=>{const m=/^(\d{1,2}):(\d{2})$/.exec(String(t||''));if(!m)return t||'';const h=+m[1];return ((h%12)||12)+':'+m[2]+' '+(h<12?'ص':'م')};
// «اليوم» و«الآن» بتوقيت القاهرة مثل الخادم تماماً، مهما كان ضبط توقيت الجهاز
const cairoParts=()=>{const f=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});const o={};for(const p of f.formatToParts(new Date()))o[p.type]=p.value;return o};
