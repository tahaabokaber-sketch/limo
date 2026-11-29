// عناصر واجهة محلية مستقلة
import React, { useState, useEffect, useRef } from 'react';
export function FileRouter({ children }) { return React.createElement(React.Fragment, null, children); }
export function useLocalState(key, initial) {
  const [state, setState] = useState(() => {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : initial; } catch { return initial; }
  });
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } try { localStorage.setItem(key, JSON.stringify(state)); } catch {} }, [key, state]);
  return [state, setState, { ready: true }];
}
export function CopyButton({ text, children, ...rest }) {
  const [done, setDone] = useState(false);
  return React.createElement('button', { ...rest, onClick: e => { let okCopy = false; try { navigator.clipboard?.writeText(text); okCopy = true; } catch {} setDone(okCopy); setTimeout(() => setDone(false), 1800); rest.onClick?.(e); } }, done ? 'تم النسخ ✓' : (children || 'نسخ'));
}
export function CloseButton({label,children,...props}) { return React.createElement('button', {...props,type:'button','aria-label':label||'إغلاق'}, children || '×'); }
