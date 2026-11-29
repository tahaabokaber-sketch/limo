import React,{useState,useEffect,useRef} from 'react';
// وقت بالكتابة اليدوية بنظام ١٢ ساعة (ص / م) بلا عجلة ساعة. القيمة الخارجة دائماً HH:MM بنظام ٢٤ ساعة كما يتوقعها الخادم.
const AR='٠١٢٣٤٥٦٧٨٩';
const norm=(x:string)=>x.replace(/[٠-٩]/g,d=>String(AR.indexOf(d)));
export const parseHM=(txt:string):{h:number,m:number}|null=>{const t=norm(txt).trim().replace(/[.,٫]/g,':');let h,m;let r=/^(\d{1,2}):(\d{1,2})$/.exec(t);if(r){h=+r[1];m=+r[2]}else if((r=/^(\d{1,2})$/.exec(t))){h=+r[1];m=0}else if((r=/^(\d{1,2})(\d{2})$/.exec(t))){h=+r[1];m=+r[2]}else return null;if(h<1||h>12||m<0||m>59)return null;return{h,m}};
export const to24=(h:number,m:number,pm:boolean)=>String((h%12)+(pm?12:0)).padStart(2,'0')+':'+String(m).padStart(2,'0');
const split=(v:string)=>{const r=/^(\d{1,2}):(\d{2})$/.exec(v||'');if(!r)return{text:'',pm:false};const h=+r[1];return{text:((h%12)||12)+':'+r[2],pm:h>=12}};
export function TimeInput({value,onChange,label}:{value:string,onChange:(e:{target:{value:string}})=>void,label?:string}){
  const init=split(value);const [text,setText]=useState(init.text);const [pm,setPm]=useState(init.pm);const last=useRef(value);
  useEffect(()=>{if(value!==last.current){const s=split(value);setText(s.text);setPm(s.pm);last.current=value}},[value]);
  const emit=(t:string,p:boolean)=>{const r=parseHM(t);if(r){const v=to24(r.h,r.m,p);last.current=v;onChange({target:{value:v}})}};
  const bad=text.trim()!==''&&!parseHM(text);
  return <span className="mead-time12" dir="rtl" style={{display:'inline-flex',gap:6,alignItems:'center'}}>
    <input type="text" inputMode="numeric" autoComplete="off" dir="ltr" aria-label={label||'الوقت'} aria-invalid={bad||undefined} placeholder="8:30" value={text} maxLength={5} onFocus={e=>e.target.select()} style={{width:'5.5em',textAlign:'center'}}
      onChange={e=>{setText(e.target.value);emit(e.target.value,pm)}}
      onBlur={()=>{const r=parseHM(text);if(r)setText(r.h+':'+String(r.m).padStart(2,'0'))}}/>
    <span role="group" aria-label="ص أو م" style={{display:'inline-flex',gap:4}}>
      {[['ص',false],['م',true]].map(([l,p]:any)=><button type="button" key={l} aria-pressed={pm===p} className={pm===p?'mead-btn':'mead-btn secondary'} style={{padding:'6px 12px',minWidth:40}} onClick={()=>{setPm(p);emit(text,p)}}>{l}</button>)}
    </span>
    {bad&&<small role="alert" style={{color:'#a3203a'}}>اكتب الوقت مثل 8:30</small>}
  </span>}
