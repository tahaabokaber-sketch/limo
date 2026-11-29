// نسخة العرض التجريبي (GitHub Pages): خادم وهمي داخل المتصفح ببيانات اصطناعية. لا يتصل بأي خادم ولا يحفظ شيئاً.
import raw from './demo-data.json';
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const fill = s => s.replaceAll('@@D0@@', day(0)).replaceAll('@@D1@@', day(1)).replaceAll('@@D2@@', day(2));
const DATA = JSON.parse(fill(JSON.stringify(raw)));
const ROLES = { passenger: '01077770001', driver: '01033330001', admin: '01270000000' };
const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const st = {}; // تعديلات الجلسة في الذاكرة فقط
const get = (role, p) => { const k = role + '|' + p; if (st[k]) return st[k]; const v = DATA[k]; return v ? (st[k] = JSON.parse(v)) : null; };
export const demoSession = role => { const me = get(role, '/me'); return { token: 'demo-' + role, user: me }; };
export function installDemoApi() {
  const real = window.fetch.bind(window);
  window.fetch = async (url, opt = {}) => {
    const u = new URL(typeof url === 'string' ? url : url.url, location.href);
    if (!u.pathname.includes('/api/')) return real(url, opt);
    const path = u.pathname.slice(u.pathname.indexOf('/api/') + 4), m = (opt.method || 'GET').toUpperCase();
    const auth = (opt.headers && (opt.headers.authorization || opt.headers.Authorization)) || '';
    const role = auth.startsWith('Bearer demo-') ? auth.slice(12) : null;
    let body = {}; try { body = opt.body ? JSON.parse(opt.body) : {}; } catch {}
    await new Promise(r => setTimeout(r, 120));
    if (path === '/auth/login') {
      const id = String(body.identifier || '').trim(); const r = Object.keys(ROLES).find(k => ROLES[k] === id);
      return r ? J({ token: 'demo-' + r, user: get(r, '/me') }) : J({ error: 'نسخة تجريبية: استخدم أحد الحسابات التجريبية في الشريط العلوي' }, 401);
    }
    if (path === '/auth/google/config') return J({ enabled: false });
    if (path === '/auth/recover/status') return J({ enabled: false });
    if (path === '/auth/logout') return J({ ok: true });
    if (path === '/version') { const me = document.querySelector('script[src*="/assets/index-"]')?.src?.split('/').pop(); const base = JSON.parse(DATA['admin|/version']); return J({ ...base, b: me || base.b }); }
    if (!role) return J({ error: 'سجّل الدخول' }, 401);
    const trips = () => get(role, '/trips') || { trips: [] };
    if (m === 'GET') {
      if (path.startsWith('/trips/') && path.endsWith('/confirm-preview')) { const t = trips().trips.find(x => path.includes(x.id)); return J({ ok: true, trip: t || null, fare: 35 }); }
      const g = get(role, path) ?? get(role === 'passenger' ? 'driver' : 'passenger', path);
      return J(g || {});
    }
    if (m === 'POST' && path === '/bookings') {
      const bs = get(role, '/bookings'); const tr = trips().trips.find(x => x.id === body.trip_id);
      const id = 'B' + Math.random().toString(16).slice(2, 8);
      const b = { id, trip_id: body.trip_id, passenger_id: get(role, '/me')?.id, name: body.name || 'مستخدم تجريبي', phone: body.phone || '', stop: body.stop || 'الموقف', seats: body.seats || 1, fare: 35 * (body.seats || 1), status: 'pending', boarded: 0, receipt: null, created_at: new Date().toISOString(), resolution: '', resolution_note: '', resolved_at: null, sender: body.sender || '', method: body.method || '', landmark: '', driver_phone: '01033330001', has_receipt: body.receipt ? 1 : 0 };
      bs.bookings.unshift(b); if (tr) tr.taken = (tr.taken || 0) + b.seats; return J({ booking: b, id });
    }
    if (m === 'POST' && /^\/bookings\/[^/]+\/cancel$/.test(path)) { const id = path.split('/')[2]; const b = get(role, '/bookings').bookings.find(x => x.id === id); if (b) { b.status = 'cancelled'; const tr = trips().trips.find(x => x.id === b.trip_id); if (tr) tr.taken = Math.max(0, tr.taken - b.seats); } return J({ ok: true }); }
    if (m === 'POST' && /^\/bookings\/[^/]+\/review$/.test(path)) { const id = path.split('/')[2]; const b = get(role, '/bookings').bookings.find(x => x.id === id); if (b && body.status) b.status = body.status; return J({ ok: true }); }
    if (m === 'POST' && path === '/trips') { const t = { id: 'M' + Math.random().toString(16).slice(2, 8), from_place: body.from_place || body.from || 'جهينة', to_place: body.to_place || body.to || 'الكوامل', date: body.date, time: body.time, end: body.end || '', driver_id: get(role, '/me')?.id, fare: 35, status: 'open', taken: 0, stops: [], ...body }; trips().trips.push(t); return J({ trip: t, id: t.id }); }
    if (m === 'PATCH' && path === '/me') { const me = get(role, '/me'); Object.assign(me, body); return J({ user: me }); }
    return J({ ok: true, demo: true });
  };
}
