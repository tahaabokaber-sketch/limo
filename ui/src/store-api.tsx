// وضع API: نفس واجهة store.tsx لكن كل إجراء يذهب للخادم، والحالة تُجمع من الـ feeds.
// جلسة واحدة موثقة من الخادم (/auth/me)؛ الدور يأتي من الخادم لا من الواجهة،
// وبدون جلسة صالحة لا تظهر أي بيانات (شاشة الدخول في App.tsx).
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { createClient } from './api-client';
import { setRouteData } from './model';

const API = (typeof location !== 'undefined' && location.origin) || 'http://localhost:8787';
let authLostHandler: null | ((tok?: string) => void) = null;
const client = createClient(API, { onAuthLost: () => { authLostHandler && authLostHandler(); } });
const C = createContext(null);

const KEY = 'mead.api.session';
const loadSession = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };

const emptyData = () => ({ version: 4, drivers: [], driverLogged: null, auth: { passengers: [], passengerId: null, recovery: null }, passengerBlocked: false, blockedPhones: [], settings: {}, trips: [], withdrawals: [], bookings: [], ledger: [], weeks: [], openWeek: null, seen: {}, complaints: [], log: [] });

// إزالة اشتراك إشعارات الجهاز محلياً دائماً (حتى لو فشل الخادم)، ثم إبلاغ الخادم بدون الحاجة لجلسة صالحة
async function dropDevicePush(){try{const reg=await navigator.serviceWorker?.getRegistration('/');const sub=await reg?.pushManager.getSubscription();if(!sub)return;const endpoint=sub.endpoint;try{await sub.unsubscribe()}catch{}try{await fetch(API+'/api/push/forget',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint}),keepalive:true})}catch{}}catch{}}
export function Provider({ children }) {
  const [session, setSession] = useState(null); // {token, user:{id,role,name,phone,status}}
  const [authChecked, setAuthChecked] = useState(false);
  const [s, setS] = useState({ ...emptyData(), theme: 'light' });
  const [toast, setToast] = useState('');
  const [media, setMedia] = useState({});
  const [clock, setClock] = useState(true);
  const [ready, setReady] = useState(false);
  const sRef = useRef(null); sRef.current = s;
  const sessRef = useRef(null); sessRef.current = session;
  // الخادم رفض الرمز (401) أثناء جلسة مفتوحة: لا نترك المستخدم أمام شاشة تبدو مسجلة وكل زر يفشل، نعيده لشاشة الدخول برسالة واضحة
  useEffect(() => { authLostHandler = (tok) => { if (!sessRef.current || (tok && tok !== sessRef.current.token)) return; localStorage.removeItem(KEY); client.setToken(null); setSession(null); setS(prev => ({ ...emptyData(), theme: prev.theme })); setToast('انتهت جلستك، سجّل الدخول من جديد'); }; return () => { authLostHandler = null; }; }, []);
  const lastA = useRef(null);

  const mapTrip = t => ({ ...t, from: t.from_place, to: t.to_place, driver: t.driver_name, car: t.driver_car, plate: t.driver_plate, driverId: t.driver_id });
  const mapBooking = (b, myId) => ({ ...b, trip: b.trip_id, passengerId: b.passenger_id, boarded: !!b.boarded, has_receipt: !!b.has_receipt, has_photo: !!b.has_photo, mine: b.passenger_id === myId });
  const mapLedger = l => ({ ...l, trip: l.trip_id, driverId: l.driver_id, driver: l.driver_amount, platform: l.platform_amount, paid: !!l.paid, weekId: l.week_id ?? null });

  const refreshSeq = useRef(0), lastV = useRef(null);
  const refresh = useCallback(async (sess = session, only = null) => {
    const mySeq = ++refreshSeq.current;
    let vAtStart = null, aAtStart = null; if (sess?.token) { try { const vr = await fetchJson('/version', sess.token); vAtStart = vr.v; aAtStart = vr.a || null; } catch {} } // الرقم قبل التحميل: أي تغيير بعده يُلتقط في الدورة التالية
    if (!sess) { setS(prev => ({ ...emptyData(), theme: prev.theme })); setReady(true); return; }
    client.setToken(sess.token);
    const want = a => !only || only.has(a);
    const failed = new Set();
    const get = (a, fn) => want(a) ? fn().catch(() => { failed.add(a); return null; }) : Promise.resolve(null);
    const prevS = sRef.current;
    const me = want('me') ? await client.me() : sess.user;
    sess={...sess,user:me};
    const role = sess.user.role;
    const out = { settings: {}, seen: {}, log: [] };
    const [settingsRes, tripsRes, seenRes, complaintsRes] = await Promise.all([
      get('settings', () => client.settings()),
      get('trips', () => client.trips()),
      get('seen', () => client.seen()),
      get('complaints', () => client.complaints()),
    ]);
    const raw = settingsRes ? (settingsRes.settings || {}) : {};
    const routeFares = {};
    if (settingsRes) for (const [k, v] of Object.entries(raw)) if (k.startsWith('routeFare:')) routeFares[k.slice(10)] = +v;
    // خطوط السير من الخادم: النشطة تظهر للسائق والعميل، وغير النشطة للإدارة فقط
    if (settingsRes && raw.routesV2) { try { setRouteData(JSON.parse(raw.routesV2)); } catch {} }
    out.settings = settingsRes ? { ...raw, fare: +(raw.fare || 35), routeFares } : prevS.settings;
    out.seen = seenRes ? (seenRes.seen || {}) : prevS.seen;
    out.complaints = complaintsRes ? (complaintsRes.complaints || []) : prevS.complaints;
    out.trips = tripsRes ? (tripsRes.trips || []).map(mapTrip) : prevS.trips;

    let bookings = [], withdrawals = [], ledger = [], drivers = [], passengers = [], blockedPhones = [], driverLogged = null, weeks = [], openWeek = null;
    if (role === 'passenger') {
      const r = await get('bookings', () => client.bookings());
      bookings = r ? (r.bookings || []).map(b => mapBooking(b, sess.user.id)) : prevS.bookings;
      passengers = want('me') ? [sess.user] : prevS.passengers;
      // حالة السائق تأتي مع الرحلة، ورقمه فقط مع الحجز المعتمد (لا يُكشف قبل تأكيد الدفع)
      const byId = new Map();
      for (const t of out.trips) if (t.driverId && !byId.has(t.driverId)) byId.set(t.driverId, { id: t.driverId, name: t.driver, status: t.driver_status, phone: null });
      for (const b of bookings) { const d = [...byId.values()].find(x => x.name && b.driver_phone && out.trips.find(t => t.id === b.trip)?.driverId === x.id); if (d) d.phone = b.driver_phone; }
      drivers = [...byId.values()];
    }
    if (role === 'driver') {
      const wantW = want('ledger') || want('withdrawals');
      const w = wantW ? await client.wallet().catch(() => { failed.add('ledger'); failed.add('withdrawals'); return null; }) : null;
      ledger = w ? (w.entries || []).map(mapLedger) : prevS.ledger;
      withdrawals = w ? (w.withdrawals || []).map(w=>({...w,driverId:w.driver_id})) : prevS.withdrawals;
      const br = await get('bookings', () => client.bookings());
      bookings = br ? (br.bookings || []).map(b=>mapBooking(b,sess.user.id)) : prevS.bookings;
      drivers = want('me') ? [{ ...sess.user, verification: null }] : prevS.drivers;
      driverLogged = sess.user.id;
    }
    if (role === 'admin') {
      const [u, wd, lg, ab, wk] = await Promise.all([
        get('users', () => client.users()),
        get('withdrawals', () => fetchJson('/withdrawals', sess.token)),
        get('ledger', () => fetchJson('/admin/ledger', sess.token)),
        get('bookings', () => fetchJson('/bookings', sess.token)),
        get('weeks', () => fetchJson('/admin/weeks', sess.token)),
      ]);
      weeks = wk ? (wk.weeks || []) : prevS.weeks; openWeek = wk ? (wk.open || null) : prevS.openWeek;
      if (u) {
        const all = u.users || [];
        drivers = all.filter(x => x.role === 'driver');
        passengers = all.filter(x => x.role === 'passenger');
        blockedPhones = all.filter(x => x.status === 'blocked').map(x => x.phone);
      } else { drivers = prevS.drivers; passengers = prevS.passengers; blockedPhones = prevS.blockedPhones; }
      withdrawals = wd ? (wd.withdrawals || []).map(w=>({...w,driverId:w.driver_id})) : prevS.withdrawals;
      ledger = lg ? (lg.ledger || []).map(mapLedger) : prevS.ledger;
      bookings = ab ? (ab.bookings || []).map(b => mapBooking(b, sess.user.id)) : prevS.bookings;
    }
    if (mySeq !== refreshSeq.current) return; // وصل رد أحدث بعد هذا الطلب: لا نكتب بيانات أقدم فوقه
    setS(prev => ({
      ...prev, ...out,
      drivers, passengers, blockedPhones, passengerBlocked: false, driverLogged,
      auth: { passengers, passengerId: role === 'passenger' ? sess.user.id : null, recovery: prev.auth.recovery },
      trips: out.trips, bookings, withdrawals, ledger, weeks, openWeek, complaints: out.complaints, seen: out.seen, settings: out.settings, loadedAt: Date.now(),
    }));
    if (vAtStart !== null) lastV.current = vAtStart;
    if (aAtStart) { const next = { ...(lastA.current || {}) }; for (const k of Object.keys(aAtStart)) { if (only && !only.has(k)) continue; if (failed.has(k)) { if (next[k] === undefined) next[k] = -1; continue; } next[k] = aAtStart[k]; } lastA.current = next; }
    setReady(true);
  }, [session]);

  // تحديث تلقائي كل ثانيتين دون إعادة تحميل الصفحة: نسأل الخادم عن رقم التغيير (طلب خفيف جداً)، ولا نعيد تحميل البيانات إلا إذا تغيّر.
  // لا يعمل والتبويب مخفي، ولا يبدأ طلباً جديداً قبل انتهاء السابق، ولا يلمس حقول النماذج المفتوحة لأن الحالة المحلية للنماذج منفصلة.
  const polling = useRef(0);
  useEffect(() => {
    if (!session?.token) { lastV.current = null; lastA.current = null; return; }
    let stop = false;
    const tick = async () => {
      if (stop || (typeof document !== 'undefined' && document.hidden)) return;
      // دورة عالقة أكثر من ١٥ ثانية (شبكة موبايل متقطعة) لا تمنع الدورات التالية
      if (polling.current && Date.now() - polling.current < 15000) return;
      const mine = Date.now(); polling.current = mine;
      try {
        const r = await fetchJson('/version', session.token);
        if (stop) return;
        // نشر جديد أثناء فتح التبويب: نعيد التحميل (مرة واحدة لكل نسخة، ولا نافذة حجز/دفع مفتوحة ولا إيصال مرفق ولا طلب جارٍ؛ إن وُجد شيء منها نؤجل إلى أول لحظة فراغ) كي لا يبقى كود قديم يعرض أرقاماً خاطئة
        if (r.b) { const me = (document.querySelector('script[src*="/assets/index-"]') as any)?.src?.split('/').pop(); if (me && me !== r.b && !document.querySelector('dialog.mead-modal[open]') && Object.keys((()=>{try{return JSON.parse(localStorage.getItem('mead.pendingIdem')||'{}')||{}}catch{return {}}})()).length===0 && ![...document.querySelectorAll('input[type=file]')].some((e:any)=>e.files&&e.files.length) && sessionStorage.getItem('mead.reload') !== r.b) { sessionStorage.setItem('mead.reload', r.b); location.reload(); return; } }
        if (r.a && lastA.current) {
          const changed = Object.keys(r.a).filter(k => r.a[k] !== lastA.current[k]);
          if (changed.length) await refresh(session, new Set(changed));
        } else if (lastV.current !== null && r.v !== lastV.current) await refresh();
      } catch {} finally { if (polling.current === mine) polling.current = 0; }
    };
    const jitter = Math.floor(Math.random() * 300);
    const iv = setInterval(tick, 2000 + jitter);
    // العودة للتطبيق أو رجوع الشبكة أو الصفحة من الذاكرة: تحديث فوري بدل انتظار الدورة
    const wake = () => { polling.current = 0; tick(); };
    const onVis = () => { if (!document.hidden) wake(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', wake); window.addEventListener('focus', wake); window.addEventListener('pageshow', wake);
    return () => { stop = true; clearInterval(iv); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('online', wake); window.removeEventListener('focus', wake); window.removeEventListener('pageshow', wake); };
  }, [session?.token]);

  // التحقق من الجلسة المحفوظة عند الفتح: رمز مرفوض = لا جلسة
  useEffect(() => {
    (async () => {
      const stored = loadSession();
      if (stored?.token) {
        client.setToken(stored.token);
        try {
          const user = await client.me();
          const sess = { token: stored.token, user };
          setSession(sess);
          await refresh(sess);
        } catch { localStorage.removeItem(KEY); await dropDevicePush(); }
      } else { await dropDevicePush(); }
      setAuthChecked(true);
      setReady(true);
    })();
  }, []);

  function adopt(token, user) {
    const sess = { token, user };
    localStorage.setItem(KEY, JSON.stringify(sess));
    setSession(sess);
    return refresh(sess).then(() => user);
  }
  // كلمة سر مؤقتة من الإدارة: لا جلسة تُفتح قبل تغييرها
  let pendingTemp: any = null;
  const login = (identifier, password) => client.login(identifier, password).then(r => {
    if (r.mustChange) { pendingTemp = r; const e: any = new Error('mustChange'); e.mustChange = true; throw e; }
    return adopt(r.token, r.user);
  });
  const forceChange = (current, next) => client.changePassword({ current, next }).then(() => adopt(pendingTemp.token, pendingTemp.user));
  const googleLogin = (credential, extra?) => client.googleLogin(credential, extra).then(r => r.needsProfile ? r : adopt(r.token, r.user).then(() => r));
  const completePhone = async phone => { client.setToken(session.token); const r = await client.updateMe({ phone }); const sess = { token: session.token, user: { ...session.user, ...r.user } }; localStorage.setItem(KEY, JSON.stringify(sess)); setSession(sess); };
  const googleLink = async credential => { client.setToken(session.token); return client.googleLink(credential); };
  const googleStatus = async () => { client.setToken(session.token); return client.googleStatus(); };
  const googleUnlink = async password => { client.setToken(session.token); return client.googleUnlink(password); };
  const googleConfig = () => client.googleConfig();
  const register = async value => { if(value.role==='driver'){await client.applyDriver(value);return login(value.phone,value.password);}return client.register(value).then(r=>adopt(r.token,r.user)); };
  async function logout() {
    await dropDevicePush();
    if (session) { client.setToken(session.token); await client.logout().catch(() => {}); }
    localStorage.removeItem(KEY);
    client.setToken(null);
    setSession(null);
    setS(prev => ({ ...emptyData(), theme: prev.theme }));
  }

  async function act(a, success = 'تم حفظ التغيير') {
    try {
      if (a.type === 'theme') { setS(prev => ({ ...prev, theme: prev.theme === 'light' ? 'dark' : 'light' })); return true; }
      if (a.type === 'silentRefresh') { try { await refresh(); } catch {} return true; }
      if (a.type === 'refresh') {await refresh();setToast('تم تحديث البيانات من الخادم');return true;}
      if (a.type === 'reset') { localStorage.clear(); location.reload(); return true; }
      if (a.type === 'markSeen') { if (session) { client.setToken(session.token); await client.markSeen(a.key, a.ids); } await refresh(undefined, new Set(['seen'])); return true; }
      if (a.type === 'passengerLogin' || a.type === 'driverLogin') { await login(a.value.identifier || a.value.phone, a.value.password); return true; }
      if (a.type === 'passengerLogout' || a.type === 'driverLogout') { await logout(); return true; }
      const tk = session?.token;
      if (!tk) { setToast('سجّل الدخول أولاً'); return false; }
      client.setToken(tk);
      switch (a.type) {
        case 'verify': await client.applyDriver(a.value || { name:a.name, phone:a.phone, password:a.password, documents:a.documents, photo:a.photo }); break;
        case 'driverPassword': case 'passengerPassword': await client.changePassword(a.value); break;
        case 'driverProfile': await client.updateMe({ phone: a.value.phone, car: a.value.car, plate: a.value.plate }); break;
        case 'driverDocuments': await client.saveDocuments(a.value);break;
        case 'driverPhoto': await client.updateMe({ photo: a.value }); break;
        case 'passengerUpdate': await client.updateMe(a.value); break;
        case 'passengerDelete': {const r=await fetch(API+'/api/me',{method:'DELETE',headers:{authorization:'Bearer '+tk}});const j=await r.json();if(!r.ok)throw new Error(j.error||'تعذر حذف الحساب');await logout();return true;}
        case 'book': await client.book({ trip_id: a.value.trip, stop: a.value.stop, seats: a.value.seats, name: a.value.name, phone: a.value.phone, sender:a.value.sender,method:a.value.method,landmark:a.value.landmark, ...(typeof a.value.receipt === 'string' ? { receipt: a.value.receipt } : {}) }); break;
        case 'review': await client.reviewBooking(a.id, a.status); break;
        case 'cancelBooking': await client.cancelBooking(a.id); break;
        case 'cancelTrip': await client.tripAction(a.id, 'cancel'); break;
        case 'start': await client.tripAction(a.id, 'start'); break;
        case 'arrive': await client.tripAction(a.id, 'arrive', { stop: a.stop }); break;
        case 'endTrip': await client.tripAction(a.id, 'end'); break;
        case 'recordRefund': await client.recordRefund(a.id, a.note); break;
        case 'confirmEnd': await client.tripAction(a.id, 'confirm-end'); break;
        case 'withdraw': await client.withdraw(a.value); break;
        case 'reviewWithdrawal': await client.reviewWithdrawal(a.id, a.status); break;
        case 'payout': await client.payout(a.id); break;
        case 'trip': await client.createTrip(a.value); break;
        case 'schedule': await client.scheduleTrips(a.value); break;
        case 'complaint': await client.complain(a.value.text); break;
        case 'reply': await client.replyComplaint(a.id, a.text); break;
        case 'solve': await client.solveComplaint(a.id); break;
        case 'driver': await client.setDriverStatus(a.id, a.status); break;
        case 'closeWeek': await client.closeWeek(); break;
        case 'fares': { const values = {}; for (const [k, v] of Object.entries(a.value)) values['routeFare:' + k] = v; await client.saveSettings(values); break; }
        case 'settings': await client.saveSettings(a.value); break;
        case 'resetPassword': {
          const r = await fetch(API + '/api/admin/users/' + a.id + '/reset-password', { method: 'POST', headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json' }, body: JSON.stringify({ reason: a.reason }) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || 'تعذر إصدار كلمة سر جديدة');
          setToast('أُصدرت كلمة سر مؤقتة صالحة ٢٤ ساعة وتم إنهاء كل جلسات الحساب');
          return j.password;
        }
        case 'block': {
          if (!a.phone) break;
          const u = (await client.users()).users.find(x => x.phone === a.phone);
          if (!u) throw new Error('الحساب غير موجود');
          const r=await fetch(API + '/api/admin/users/' + u.id + '/block', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tk }, body: JSON.stringify({ blocked: !s.blockedPhones.includes(a.phone) }) });
          const j=await r.json();if(!r.ok)throw new Error(j.error||'تعذر تغيير حالة الحساب');
          break;
        }
        default: throw new Error('الإجراء غير متاح في وضع الخادم');
      }
      if (success) setToast(success);
      await refresh();
      return true;
    } catch (e) { if (e.ambiguous) { try { await refresh(); } catch {} } setToast(e.message || 'خطأ في الاتصال'); return false; }
  }

  return <C.Provider value={{ s, act, notify: setToast, media, setMedia, clock, setClock, saved: { ready }, apiMode: true, preview: (tripId) => fetchJson('/trips/' + tripId + '/confirm-preview', session?.token), session, authChecked, login, forceChange, register, logout, googleLogin, completePhone, googleUnlink, googleLink, googleStatus, googleConfig }}>{children}{toast && <Toast text={toast} clear={() => setToast('')} />}</C.Provider>;
}
export const useApp = () => useContext(C);

async function fetchJson(path, token) {
  const r = await fetch(API + '/api' + path, { headers: { authorization: 'Bearer ' + token }, ...(typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(path === '/version' ? 5000 : 12000) } : {}) }); // مهلة: لا طلب معلّق للأبد
  if (r.status === 401 && authLostHandler) authLostHandler(token);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'خطأ');
  return r.json();
}

// الإشعار يُعرض في الطبقة العليا (popover) كي يظهر فوق النوافذ المنبثقة (dialog). قبل ذلك كان يختفي خلفها فيبدو الزر غير مستجيب.
function Toast({ text, clear }) {
  const r = useRef(null);
  useEffect(() => {
    const e = r.current;
    try { e.hidePopover(); } catch {}
    try { e.showPopover(); } catch {}
    const t = setTimeout(clear, 7000);
    return () => clearTimeout(t);
  }, [text]);
  return <div ref={r} popover="manual" className="mead-toast" role="alert" aria-live="assertive" onClick={clear}>{text}</div>;
}
