import React,{useState,useEffect,useCallback,useRef} from 'react';
import {useApp} from './store';
import {Button,Badge,Icon,Modal} from './ui';
const PageHeading=({eyebrow,title}:any)=><div className="mead-heading"><div><span className="mead-eyebrow">{eyebrow}</span><h1>{title}</h1></div></div>;
// محادثة الراكب والسائق تحت إشراف الإدارة. نص فقط. تُقرأ مباشرة من الخادم وتتحدث كل ٤ ثوان وهي مفتوحة.
function useApi(){const {session}=useApp();const tok=session?.token;
  return useCallback(async(m:string,path:string,body?:any)=>{const c=new AbortController();const t=setTimeout(()=>c.abort(),12000);try{const r=await fetch((location.origin||'')+'/api'+path,{method:m,headers:{'content-type':'application/json',authorization:'Bearer '+tok},body:body===undefined?undefined:JSON.stringify(body),signal:c.signal});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'تعذر التنفيذ');return j}finally{clearTimeout(t)}},[tok])}
const clock=(s:string)=>{try{const d=new Date(s.replace(' ','T')+'Z');return d.toLocaleTimeString('ar-EG',{hour:'numeric',minute:'2-digit',timeZone:'Africa/Cairo'})}catch{return ''}};
export function ChatModal({bookingId,onClose,admin:adm=false}:{bookingId:string,onClose:()=>void,admin?:boolean}){
  const call=useApi();const {notify,session}=useApp();const admin=adm||session?.user?.role==='admin';const [d,setD]=useState<any>(null);const [err,setErr]=useState('');const [text,setText]=useState('');const [busy,setBusy]=useState(false);const box=useRef<HTMLDivElement>(null);const n=useRef(0);
  const load=useCallback(async()=>{try{const j=await call('GET','/chats/'+bookingId);setD(j);setErr('')}catch(e:any){setErr(e.message||'تعذر تحميل المحادثة')}},[call,bookingId]);
  useEffect(()=>{load();const i=setInterval(load,4000);return()=>clearInterval(i)},[load]);
  useEffect(()=>{const c=d?.messages?.length||0;if(c!==n.current&&box.current){box.current.scrollTop=box.current.scrollHeight}n.current=c},[d]);
  async function send(){const t=text.trim();if(!t||busy)return;setBusy(true);try{await call('POST','/chats/'+bookingId,{text:t});setText('');await load()}catch(e:any){notify(e.message||'تعذر الإرسال')}setBusy(false)}
  const th=d?.thread;
  return <Modal title={admin?('محادثة: '+(th?.passenger_name||'')+' والسائق '+(th?.driver_name||'')):('محادثة مع '+(th?.other_name||''))} onClose={onClose}>
    <div className="mead-notice mead-chat-notice">{admin?'أنت تراقب هذه المحادثة. لا يمكنك الكتابة فيها من هنا.':'المحادثة تحت إشراف الإدارة وقد تراجعها. اكتب بأدب، ولا تشارك بيانات حساسة.'}</div>
    {err&&!d&&<p className="mead-muted" role="alert">{err}</p>}
    <div className="mead-chat-box" ref={box} data-count={d?.messages?.length||0}>
      {d&&!d.messages.length&&<p className="mead-muted mead-center">لا توجد رسائل بعد</p>}
      {(d?.messages||[]).map((m:any)=><div key={m.id} className={'mead-chat-msg '+(admin?(m.from==='driver'?'mine':'theirs'):(m.mine?'mine':'theirs'))} data-from={m.from}>{admin&&<small>{m.from==='driver'?'السائق':'الراكب'}</small>}<p>{m.text}</p><small dir="ltr">{clock(m.created_at)}</small></div>)}
    </div>
    {!admin&&th&&(th.writable?<div className="mead-chat-input"><textarea rows={2} maxLength={500} aria-label="اكتب رسالة" placeholder="اكتب رسالة" value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send()}}}/><Button disabled={!text.trim()||busy} onClick={send}>إرسال</Button></div>:<p className="mead-muted">{th.muted?'الإدارة أوقفت المحادثة لحسابك.':th.closed?'الإدارة أغلقت هذه المحادثة.':'المحادثة للقراءة فقط بعد انتهاء الرحلة.'}</p>)}
  </Modal>}
