process.env.MEAD_DEMO = '1';
import { createServer, seedAdmin } from './app/server.mjs';
import { DRV } from './test-docs.mjs';

const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api';

let passed = 0, failed = 0;
const ok = (cond, name) => { if (cond) { passed++; } else { failed++; console.log('FAIL: ' + name); } };

async function call(method, path, { token, body, idem } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(idem ? { 'idempotency-key': idem } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, replay: res.headers.get('x-idempotent-replay'), json: await res.json() };
}

const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const ADMIN = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;

// تسجيل عميلين وسائقين — عزل الحسابات
const p1 = (await call('POST', '/auth/register', { body: { role: 'passenger', name: 'طه رزق', phone: '01011111111', password: 'pass123x-longpass-2026' } })).json;
const p2 = (await call('POST', '/auth/register', { body: { role: 'passenger', name: 'محمد أحمد', phone: '01022222222', password: 'pass123x-longpass-2026' } })).json;
ok(p1.token && p2.token, 'register two passengers');
ok((await call('POST', '/auth/register', { body: { role: 'passenger', name: 'طه رزق', phone: '01011111111', password: 'x12345ab-longpass-2026' } })).status === 400, 'duplicate phone rejected');

const dA = (await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'أحمد محمود', phone: '01033333333', password: 'driver1x-longpass-2026' } })).json.user;
const dB = (await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'سائق آخر', phone: '01044444444', password: 'driver2x-longpass-2026' } })).json.user;
const pendLogin = await call('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } });
ok(pendLogin.status === 200, 'pending driver can login but not operate');
ok((await call('POST', '/trips', { token: pendLogin.json.token, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '06:00', end: '07:00' } })).status === 403, 'pending driver cannot create trips');
await call('POST', '/admin/drivers/' + dA.id + '/status', { token: ADMIN, body: { status: 'approved' } });
await call('POST', '/admin/drivers/' + dB.id + '/status', { token: ADMIN, body: { status: 'approved' } });
const tA = (await call('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json.token;
const tB = (await call('POST', '/auth/login', { body: { identifier: '01044444444', password: 'driver2x-longpass-2026' } })).json.token;
ok(tA && tB, 'approved drivers login');

// إنشاء رحلتين
const trip1 = (await call('POST', '/trips', { token: tA, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '08:00', end: '09:00' } })).json.trips[0];
const trip2 = (await call('POST', '/trips', { token: tB, body: { from: 'الكوامل', to: 'جهينة', date: tomorrow, time: '10:00', end: '11:00' } })).json.trips[0];
ok(trip1 && trip2 && trip1.fare === 35, 'trips created with configured fare');
ok((await call('POST', '/trips', { token: tA, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '08:30', end: '09:30' } })).status === 400, 'overlapping trip rejected');

// عزل الرحلات: السائق B لا يرى رحلات A ولا يديرها
ok((await call('GET', '/trips', { token: tB })).json.trips.every(t => t.driver_id === dB.id), 'driver sees only own trips');
ok((await call('POST', '/trips/' + trip1.id + '/start', { token: tB })).status === 403, 'driver B cannot start driver A trip');
ok((await call('GET', '/trips', { token: p1.token })).json.trips.length === 2, 'passenger sees open trips');

// حجز + عدم تكرار بنفس المفتاح
const bkReq = { token: p1.token, body: { trip_id: trip1.id, stop: 'عصارة سروجه', seats: 2 }, idem: 'book-1' };
const b1 = await call('POST', '/bookings', bkReq);
const b1r = await call('POST', '/bookings', bkReq);
ok(b1.status === 200 && b1r.replay === '1' && b1r.json.booking.id === b1.json.booking.id, 'idempotent booking replay, no duplicate');
ok((await call('GET', '/bookings', { token: p2.token })).json.bookings.length === 0, 'passenger B sees no bookings of A');

// قدرة المقاعد: 14
ok((await call('POST', '/bookings', { token: p2.token, body: { trip_id: trip1.id, stop: 'الموقف', seats: 13 } })).status === 400, 'capacity 14 enforced server-side');

// مراجعة الدفع وركوب
await call('POST', '/bookings/' + b1.json.booking.id + '/review', { token: ADMIN, body: { status: 'approved' } });
ok((await call('POST', '/bookings/' + b1.json.booking.id + '/review', { token: ADMIN, body: { status: 'approved' } })).status === 400, 'double review rejected');

