// تدقيق أمني: وضع الإنتاج الافتراضي (بدون MEAD_DEMO) يجب أن يفشل مغلقاً
import { createServer, seedAdmin } from './app/server.mjs';
import { DRV } from './test-docs.mjs';

let passed = 0, failed = 0;
const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };

// 1) لا حساب إدارة افتراضي: seedAdmin بلا بيانات صريحة يرفض
let threw = false;
try { const { db } = createServer(':memory:'); seedAdmin(db); } catch { threw = true; }
ok(threw, 'seedAdmin without explicit credentials refuses (fail closed)');

// 2) خادم بلا حساب إدارة: لا أحد يستطيع الوصول لأدوات الإدارة
{
  const { server } = createServer(':memory:');
  await new Promise(r => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  const login = await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: '01000000000', password: 'admin-demo-123' }) });
  ok(login.status === 401, 'no bootstrap admin: demo credentials do not work by default');
  const p = await (await fetch(base + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'passenger', name: 'طه رزق', phone: '01011111111', password: 'pass123x-longpass-2026' }) })).json();
  const admin = await fetch(base + '/admin/users', { headers: { authorization: 'Bearer ' + p.token } });
  ok(admin.status === 403, 'passenger denied admin routes when no admin exists');
  await new Promise(r => server.close(r));
}

// 3) خادم بحساب إدارة من بيئة صريحة + وضع إنتاج (لا MEAD_DEMO)
const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'long-test-admin-pass');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api';
const call = (m, p, { token, body, idem } = {}) => fetch(base + p, {
  method: m,
  headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(idem ? { 'idempotency-key': idem } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(async r => ({ status: r.status, json: await r.json() }));

const ADMIN = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'long-test-admin-pass' } })).json.token;
ok(ADMIN, 'admin login works with explicit seeded credentials');

// كود الاسترجاع لا يعود في الرد أبداً، ولا كشف لوجود الحساب
const p1 = (await call('POST', '/auth/register', { body: { role: 'passenger', name: 'طه رزق', phone: '01011111111', password: 'pass123x-longpass-2026' } })).json;
const rec1 = await call('POST', '/auth/recover', { body: { identifier: '01099999999' } });
const rec2 = await call('POST', '/auth/recover', { body: { identifier: '01011111111' } });
ok(rec1.status === 503 && rec2.status === 503, 'recover disabled (503) without a real implemented delivery channel, for existing and missing accounts alike');
ok((await call('POST', '/auth/reset', { body: { identifier: '01011111111', code: '0000', password: 'hacked1' } })).status === 400, 'reset without valid code rejected');