export function ChatButton({bookingId,label='محادثة'}:{bookingId:string,label?:string}){const [o,setO]=useState(false);return <><Button secondary onClick={()=>setO(true)}><Icon name="support" size={16}/> {label}</Button>{o&&<ChatModal bookingId={bookingId} onClose={()=>setO(false)}/>}</>}
// قسم المحادثات للإدارة
export function ChatsAdmin(){
  const call=useApi();const {notify}=useApp();const [d,setD]=useState<any>(null);const [open,setOpen]=useState<string|null>(null);const busy=useRef(false);
  const load=useCallback(async()=>{try{setD(await call('GET','/admin/chats'))}catch{}},[call]);
  useEffect(()=>{load();const i=setInterval(load,8000);return()=>clearInterval(i)},[load]);
  async function run(fn:()=>Promise<any>,msg:string){if(busy.current)return;busy.current=true;try{await fn();notify(msg);await load()}catch(e:any){notify(e.message||'تعذر التنفيذ')}busy.current=false}
  return <><PageHeading eyebrow="مراقبة كل المحادثات" title="قسم المحادثات"/>
    <div className="mead-notice">محادثات الركاب والسواقين بتظهر هنا كلها. تقدر تقفل أي محادثة أو تمسحها أو توقف مستخدم من الكتابة. العملاء والسواقين بيشوفوا إن المحادثة تحت إشراف الإدارة.</div>
    {d&&!d.chats.length&&<div className="mead-card"><p className="mead-muted">لا توجد محادثات بعد</p></div>}
    {(d?.chats||[]).map((c:any)=><div className="mead-card mead-chat-admin-row" key={c.booking_id} data-booking={c.booking_id}>
      <div className="mead-row"><div><b>{c.passenger_name}</b> مع السائق <b>{c.driver_name}</b><p className="mead-muted">رحلة {c.trip_id} · {c.n} رسالة{c.last_at?' · آخر رسالة '+clock(c.last_at):''}</p><p>{c.last_text}</p></div><span>{c.closed?<Badge tone="warn">مقفولة</Badge>:<Badge tone="good">مفتوحة</Badge>}</span></div>
      <div className="mead-actions">
        <Button onClick={()=>setOpen(c.booking_id)}>قراءة المحادثة</Button>
        <Button secondary onClick={()=>run(()=>call('POST','/admin/chats/'+c.booking_id+'/close',{closed:!c.closed}),c.closed?'تم فتح المحادثة':'تم قفل المحادثة')}>{c.closed?'فتح':'قفل'}</Button>
        <Button secondary onClick={()=>run(()=>call('POST','/admin/chat-mutes',{user_id:c.passenger_id,muted:c.passenger_muted?false:true}),c.passenger_muted?'تم فك إيقاف الراكب':'تم إيقاف الراكب عن المحادثة')}>{c.passenger_muted?'فك إيقاف الراكب':'إيقاف الراكب'}</Button>
        <Button secondary onClick={()=>run(()=>call('POST','/admin/chat-mutes',{user_id:c.driver_id,muted:c.driver_muted?false:true}),c.driver_muted?'تم فك إيقاف السائق':'تم إيقاف السائق عن المحادثة')}>{c.driver_muted?'فك إيقاف السائق':'إيقاف السائق'}</Button>
        <Button secondary onClick={()=>{if(window.confirm('مسح كل رسائل هذه المحادثة؟ لا يمكن التراجع.'))run(()=>call('POST','/admin/chats/'+c.booking_id+'/delete',{}),'تم مسح المحادثة')}}>مسح</Button>
      </div></div>)}
    {open&&<ChatModal bookingId={open} admin onClose={()=>setOpen(null)}/>}
  </>}
