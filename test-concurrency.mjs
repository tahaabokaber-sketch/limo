process.env.MEAD_DEMO = '1';
import { createServer, seedAdmin } from './app/server.mjs';
import { DRV } from './test-docs.mjs';

const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api';
let passed = 0, failed = 0;
const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
const call = (m, p, { token, body, idem } = {}) => fetch(base + p, {
  method: m,
  headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(idem ? { 'idempotency-key': idem } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(async r => ({ status: r.status, json: await r.json() }));

const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const ADMIN = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const p = (await call('POST', '/auth/register', { body: { role: 'passenger', name: 'طه رزق', phone: '01011111111', password: 'pass123x-longpass-2026' } })).json;
const d = (await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'أحمد محمود', phone: '01033333333', password: 'driver1x-longpass-2026' } })).json.user;
await call('POST', '/admin/drivers/' + d.id + '/status', { token: ADMIN, body: { status: 'approved' } });
const tD = (await call('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json.token;
const trip = (await call('POST', '/trips', { token: tD, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '08:00', end: '09:00' } })).json.trips[0];

// ١٠ حجوزات متزامنة لآخر مقعدين: لا يتجاوز العدد السعة أبداً
const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
  call('POST', '/bookings', { token: p.token, body: { trip_id: trip.id, stop: 'الموقف', seats: 2 }, idem: 'c' + i })));
const success = results.filter(r => r.status === 200);
ok(success.length === 7, 'exactly 7 concurrent bookings of 2 seats fit capacity 14, got ' + success.length);
const occupiedSeats = db.prepare("SELECT COALESCE(SUM(seats),0) n FROM bookings WHERE trip_id=? AND status NOT IN ('rejected','cancelled')").get(trip.id).n;
ok(occupiedSeats === 14, 'occupied seats exactly 14, no oversell');

// أكمل واحد وركّبه ثم أنهِ الرحلة
const bk = success[0].json.booking.id;
await call('POST', '/bookings/' + bk + '/review', { token: ADMIN, body: { status: 'approved' } });
// الركوب قبل بدء الرحلة (متاح في open/enroute فقط)
// باقي الطلبات المعلقة تمنع confirm-end
await call('POST', '/trips/' + trip.id + '/start', { token: tD });
await call('POST', '/trips/' + trip.id + '/end', { token: tD });
ok((await call('POST', '/trips/' + trip.id + '/confirm-end', { token: ADMIN })).status === 400, 'confirm-end blocked while payments pending');
for (const r of success.slice(1)) await call('POST', '/bookings/' + r.json.booking.id + '/review', { token: ADMIN, body: { status: 'rejected' } });

// ٥ تأكيدات انتهاء متزامنة بمفاتيح مختلفة (جهازان يضغطان معاً): قيد واحد فقط
const ends = await Promise.all(Array.from({ length: 5 }, (_, i) =>
  call('POST', '/trips/' + trip.id + '/confirm-end', { token: ADMIN, idem: 'end-' + i })));
ok(ends.filter(r => r.status === 200).length === 1, 'only one concurrent confirm-end succeeds');
ok(db.prepare('SELECT COUNT(*) n FROM ledger WHERE trip_id=?').get(trip.id).n === 1, 'exactly one ledger entry for trip');

// ٥ طلبات سحب متزامنة بكامل الرصيد: واحد فقط ينجح
const wds = await Promise.all(Array.from({ length: 5 }, (_, i) =>
  call('POST', '/withdrawals', { token: tD, body: { amount: 60, method: 'فودافون كاش', dest: '01055555555' }, idem: 'w-' + i })));
ok(wds.filter(r => r.status === 200).length === 1, 'only one concurrent full-balance withdrawal succeeds');
ok(db.prepare("SELECT COUNT(*) n FROM withdrawals WHERE status='pending'").get().n === 1, 'exactly one pending withdrawal');


// رقم التغيير للتحديث التلقائي: يزيد مع الكتابة فقط، لا مع القراءة ولا الدخول، ويتطلب تسجيل دخول
{
  const v = async () => (await call('GET', '/version', { token: p.token })).json.v;
  ok((await call('GET', '/version')).status === 401, 'version requires login');
  const v0 = await v();
  await call('GET', '/trips', { token: p.token }); await call('POST', '/auth/login', { body: { identifier: '01011111111', password: 'pass123x-longpass-2026' } });
  ok(await v() === v0, 'reads and logins do not change the version');
  const t2 = (await call('POST', '/trips', { token: tD, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '10:00', end: '11:00' } })).json.trips[0];
  ok(await v() > v0, 'a successful write advances the version');
}
console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
