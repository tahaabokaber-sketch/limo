// تحديث موجّه: كل عملية كتابة تزيد عدّادات «مناطق» البيانات التي تخص من يراها فقط، فلا يعيد كل متصفح تحميل كل شيء مع كل تغيير.
// القاعدة الآمنة: أي مسار كتابة غير مذكور هنا يزيد كل المناطق للجميع (السلوك القديم). العدّادات في الذاكرة وتبدأ من وقت الإقلاع، فبعد أي إعادة تشغيل يعيد كل متصفح التحميل مرة واحدة.
export const AREAS = ['me', 'settings', 'trips', 'complaints', 'bookings', 'users', 'withdrawals', 'ledger', 'weeks'];
const ROLE_AREAS = {
  passenger: ['me', 'settings', 'trips', 'complaints', 'bookings'],
  driver: ['me', 'settings', 'trips', 'complaints', 'bookings', 'ledger', 'withdrawals'],
  admin: AREAS,
};
const BASE = Date.now();
const cnt = new Map();
const inc = k => cnt.set(k, (cnt.get(k) || 0) + 1);
// scope: '*' الجميع، 'admin' | 'passenger' | 'driver' حسب الدور، أو u:<id> لحساب واحد
const bump = (area, scope) => inc(area + '|' + scope);
export function bumpAll() { for (const a of AREAS) bump(a, '*'); }
export function areaValues(user) {
  const out = {};
  for (const a of ROLE_AREAS[user.role] || []) out[a] = BASE + (cnt.get(a + '|*') || 0) + (cnt.get(a + '|' + user.role) || 0) + (cnt.get(a + '|u:' + user.id) || 0);
  return out;
}
const U = id => 'u:' + id;
export function invalidate(db, req, url, actor, body) {
  const m = req.method, path = url.pathname.replace(/^\/api/, ''), P = req.params || {};
  const aid = actor?.id;
  const tripAud = tripId => {
    const t = db.prepare('SELECT driver_id FROM trips WHERE id=?').get(tripId);
    const ps = db.prepare('SELECT DISTINCT passenger_id FROM bookings WHERE trip_id=?').all(tripId).map(r => r.passenger_id);
    return { driver: t?.driver_id, passengers: ps };
  };
  const tripsChanged = driver => { bump('trips', 'passenger'); bump('trips', 'admin'); if (driver) bump('trips', U(driver)); };
  const bookingsFor = (tripId, extra = []) => {
    const a = tripAud(tripId); bump('bookings', 'admin'); if (a.driver) bump('bookings', U(a.driver));
    for (const p of [...a.passengers, ...extra]) bump('bookings', U(p));
  };
  let r;
  if (path === '/bulletin' || path.startsWith('/admin/bulletin')) return; // الواجهة تسأل عن النشرة بنفسها وهي لا تمس بقية البيانات
  if (path === '/auth/register' || path === '/auth/driver/apply') { bump('users', 'admin'); return; }
  if ((r = /^\/admin\/drivers\/([^/]+)\/status$/.exec(path))) { bump('users', 'admin'); bump('me', U(P.id)); bump('trips', '*'); return; }
  if (/^\/admin\/users\/[^/]+\/(reset-password|block)$/.test(path)) { bump('users', 'admin'); bump('me', U(P.id)); return; }
  if (path === '/settings' && m === 'PUT') { bump('settings', '*'); return; }
  if (path === '/complaints') { bump('complaints', 'admin'); bump('complaints', U(aid)); return; }
  if (/^\/complaints\/[^/]+\/(solve|reply)$/.test(path)) { bump('complaints', 'admin'); const c = db.prepare('SELECT user_id FROM complaints WHERE id=?').get(P.id); if (!c) return bumpAll(); bump('complaints', U(c.user_id)); return; }
  if (path === '/me/documents' || path === '/me/password' || (path === '/me' && m === 'PATCH')) {
    bump('me', U(aid)); bump('users', 'admin'); if (actor?.role === 'driver') { bump('trips', '*'); } return;
  }
  if (path === '/auth/recover' || path === '/auth/reset') { bump('users', 'admin'); return; }
  if (path === '/withdrawals') { bump('withdrawals', 'admin'); bump('withdrawals', U(aid)); bump('ledger', U(aid)); return; }
  if (/^\/withdrawals\/[^/]+\/review$/.test(path)) {
    const w = db.prepare('SELECT driver_id FROM withdrawals WHERE id=?').get(P.id); if (!w) return bumpAll();
    for (const a of ['withdrawals', 'ledger']) { bump(a, 'admin'); bump(a, U(w.driver_id)); } bump('weeks', 'admin'); return;
  }
  if (/^\/ledger\/[^/]+\/payout$/.test(path)) {
    const l = db.prepare('SELECT driver_id FROM ledger WHERE id=?').get(P.id); if (!l) return bumpAll();
    for (const a of ['withdrawals', 'ledger']) { bump(a, 'admin'); bump(a, U(l.driver_id)); } bump('weeks', 'admin'); return;
  }
  if (path === '/trips' || path === '/trips/schedule') { tripsChanged(aid); return; }
  if ((r = /^\/trips\/([^/]+)\/(start|arrive|end|cancel|confirm-end)$/.exec(path))) {
    const a = tripAud(P.id); tripsChanged(a.driver); bookingsFor(P.id);
    if (r[2] === 'confirm-end') { for (const x of ['ledger', 'withdrawals']) { bump(x, 'admin'); if (a.driver) bump(x, U(a.driver)); } bump('weeks', 'admin'); }
    return;
  }
  // المحادثات والتقييمات تُقرأ مباشرة من الواجهة عند فتحها، فلا تُحدّث نسخة بيانات أحد
  if (/^\/(chats\/|admin\/chats\/|admin\/chat-mutes|ratings\/|trips\/[^/]+\/rate$)/.test(path)) return;
  if (path === '/bookings' && m === 'POST') {
    const a = tripAud(body?.trip_id); tripsChanged(a.driver); bookingsFor(body?.trip_id, [aid]); return;
  }
  if ((r = /^\/bookings\/([^/]+)\/(review|cancel|record-refund)$/.exec(path))) {
    const b = db.prepare('SELECT trip_id, passenger_id FROM bookings WHERE id=?').get(P.id); if (!b) return bumpAll();
    const a = tripAud(b.trip_id); tripsChanged(a.driver); bookingsFor(b.trip_id, [b.passenger_id]);
    if (r[2] !== 'review') { bump('ledger', 'admin'); } return;
  }
  if (path === '/admin/weeks/close') { bump('weeks', 'admin'); bump('ledger', 'admin'); return; }
  if (/^\/admin\/review\//.test(path)) { bump('bookings', 'admin'); return; }
  bumpAll(); // مسار كتابة غير معروف: السلوك القديم الآمن
}
