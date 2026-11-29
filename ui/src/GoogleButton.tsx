import React,{useEffect,useRef,useState} from 'react';
import {useApp} from './store';

// زر «المتابعة بحساب Google» الرسمي من Google Identity Services. يظهر فقط عند ضبط معرّف العميل على الخادم.
let gsi:Promise<void>|null=null;
function loadGsi(){if(gsi)return gsi;gsi=new Promise((res,rej)=>{if((window as any).google?.accounts?.id)return res();const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;s.onload=()=>res();s.onerror=()=>{gsi=null;rej(new Error('gsi'))};document.head.appendChild(s)});return gsi}
export function GoogleButton({onCredential,text='continue_with'}:{onCredential:(c:string)=>void|Promise<void>,text?:string}){
  const app:any=useApp();const box=useRef<HTMLDivElement>(null);const [cid,setCid]=useState<string|null>(null);const cb=useRef(onCredential);cb.current=onCredential;
  useEffect(()=>{let live=true;app.googleConfig?.().then((c:any)=>{if(live&&c.enabled)setCid(c.clientId)}).catch(()=>{});return()=>{live=false}},[]);
  useEffect(()=>{if(!cid||!box.current)return;let live=true;loadGsi().then(()=>{if(!live||!box.current)return;const g=(window as any).google.accounts.id;g.initialize({client_id:cid,callback:(r:any)=>cb.current(r.credential),ux_mode:'popup',auto_select:false});box.current.innerHTML='';g.renderButton(box.current,{type:'standard',theme:'outline',size:'large',text,shape:'pill',width:Math.min(300,box.current.clientWidth||300),locale:'ar'})}).catch(()=>{});return()=>{live=false}},[cid]);
  if(!cid)return null;
  return <div className="mead-google" dir="ltr"><div ref={box}/></div>
}