// إنهاء الرحلة وتأكيد الإدارة — قيد واحد فقط مهما تكرر
await call('POST', '/trips/' + trip1.id + '/start', { token: tA });
await call('POST', '/trips/' + trip1.id + '/end', { token: tA });
const ce = { token: ADMIN, idem: 'ce-1' };
const e1 = await call('POST', '/trips/' + trip1.id + '/confirm-end', ce);
const e2 = await call('POST', '/trips/' + trip1.id + '/confirm-end', ce);
ok(e1.json.seats === 2 && e1.json.ledger, 'confirm-end credits ledger once');
ok(e2.replay === '1' && e2.json.ledger === e1.json.ledger, 'idempotent confirm-end replay');
ok((await call('POST', '/trips/' + trip1.id + '/confirm-end', { token: ADMIN })).status === 400, 'non-idempotent repeat confirm-end rejected (UNIQUE trip ledger)');
const w1 = (await call('GET', '/wallet', { token: tA })).json;
ok(w1.available === 60 && w1.total === 60, 'driver A wallet 60 EGP (2 seats x 30)');
ok((await call('GET', '/wallet', { token: tB })).json.total === 0, 'driver B wallet isolated');

// سحب: حجز معلق يقلل المتاح؛ رفض يحرره
const wd1 = (await call('POST', '/withdrawals', { token: tA, body: { amount: 40, method: 'فودافون كاش', dest: '01055555555' }, idem: 'wd-1' })).json.withdrawal;
ok((await call('GET', '/wallet', { token: tA })).json.available === 20, 'pending hold reduces available');
ok((await call('POST', '/withdrawals', { token: tA, body: { amount: 25, method: 'فودافون كاش', dest: '01055555555' } })).status === 400, 'over-available withdrawal rejected');
// التسوية القديمة محمية من الحجز المعلق
const ledgerId = w1.entries[0].id;
ok((await call('POST', '/ledger/' + ledgerId + '/payout', { token: ADMIN })).status === 400, 'legacy payout blocked by pending hold');
// تحويل السحب: يستهلك القيد جزئياً (40 من 60)
await call('POST', '/withdrawals/' + wd1.id + '/review', { token: ADMIN, body: { status: 'transferred' } });
const w2 = (await call('GET', '/wallet', { token: tA })).json;
ok(w2.available === 20 && w2.total === 60, 'partial split: 40 consumed, 20 remains');
ok((await call('POST', '/withdrawals/' + wd1.id + '/review', { token: ADMIN, body: { status: 'transferred' } })).status === 400, 'double withdrawal review rejected');
// دفع مضاعف عبر التسوية القديمة مستحيل: الجزء المحوّل مسوّى
ok(w2.entries.filter(e => e.paid).reduce((n, e) => n + e.driver_amount, 0) === 40, 'paid entries exactly 40, no double-pay');

// اتشاف لكل حساب: B لا يمسح عدّادات A
await call('POST', '/seen/mark', { token: p1.token, body: { key: 'passenger:tickets@passenger:' + p1.user.id, ids: [b1.json.booking.id] } });
const seenB = (await call('GET', '/seen', { token: p2.token })).json.seen;
const seenA = (await call('GET', '/seen', { token: p1.token })).json.seen;
ok(Object.keys(seenB).length === 0 && seenA['passenger:tickets@passenger:' + p1.user.id]?.length === 1, 'seen state isolated per account');

// صلاحيات
ok((await call('GET', '/admin/users', { token: p1.token })).status === 403, 'passenger cannot list users');
ok((await call('GET', '/trips')).status === 401, 'anonymous rejected');
ok((await call('POST', '/auth/login', { body: { identifier: '01011111111', password: 'wrong' } })).status === 401, 'wrong password rejected');

// استرجاع كلمة المرور
const rec = (await call('POST', '/auth/recover', { body: { identifier: '01022222222' } })).json.dev_code;
await call('POST', '/auth/reset', { body: { identifier: '01022222222', code: rec, password: 'newpass1-longpass-2026' } });
ok((await call('POST', '/auth/login', { body: { identifier: '01022222222', password: 'newpass1-longpass-2026' } })).status === 200, 'password recovery works');

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
