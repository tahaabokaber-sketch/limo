import React from 'react';
import { createRoot } from 'react-dom/client';
import { FileRouter } from './ui-controls';
import { App } from './App';
import { installDemoApi, demoSession } from './demo-api.js';
import './style.css';
import './sikka.css';

installDemoApi(); document.body.style.paddingTop = '44px';
const LIVE = 'https://mead-app-production.up.railway.app';
const enter = (role: string) => { localStorage.setItem('mead.api.session', JSON.stringify(demoSession(role))); location.reload(); };
const out = () => { localStorage.removeItem('mead.api.session'); location.reload(); };
const Banner = () => (
  <div dir="rtl" style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 2147483000, background: '#0E1B54', color: '#fff', padding: '8px 12px', fontSize: 13, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center' }}>
    <b>نسخة تجريبية ببيانات وهمية</b><span>(لا خادم حقيقي، لا يُحفظ شيء)</span>
    <button onClick={() => enter('passenger')} style={bt}>دخول كراكب</button>
    <button onClick={() => enter('driver')} style={bt}>دخول كسائق</button>
    <button onClick={() => enter('admin')} style={bt}>دخول كأدمن</button>
    <button onClick={out} style={bt}>خروج</button>
    <a href={LIVE} style={{ color: '#fff', textDecoration: 'underline' }}>الموقع الحي</a>
  </div>
);
const bt: React.CSSProperties = { background: '#8C1D3F', color: '#fff', border: 0, borderRadius: 6, padding: '4px 10px', cursor: 'pointer', font: 'inherit' };
createRoot(document.getElementById('root')!).render(<><Banner /><FileRouter><App /></FileRouter></>);
