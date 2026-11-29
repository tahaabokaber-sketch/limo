import React,{useState,useEffect,useCallback} from 'react';
import {useApp} from './store';
import {Button,Badge,Field,Modal} from './ui';

const FL:any={receipt:{amount:'المبلغ',reference:'رقم العملية',sender:'المُرسِل',datetime:'التاريخ والوقت'},driver:{name:'الاسم',id_number:'رقم البطاقة',license_expiry:'انتهاء الرخصة (YYYY-MM-DD)',plate:'رقم اللوحة'}};
const ST:any={suggested:'بانتظار مراجعتك',confirmed:'أكّدته',corrected:'صحّحته',dismissed:'تجاهلته'};
const SRC:any={admin_typed:'كتبه الأدمن بيده',ocr:'قراءة آلية',model:'نموذج'};
const tone=(l:string)=>l==='bad'?'bad':l==='warn'?'warn':'';

function useReview(kind:string,id:string){
  const {session}=useApp();const [data,setData]=useState<any>(null);const [err,setErr]=useState('');
  const h:any={authorization:'Bearer '+(session&&session.token)};
  const load=useCallback(async()=>{try{const r=await fetch('/api/admin/review/'+kind+'/'+id,{headers:h});if(!r.ok){setErr('تعذر تحميل المراجعة');return}setData(await r.json());setErr('')}catch{setErr('تعذر تحميل المراجعة')}},[kind,id,session&&session.token]);
  useEffect(()=>{if(session)load()},[load]);
  const post=async(path:string,body:any)=>{try{const r=await fetch('/api/admin/review/'+path,{method:'POST',headers:{...h,'content-type':'application/json'},body:JSON.stringify(body)});const j=await r.json().catch(()=>({}));if(!r.ok){setErr(j.error||j.message||'تعذر الحفظ');return false}setErr('');await load();return true}catch{setErr('تعذر الحفظ');return false}};
  return {data,err,post};
}

function Panel({kind,id}:{kind:string,id:string}){
  const {data,err,post}=useReview(kind,id);
  const [field,setField]=useState('');const [value,setValue]=useState('');const [unsure,setUnsure]=useState(false);const [fixing,setFixing]=useState<number|null>(null);const [fix,setFix]=useState('');
  if(!data)return <p className="mead-muted">{err||'جارٍ التحميل…'}</p>;
  const labels=FL[kind];const f=field||data.fields[0];
  return <div className="mead-review">
    <p className="mead-muted" role="note">اقتراحات للمراجعة فقط، وليست دليلاً على وصول المال أو صحة المستند. القراءة الآلية غير مفعّلة، والحقول المسجّلة هنا كتبتها أنت. اعتماد الدفع أو السائق قرارك أنت.</p>
    <h3>{kind==='receipt'?'بيانات العميل كما كُتبت':'بيانات الحساب كما سُجّلت'}</h3>
    <dl className="mead-prof-dl">{kind==='receipt'?<>
      <dt>المبلغ المتوقع</dt><dd>{data.raw.expected_amount} جنيه ({data.raw.seats} × {data.raw.fare})</dd>
      <dt>المحوّل منه</dt><dd dir="ltr">{data.raw.sender||'لم يكتب'}</dd>
      <dt>طريقة الدفع</dt><dd>{data.raw.method||'—'}</dd></>:<>
      <dt>الاسم</dt><dd>{data.raw.name}</dd><dt>الموبايل</dt><dd dir="ltr">{data.raw.phone}</dd><dt>السيارة</dt><dd>{data.raw.car||'—'}</dd><dt>اللوحة</dt><dd>{data.raw.plate||'—'}</dd></>}
    </dl>
    <h3>تنبيهات</h3>
    {data.flags.length?<ul className="mead-review-flags">{data.flags.map((x:any)=><li key={x.code}><Badge tone={tone(x.level)}>{x.level==='bad'?'يحتاج مراجعة':x.level==='warn'?'انتبه':'معلومة'}</Badge> {x.text}</li>)}</ul>:<p className="mead-muted">لا توجد تنبيهات.</p>}
    <h3>{kind==='receipt'?'ما قرأته من الإيصال':'ما قرأته من المستند'}</h3>
    {data.suggestions.length?<ul className="mead-review-list">{data.suggestions.map((s:any)=><li key={s.id}>
      <div><b>{labels[s.field]||s.field}:</b> <span dir="auto">{s.value}</span>{s.status==='corrected'&&<> ← <b dir="auto">{s.final_value}</b></>} {s.uncertain?<Badge tone="warn">غير واضح</Badge>:null}</div>
      <small className="mead-cell-sub">المصدر: {SRC[s.source]||s.source} · {ST[s.status]}</small>
      {s.status==='suggested'&&(fixing===s.id?<div className="mead-actions"><input aria-label="القيمة الصحيحة" value={fix} onChange={e=>setFix(e.target.value)} dir="auto"/><Button onClick={async()=>{if(await post('suggestions/'+s.id+'/resolve',{status:'corrected',final_value:fix})){setFixing(null);setFix('')}}}>حفظ التصحيح</Button><Button secondary onClick={()=>setFixing(null)}>إلغاء</Button></div>:<div className="mead-actions"><Button secondary onClick={()=>post('suggestions/'+s.id+'/resolve',{status:'confirmed'})}>مظبوط</Button><Button secondary onClick={()=>{setFixing(s.id);setFix(s.value)}}>تصحيح</Button><Button secondary danger onClick={()=>post('suggestions/'+s.id+'/resolve',{status:'dismissed'})}>تجاهل</Button></div>)}
    </li>)}</ul>:<p className="mead-muted">لم تسجّل أي قراءة بعد.</p>}
    <div className="mead-review-add"><Field label="الحقل"><select value={f} onChange={e=>setField(e.target.value)}>{data.fields.map((k:string)=><option key={k} value={k}>{labels[k]||k}</option>)}</select></Field>
    <Field label="القيمة"><input value={value} onChange={e=>setValue(e.target.value)} dir="auto"/></Field>
    <label className="mead-check"><input type="checkbox" checked={unsure} onChange={e=>setUnsure(e.target.checked)}/> غير واضح في الصورة</label>
    <Button onClick={async()=>{if(await post(kind+'/'+id+'/suggestions',{field:f,value,uncertain:unsure})){setValue('');setUnsure(false)}}}>سجّل القراءة</Button></div>
    {err&&<p role="alert">{err}</p>}
  </div>;
}