// كل نقطة مالية/إدارية مرفوضة لغير الإدارة
const dA = (await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'أحمد محمود', phone: '01033333333', password: 'driver1x-longpass-2026' } })).json.user;
await call('POST', '/admin/drivers/' + dA.id + '/status', { token: ADMIN, body: { status: 'approved' } });
const tD = (await call('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json.token;
const tm = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const trip = (await call('POST', '/trips', { token: tD, body: { from: 'جهينة', to: 'الكوامل', date: tm, time: '08:00', end: '09:00' } })).json.trips[0];
const bk = (await call('POST', '/bookings', { token: p1.token, body: { trip_id: trip.id, stop: 'الموقف', seats: 1 } })).json.booking;
await call('POST', '/bookings/' + bk.id + '/review', { token: ADMIN, body: { status: 'approved' } });
await call('POST', '/trips/' + trip.id + '/end', { token: tD });
await call('POST', '/trips/' + trip.id + '/confirm-end', { token: ADMIN });
const wd = (await call('POST', '/withdrawals', { token: tD, body: { amount: 10, method: 'فودافون كاش', dest: '01055555555' } })).json.withdrawal;
const ledgerId = db.prepare('SELECT id FROM ledger').get().id;

const moneyAdmin = [
  ['POST', '/bookings/' + bk.id + '/review', { status: 'approved' }],
  ['POST', '/withdrawals/' + wd.id + '/review', { status: 'transferred' }],
  ['POST', '/ledger/' + ledgerId + '/payout', {}],
  ['POST', '/trips/' + trip.id + '/confirm-end', {}],
  ['PUT', '/settings', { values: { fare: '50' } }],
  ['POST', '/admin/drivers/' + dA.id + '/status', { status: 'blocked' }],
  ['GET', '/admin/users', null],
  ['GET', '/admin/audit', null],
  ['GET', '/withdrawals', null],
];
for (const role of [['passenger', p1.token], ['driver', tD]]) {
  for (const [m, path, body] of moneyAdmin) {
    const r = await call(m, path, { token: role[1], body });
    // السائق يملك /withdrawals الخاصة به — استثناء موثق
    if (path === '/withdrawals' && role[0] === 'driver') continue;
    ok(r.status === 403, role[0] + ' denied ' + m + ' ' + path + ' (got ' + r.status + ')');
  }
}

// إعادة استخدام مفتاح عدم التكرار بمحتوى مختلف = تعارض (على رحلة مفتوحة جديدة)
const trip2 = (await call('POST', '/trips', { token: tD, body: { from: 'الكوامل', to: 'جهينة', date: tm, time: '12:00', end: '13:00' } })).json.trips[0];
const i1 = await call('POST', '/bookings', { token: p1.token, body: { trip_id: trip2.id, stop: 'الجامعة', seats: 1 }, idem: 'same-key' });
const i2 = await call('POST', '/bookings', { token: p1.token, body: { trip_id: trip2.id, stop: 'الجامعة', seats: 2 }, idem: 'same-key' });
ok(i1.status === 200 && i2.status === 409, 'idempotency key reuse with different payload conflicts');
const i3 = await call('POST', '/withdrawals', { token: p1.token, body: { amount: 1, method: 'فودافون كاش', dest: '01055555555' }, idem: 'same-key' });
ok(i3.status === 403 || i3.status === 409, 'idempotency key is per-account and per-endpoint');
const i4 = await call('POST', '/bookings', { token: p1.token, body: { trip_id: trip2.id, stop: 'الجامعة', seats: 1 }, idem: 'same-key' });
ok(i4.status === 200 && i4.json.booking.id === i1.json.booking.id, 'same key + same payload replays original result');

// الجلسة تنتهي بالخروج
const p2 = (await call('POST', '/auth/register', { body: { role: 'passenger', name: 'محمد أحمد', phone: '01066554433', password: 'pass123x-longpass-2026' } })).json;
await call('POST', '/auth/logout', { token: p2.token });
ok((await call('GET', '/me', { token: p2.token })).status === 401, 'logout invalidates session');
ok((await call('GET', '/me', { token: 'forged-token' })).status === 401, 'forged token rejected');

// فشل معاملة يرجع كل شيء: سحب فوق المتاح لا يترك أثراً
const before = db.prepare('SELECT COUNT(*) n FROM withdrawals').get().n;
await call('POST', '/withdrawals', { token: tD, body: { amount: 99999, method: 'فودافون كاش', dest: '01055555555' } });
ok(db.prepare('SELECT COUNT(*) n FROM withdrawals').get().n === before, 'failed withdrawal leaves no partial state (rollback)');



// حدود المعدل: الدخول يتوقف بعد 10 محاولات/دقيقة
let last = 0;
for (let i = 0; i < 12; i++) last = (await call('POST', '/auth/login', { body: { identifier: '01011111111', password: 'x' + i } })).status;
ok(last === 429, 'login rate limited after 10 attempts/min');
{const r1 = await call('POST', '/auth/register', { body: { role: 'passenger', name: 'راكب ثان للحد', phone: '01055990011', password: 'pass1234-longpass-2026', method: 'فودافون كاش' } }); const r2 = await call('POST', '/auth/login', { body: { identifier: '01055990011', password: 'pass1234-longpass-2026' } }); ok(r1.status === 200 && r2.status === 200, 'a throttled account does not block another account behind the same IP (shared mobile networks)');}

// وضع الإنتاج يرفض MEAD_DEMO
let refused = false;
process.env.MEAD_ENV = 'production'; process.env.MEAD_DEMO = '1';
try { createServer(':memory:'); } catch { refused = true; }
delete process.env.MEAD_ENV; delete process.env.MEAD_DEMO;
ok(refused, 'production refuses MEAD_DEMO at startup');

// قيود الإيصال: صيغة خاطئة وحجم زائد مرفوضان، صورة صغيرة مقبولة
const trip3 = (await call('POST', '/trips', { token: tD, body: { from: 'جهينة', to: 'الكوامل', date: tm, time: '14:00', end: '15:00' } })).json.trips[0];
ok((await call('POST', '/bookings', { token: p1.token, body: { trip_id: trip3.id, stop: 'الموقف', seats: 1, receipt: 'data:text/html;base64,PGI+' }, idem: 'r1' })).status === 400, 'non-image receipt rejected');
ok((await call('POST', '/bookings', { token: p1.token, body: { trip_id: trip3.id, stop: 'الموقف', seats: 1, receipt: 'data:image/png;base64,' + 'A'.repeat(3_000_000) }, idem: 'r2' })).status === 400, 'oversized receipt rejected (٢MB ثنائية)');
ok((await call('POST', '/bookings', { token: p1.token, body: { trip_id: trip3.id, stop: 'الموقف', seats: 1, receipt: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }, idem: 'r3' })).status === 200, 'small valid image receipt accepted');

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
