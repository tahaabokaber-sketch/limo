import React,{useState,useEffect,useCallback,useRef} from 'react';
import {useApp} from './store';
import {Button,Badge,Icon} from './ui';
import {PageHeading} from './Passenger';
// تحكم الإدارة في النشرة: أعداد فقط (بلا أسماء)، تشغيل/إيقاف، اختيار الاتجاهات المعروضة، المدة، ومسح الإعلانات.
export function BulletinAdmin(){
  const {session,notify}=useApp();const tok=session?.token;const [d,setD]=useState<any>(null);const [err,setErr]=useState(false);const busy=useRef(false);
  const call=useCallback(async(m:string,path:string,body?:any)=>{const c=new AbortController();const t=setTimeout(()=>c.abort(),12000);try{const r=await fetch((location.origin||'')+'/api'+path,{method:m,signal:c.signal,headers:{authorization:'Bearer '+tok,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||j.message||'تعذر التنفيذ');return j}finally{clearTimeout(t)}},[tok]);
  const load=useCallback(async()=>{try{setD(await call('GET','/admin/bulletin'));setErr(false)}catch{setErr(true)}},[call]);
  useEffect(()=>{load();const i=setInterval(load,8000);return()=>clearInterval(i)},[load]);
  async function run(fn:()=>Promise<any>,msg:string){if(busy.current)return;busy.current=true;try{await fn();notify?.(msg);await load()}catch(e:any){notify?.(e.message||'تعذر التنفيذ')}finally{busy.current=false}}
  const shownList=(d?.directions||[]).filter((x:any)=>x.shown).map((x:any)=>({from:x.from,to:x.to}));
  const toggleDir=(x:any)=>run(()=>call('PUT','/admin/bulletin',{directions:x.shown?shownList.filter((y:any)=>!(y.from===x.from&&y.to===x.to)):[...shownList,{from:x.from,to:x.to}]}),x.shown?'تم إخفاء الاتجاه من النشرة':'تم إظهار الاتجاه في النشرة');
  return <>
    <PageHeading eyebrow="الطلب على العربيات دلوقتي" title="النشرة"/>
    <div className="mead-card"><h2><Icon name="users" size={18}/> التحكم العام {d&&<Badge tone={d.enabled?'good':'warn'}>{d.enabled?'شغالة':'متوقفة'}</Badge>}</h2>
      {err&&!d&&<p className="mead-muted">تعذر تحميل النشرة. هنحاول تاني تلقائياً.</p>}
      {d&&<><p className="mead-muted">إجمالي المنتظرين دلوقتي: <b>{d.total}</b>. الأرقام بدون أسماء.</p>
        <div className="mead-bulletin-admin-actions"><Button secondary={d.enabled} onClick={()=>run(()=>call('PUT','/admin/bulletin',{enabled:!d.enabled}),d.enabled?'تم إيقاف النشرة ومسح إعلاناتها':'تم تشغيل النشرة')}>{d.enabled?'إيقاف النشرة':'تشغيل النشرة'}</Button>
        <Button secondary disabled={!d.total} onClick={()=>run(()=>call('POST','/admin/bulletin/clear',{}),'تم مسح كل الإعلانات')}>مسح كل الإعلانات</Button></div>
        <label className="mead-field"><span>مدة الإعلان</span><select value={d.ttl_min} onChange={e=>run(()=>call('PUT','/admin/bulletin',{ttl_min:+e.target.value}),'تم تغيير مدة الإعلان')}>{[30,60,90,120,180,240].map(n=><option key={n} value={n}>{n} دقيقة</option>)}</select></label></>}
    </div>
    {d&&<div className="mead-card"><h2><Icon name="pin" size={18}/> الاتجاهات</h2><p className="mead-muted">اختار الاتجاهات اللي تظهر للعملاء والسواقين. ده مستقل عن فتح الخط للحجز.</p>
      {d.directions.map((x:any)=><div key={x.from+'|'+x.to} className="mead-bulletin-admin-row" data-dir={x.from+'|'+x.to}>
        <div className="mead-row"><b>{x.from} ← {x.to}</b><span>{x.shown?<Badge tone="good">ظاهر</Badge>:<Badge>مخفي</Badge>} {!x.line_open&&<Badge>الخط مقفول للحجز</Badge>}</span></div>
        {x.shown&&<p className="mead-muted">المنتظرون: <b>{x.count}</b></p>}
        <div className="mead-bulletin-admin-actions"><Button secondary onClick={()=>toggleDir(x)}>{x.shown?'إخفاء':'إظهار'}</Button>{x.shown&&<Button secondary disabled={!x.count} onClick={()=>run(()=>call('POST','/admin/bulletin/clear',{from:x.from,to:x.to}),'تم مسح إعلانات الاتجاه')}>مسح الإعلانات</Button>}</div>
      </div>)}
    </div>}
  </>}