export function ReviewAid({kind,id,title}:{kind:'receipt'|'driver',id:string,title:string}){
  const {apiMode}=useApp() as any;const {data}=useReview(kind,id);const [open,setOpen]=useState(false);
  if(!apiMode)return null;
  const n=data?data.flags.filter((x:any)=>x.level!=='info').length:0;
  return <>
    <Button secondary onClick={()=>setOpen(true)}>{title}{data?(n?<> <Badge tone="warn">{n}</Badge></>:null):null}</Button>
    {open&&<Modal title={title} onClose={()=>setOpen(false)}><Panel kind={kind} id={id}/></Modal>}
  </>;
}

export function ReviewQueue(){
  const {session}=useApp();const [filter,setFilter]=useState('');const [q,setQ]=useState<any>(null);
  const load=async(f:string)=>{try{const r=await fetch('/api/admin/review-queue?filter='+f,{headers:{authorization:'Bearer '+(session&&session.token)}});if(r.ok){setQ(await r.json())}}catch{}};
  useEffect(()=>{if(session)load(filter||'all')},[filter,session&&session.token]);
  const L:any=[['all','كل المعلّقة'],['with_receipt','فيها إيصال'],['no_receipt','بلا إيصال'],['flagged','فيها تنبيه']];
  const FN:any={dup_image:'صورة مكررة',dup_image_possible:'احتمال صورة مكررة',amount_mismatch:'مبلغ مختلف',reference_used:'رقم عملية مكرر',sender_mismatch:'مُرسِل مختلف',sender_missing:'بلا مُرسِل',uncertain:'قراءة غير واضحة'};
  return <div className="mead-review-queue" aria-label="فرز المراجعة"><div className="mead-tabs">{L.map(([v,l]:any)=><button key={v} className={(filter||'all')===v?'active':''} onClick={()=>setFilter(v)}>{l}{q&&q.counts?' ('+q.counts[v]+')':''}</button>)}</div>
    {filter&&q&&<ul className="mead-review-list">{q.bookings.length?q.bookings.map((b:any)=><li key={b.id}><b>{b.name}</b> · {b.fare*b.seats} جنيه {b.flags.filter((c:string)=>FN[c]).map((c:string)=><Badge key={c} tone="warn">{FN[c]}</Badge>)}</li>):<li className="mead-muted">لا يوجد.</li>}</ul>}</div>;
}
