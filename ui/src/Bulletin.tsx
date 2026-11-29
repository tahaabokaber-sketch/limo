import React,{useState,useEffect,useCallback,useRef} from 'react';
import {useApp} from './store';
import {Button,Icon} from './ui';
import {h12} from './model';
// النشرة: رقم لكل اتجاه: كم طالب محتاج عربية دلوقتي (بلا أسماء). العميل يضغط على اتجاهه، والسائق يقرر ينزل رحلة على أساس الطلب. تتحدث تلقائياً كل ٨ ثوانٍ.
const hm=(ms:number)=>{const p=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(ms));return h12(p)};
export function Bulletin({role}:{role:'passenger'|'driver'}){
  const {session,notify}=useApp();const tok=session?.token;
  const [d,setD]=useState<any>(null);const [err,setErr]=useState(false);const busy=useRef(false);
  const call=useCallback(async(m:string,body?:any)=>{const c=new AbortController();const t=setTimeout(()=>c.abort(),12000);try{const r=await fetch((location.origin||'')+'/api/bulletin',{method:m,signal:c.signal,headers:{authorization:'Bearer '+tok,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||j.message||'تعذر التنفيذ');return j}finally{clearTimeout(t)}},[tok]);
  const load=useCallback(async()=>{try{const j=await call('GET');setD(j);setErr(false)}catch{setErr(true)}},[call]);
  useEffect(()=>{load();const i=setInterval(load,8000);const v=()=>{if(document.visibilityState==='visible')load()};document.addEventListener('visibilitychange',v);window.addEventListener('focus',v);return()=>{clearInterval(i);document.removeEventListener('visibilitychange',v);window.removeEventListener('focus',v)}},[load]);
  async function post(dir:any){if(busy.current)return;busy.current=true;try{await call('POST',{from:dir.from,to:dir.to});notify?.('تم، إنت في النشرة');await load()}catch(e:any){notify?.(e.message||'تعذر النشر')}finally{busy.current=false}}
  async function withdraw(){if(busy.current)return;busy.current=true;try{await call('DELETE');notify?.('تم سحب إعلانك من النشرة');await load()}catch(e:any){notify?.(e.message||'تعذر السحب')}finally{busy.current=false}}
  const dirs=d?.directions||[];const same=(x:any,y:any)=>x&&y&&x.from===y.from&&x.to===y.to;
  return <>
    <div className="mead-page-heading"><span className="mead-kicker">مين مستني عربية دلوقتي</span><h1>النشرة</h1></div>
    <div className="mead-card mead-bulletin-board"><h2><Icon name="users" size={18}/> المنتظرون الآن</h2>
      {err&&!d&&<p className="mead-muted">تعذر تحميل النشرة. هنحاول تاني تلقائياً.</p>}
      {d&&d.enabled===false&&<p className="mead-muted">النشرة متوقفة حالياً.</p>}{dirs.map((x:any)=><div key={x.from+'|'+x.to} className="mead-bulletin-total" data-dir={x.from+'|'+x.to}><strong>{x.count}</strong><span>{x.from} ← {x.to}<small>{x.count===1?'طالب محتاج عربية':'طلاب محتاجين عربية'}</small></span></div>)}
      <small className="mead-muted">أرقام مجمّعة بدون أسماء. الإعلان بيختفي بعد ساعة ونص أو أول ما صاحبه يحجز رحلة في نفس الاتجاه.</small></div>
    {role==='passenger'&&d?.enabled!==false&&<div className="mead-card mead-bulletin-post">
      {d?.mine?<><h2><Icon name="pin" size={18}/> إعلانك شغال</h2><p>السواقين شايفين إنك محتاج عربية <b>{d.mine.from} ← {d.mine.to}</b>. ينتهي الساعة {hm(d.mine.expires_ms)}، وبيتشال تلقائياً أول ما تحجز رحلة في نفس الاتجاه.</p><Button secondary onClick={withdraw}>سحب إعلاني</Button></>
      :<><h2><Icon name="pin" size={18}/> محتاج عربية ومفيش رحلة؟</h2><p className="mead-muted">اختار اتجاهك بضغطة. لما العدد يكبر السواقين ينزلوا رحلة، وهيجيلك إشعار.</p><div className="mead-bulletin-dirs">{dirs.map((x:any)=><Button key={x.from+'|'+x.to} onClick={()=>post(x)}>{x.from} ← {x.to}</Button>)}</div></>}
      {d?.mine&&dirs.length>1&&<div className="mead-bulletin-dirs"><small className="mead-muted">غيّرت اتجاهك؟</small>{dirs.filter((x:any)=>!same(x,d.mine)).map((x:any)=><Button key={x.from+'|'+x.to} secondary onClick={()=>post(x)}>{x.from} ← {x.to}</Button>)}</div>}
    </div>}
  </>}
