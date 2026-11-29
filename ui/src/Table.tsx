import React,{useState,useMemo} from 'react';
import {Icon,Empty} from './ui';
import {useApp} from './store';
// تصدير CSV من بيانات الصفحة نفسها: UTF-8 مع BOM ليفتحه Excel بالعربية، وخلايا تبدأ بـ = + - @ تُحصَّن من حقن الصيغ
export const csvCell=v=>{let t=v==null?'':String(v).replace(/\r?\n/g,' ');if(/^[=+\-@\t]/.test(t)&&!/^[+\-]?\d[\d.,]*$/.test(t))t="'"+t;return '"'+t.replace(/"/g,'""')+'"'};
export function buildCsv(head,rows){return '\ufeff'+[head,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n')}
export function downloadCsv(name,head,rows){const blob=new Blob([buildCsv(head,rows)],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name+'-'+new Date().toISOString().slice(0,10)+'.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2000)}
// جدول موحد للوحة الإدارة: بحث، فرز بالضغط على العنوان، عرض تدريجي، تصدير CSV للصفوف المعروضة. على الموبايل يتحول كل صف إلى بطاقة بعناوين.
export function DataTable({id,columns,rows,rowKey,search,toolbar,empty='لا توجد نتائج',exportName,pageSize=25,sub}:{id:string,columns:any[],rows:any[],rowKey:(r:any)=>string,search?:(r:any)=>string,toolbar?:any,empty?:string,exportName?:string,pageSize?:number,sub?:(r:any)=>any}){
  const {notify}=useApp();
  const [q,setQ]=useState('');const [sort,setSort]=useState<{k:string,d:number}|null>(null);const [limit,setLimit]=useState(pageSize);
  const filtered=useMemo(()=>{let l=rows;const t=q.trim().toLowerCase();if(t&&search)l=l.filter(r=>search(r).toLowerCase().includes(t));if(sort){const c=columns.find(c=>c.key===sort.k);if(c?.sort){l=[...l].sort((a,b)=>{const x=c.sort(a),y=c.sort(b);return (x>y?1:x<y?-1:0)*sort.d})}}return l},[rows,q,sort]);
  const shown=filtered.slice(0,limit);
  const csvCols=columns.filter(c=>c.csv);const vis=columns.filter(c=>!c.hidden);
  return <div className="mead-datatable" id={id}>
    <div className="mead-dt-bar">
      {search&&<label className="mead-dt-search"><Icon name="search" size={16}/><input type="search" value={q} placeholder="بحث بالاسم أو الرقم أو الرحلة" aria-label="بحث في الجدول" onChange={e=>{setQ(e.target.value);setLimit(pageSize)}}/></label>}
      {toolbar}
      <span className="mead-dt-count" role="status">{filtered.length===rows.length?rows.length+' صف':filtered.length+' من '+rows.length}</span>
      {exportName&&<button type="button" className="mead-btn mead-secondary mead-dt-export" disabled={!filtered.length} onClick={()=>{downloadCsv(exportName,csvCols.map(c=>c.label),filtered.map(r=>csvCols.map(c=>c.csv(r))));notify('تم تجهيز ملف CSV بـ '+filtered.length+' صف')}}>تصدير CSV</button>}
    </div>
    {!filtered.length?<Empty>{rows.length?'لا نتائج للبحث الحالي':empty}</Empty>:<div className="mead-table-wrap"><table className="mead-table"><thead><tr>{vis.map(c=><th key={c.key} scope="col" aria-sort={sort?.k===c.key?(sort.d>0?'ascending':'descending'):undefined}>{c.sort?<button type="button" onClick={()=>setSort(s=>s?.k===c.key?{k:c.key,d:-s.d}:{k:c.key,d:1})}>{c.label}{sort?.k===c.key?(sort.d>0?' ↑':' ↓'):''}</button>:c.label}</th>)}</tr></thead>
      {shown.map(r=><tbody key={rowKey(r)} className="mead-trow"><tr>{vis.map(c=><td key={c.key} data-label={c.label} className={c.cls||''}>{c.render(r)}</td>)}</tr>{sub&&<tr className="mead-subrow"><td colSpan={vis.length}>{sub(r)}</td></tr>}</tbody>)}
    </table></div>}
    {filtered.length>shown.length&&<div className="mead-dt-more"><button type="button" className="mead-btn mead-secondary" onClick={()=>setLimit(l=>l+pageSize)}>عرض {Math.min(pageSize,filtered.length-shown.length)} صفوف أخرى (باقي {filtered.length-shown.length})</button></div>}
  </div>
}
