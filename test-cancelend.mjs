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
  return { status: res.status, replay: res.headers.get('x-idempotent-replay'), json: await res.json().catch(() => ({})) };
}


const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const img = 'data:image/png;base64,' + PNG;
const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const ADMIN = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const d = (await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'سائق أول تجريبي', phone: '01033333333', password: 'driver1x-longpass-2026' } })).json.user;
await call('POST', '/admin/drivers/' + d.id + '/status', { token: ADMIN, body: { status: 'approved' } });
const TD = (await call('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json.token;
const reg = await call('POST', '/auth/register', { body: { role: 'passenger', name: 'سارة محمد أحمد', phone: '01077777777', password: 'pass123x-longpass-2026', method: 'فودافون كاش' } });
const TP = reg.json.token, P = reg.json.user;
const trip = async (time, end) => (await call('POST', '/trips', { token: TD, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time, end } })).json.trips[0];
const ledger = () => db.prepare('SELECT count(*) c FROM ledger').get().c;
const book = (tid, boarded, status = 'approved') => db.prepare("INSERT INTO bookings(id,trip_id,passenger_id,name,phone,stop,seats,fare,status,boarded) VALUES(?,?,?,?,?,?,?,?,?,?)").run('BK' + tid, tid, P.id, 'سارة محمد أحمد', '01077777777', 'محطة', 2, 35, status, boarded ? 1 : 0);

// الإلغاء: لا للراكب ولا للسائق، من الخادم
const t1 = await trip('08:00', '09:00');
book(t1.id, false, 'pending');
ok((await call('POST', '/bookings/BK' + t1.id + '/cancel', { token: TP })).status === 403, 'passenger booking cancel refused');
ok(db.prepare('SELECT status FROM bookings WHERE id=?').get('BK' + t1.id).status === 'pending', 'booking unchanged after refused cancel');
ok((await call('POST', '/bookings/BK' + t1.id + '/cancel', { token: TD })).status === 403, 'driver cannot cancel a booking');
ok((await call('POST', `/trips/${t1.id}/cancel`, { token: TD })).status === 403, 'driver trip cancel refused');
ok((await call('POST', `/trips/${t1.id}/cancel`, { token: TP })).status === 403, 'passenger trip cancel refused');
ok(db.prepare('SELECT status FROM trips WHERE id=?').get(t1.id).status === 'open', 'trip still open after refused cancels');

{const r=await call('POST', `/trips/${t1.id}/cancel`, { token: ADMIN, body: {} });
ok(r.status===400 && /حجز مدفوع أو بانتظار/.test(r.json.error||JSON.stringify(r.json)), 'admin cancel refused when trip has a held booking');
ok(db.prepare('SELECT status FROM trips WHERE id=?').get(t1.id).status==='open' && db.prepare('SELECT status FROM bookings WHERE id=?').get('BK'+t1.id).status==='pending','trip and booking untouched after admin cancel refusal');}

// تأكيد الإنهاء بلا ركاب صاعدين: يُغلق الرحلة بلا أرباح
const t2 = await trip('10:00', '11:00');
await call('POST', `/trips/${t2.id}/start`, { token: TD, body: {} });
await call('POST', `/trips/${t2.id}/end`, { token: TD, body: {} });
const c2 = await call('POST', `/trips/${t2.id}/confirm-end`, { token: ADMIN, body: {} });
ok(c2.status === 200 && c2.json.seats === 0 && c2.json.ledger === null, 'confirm-end with no riders succeeds with no ledger');
ok(db.prepare('SELECT status FROM trips WHERE id=?').get(t2.id).status === 'completed' && ledger() === 0, 'trip completed, zero earnings recorded');
ok((await call('POST', `/trips/${t2.id}/confirm-end`, { token: ADMIN, body: {} })).status === 400, 'second confirm on completed trip refused');

// لا كود ولا تأكيد ركوب: حجز معتمد في رحلة منتهية يُحتسب عند تأكيد الإدارة، ولا شيء يحجب التأكيد
const tb = await trip('11:00', '11:30'); book(tb.id, false);
ok((await call('POST', `/bookings/BK${tb.id}/board`, { token: TP, body: { code: tb.id } })).status === 404, 'board route no longer exists');
const t3 = await trip('12:00', '13:00'); book(t3.id, false);
await call('POST', `/trips/${t3.id}/start`, { token: TD, body: {} }); await call('POST', `/trips/${t3.id}/end`, { token: TD, body: {} });
ok(ledger() === 0, 'ending a trip creates no ledger by itself');

// قرار الإدارة: تسجيل رد المبلغ خارج التطبيق فقط
const bk3 = 'BK' + t3.id, rs = (id, o) => call('POST', `/bookings/${id}/record-refund`, o);
ok((await rs(bk3, { token: TD, body: { decision: 'refunded_outside', note: 'رددت المبلغ' } })).status === 403, 'driver cannot record a decision');
ok((await rs(bk3, { token: TP, body: { decision: 'refunded_outside', note: 'رددت المبلغ' } })).status === 403, 'passenger cannot record a decision');
ok((await rs(bk3, { token: ADMIN, body: { decision: 'refunded_outside', note: '' } })).status === 400, 'note required');
ok((await rs(bk3, { token: ADMIN, body: { decision: 'platform_keeps', note: 'غياب' } })).status === 400, 'no other decision (no-show/platform income) exists');
ok(db.prepare('SELECT resolution FROM bookings WHERE id=?').get(bk3).resolution === '', 'refused calls change nothing');
const ledBefore = ledger(), wdBefore = db.prepare('SELECT count(*) c FROM withdrawals').get().c;
const r3 = await rs(bk3, { token: ADMIN, body: { decision: 'refunded_outside', note: 'رددتها فودافون كاش' } });
ok(r3.status === 200 && r3.json.amount === 70, 'admin records refund done outside, amount 70 reported');
const b3 = db.prepare('SELECT status,resolution,resolution_note FROM bookings WHERE id=?').get(bk3);
ok(b3.status === 'approved' && b3.resolution === 'refunded_outside' && b3.resolution_note.length > 3, 'booking kept (approved) with the recorded decision and note');
ok(ledger() === ledBefore && db.prepare('SELECT count(*) c FROM withdrawals').get().c === wdBefore, 'recording creates no ledger entry and no withdrawal');
ok(db.prepare("SELECT count(*) c FROM audit_log WHERE action='recordRefund'").get().c === 1, 'decision audited');
ok((await rs(bk3, { token: ADMIN, body: { decision: 'refunded_outside', note: 'مرة ثانية' } })).status === 400, 'decision cannot be recorded twice');
const c3b = await call('POST', `/trips/${t3.id}/confirm-end`, { token: ADMIN, body: {} });
ok(c3b.status === 200 && ledger() === ledBefore && db.prepare('SELECT status FROM trips WHERE id=?').get(t3.id).status === 'completed', 'after the decision the trip closes with zero earnings');
ok(db.prepare('SELECT status FROM bookings WHERE id=?').get(bk3).status === 'approved', 'booking still visible as approved with its record after close');
{const ab=(await call('GET','/bookings',{token:ADMIN})).json.bookings.find(x=>x.id===bk3);
ok(ab && ab.resolution==='refunded_outside' && ab.resolution_note==='رددتها فودافون كاش' && ab.fare*ab.seats===70,'admin list carries the decision, note and amount inputs');
const db3=(await call('GET','/bookings',{token:TD})).json.bookings.find(x=>x.id===bk3);
ok(db3 && db3.resolution==='refunded_outside' && !('resolution_note' in db3),'driver list does not carry the admin note');}
ok((await rs('BK' + t1.id, { token: ADMIN, body: { decision: 'refunded_outside', note: 'تجربة' } })).status === 400, 'cannot record on a pending booking of an open trip');

// دفع معلق يمنع التأكيد
const t4 = await trip('14:00', '15:00'); book(t4.id, false, 'pending');
await call('POST', `/trips/${t4.id}/start`, { token: TD, body: {} }); await call('POST', `/trips/${t4.id}/end`, { token: TD, body: {} });
ok((await call('POST', `/trips/${t4.id}/confirm-end`, { token: ADMIN, body: {} })).status === 400, 'pending payment still blocks confirm');

// راكب صعد: قيد واحد، مستحق 2 x 30، ويمكن السحب
const t5 = await trip('16:00', '17:00'); book(t5.id, true);
await call('POST', `/trips/${t5.id}/start`, { token: TD, body: {} }); await call('POST', `/trips/${t5.id}/end`, { token: TD, body: {} });
const c5 = await call('POST', `/trips/${t5.id}/confirm-end`, { token: ADMIN, body: {} });
ok(c5.status === 200 && c5.json.seats === 2 && ledger() === 1, 'approved riders: one ledger entry');
const L = db.prepare('SELECT driver_amount,platform_amount FROM ledger').get();
ok(L.driver_amount === 60 && L.platform_amount === 10, 'driver 60 and platform 10 for 2 seats at 35 with share 30');
ok((await call('POST', `/trips/${t5.id}/confirm-end`, { token: ADMIN, body: {} })).status === 400 && ledger() === 1, 'no double ledger on repeat');
const w = await call('POST', '/withdrawals', { token: TD, body: { amount: 60, method: 'فودافون كاش', dest: '01012345678' } });
ok(w.status === 200, 'driver can request withdrawal of confirmed earnings');

// رحلة فيها راكب صعد وراكب دفع ولم يصعد (سُجّل رده): أرباح الصاعد فقط
const t6 = await trip('18:00', '19:00'); book(t6.id, true);
db.prepare("INSERT INTO bookings(id,trip_id,passenger_id,name,phone,stop,seats,fare,status,boarded) VALUES('BKX6',?,?,?,?,?,1,35,'approved',0)").run(t6.id, P.id, 'راكب آخر', '01088888888', 'محطة');
await call('POST', `/trips/${t6.id}/start`, { token: TD, body: {} }); await call('POST', `/trips/${t6.id}/end`, { token: TD, body: {} });
await rs('BKX6', { token: ADMIN, body: { decision: 'refunded_outside', note: 'رد خارجي' } });
const lb = ledger(); const c6 = await call('POST', `/trips/${t6.id}/confirm-end`, { token: ADMIN, body: {} });
ok(c6.status === 200 && ledger() === lb + 1 && c6.json.seats === 2, 'mixed trip: earnings only for the 2 seats without a recorded refund');
const t7 = await trip('20:00', '21:00'); book(t7.id, false);
await call('POST', `/trips/${t7.id}/start`, { token: TD, body: {} }); await call('POST', `/trips/${t7.id}/end`, { token: TD, body: {} });
const l7 = ledger(); const c7 = await call('POST', `/trips/${t7.id}/confirm-end`, { token: ADMIN, body: {} });
ok(c7.status === 200 && ledger() === l7 + 1 && c7.json.seats === 2, 'approved booking earns on admin confirm with no boarding step');

// معاينة التأكيد تطابق القيد المسجَّل، وتتبع إعداد نصيب السائق وليس رقمًا ثابتًا، وتستثني الحجز المردود
const prev = id => call('GET', `/trips/${id}/confirm-preview`, { token: ADMIN });
const t8 = await trip('22:00', '22:30'); book(t8.id, false);
db.prepare("INSERT INTO bookings(id,trip_id,passenger_id,name,phone,stop,seats,fare,status,boarded) VALUES('BKX8',?,?,?,?,?,3,35,'approved',0)").run(t8.id, P.id, 'راكب ثالث', '01099999999', 'محطة');
await call('POST', `/trips/${t8.id}/start`, { token: TD, body: {} }); await call('POST', `/trips/${t8.id}/end`, { token: TD, body: {} });
ok((await call('GET', `/trips/${t8.id}/confirm-preview`, { token: TD })).status === 403 && (await call('GET', `/trips/${t8.id}/confirm-preview`, { token: TP })).status === 403, 'preview is admin-only');
const pv1 = (await prev(t8.id)).json;
ok(pv1.seats === 5 && pv1.total === 175 && pv1.driver === 150 && pv1.platform === 25, 'preview at default share 30: 5 seats, 175 total, 150 driver, 25 platform');
ok((await call('PUT', '/settings', { token: ADMIN, body: { values: { driverShare: '25' } } })).status === 200, 'admin changes share (isolated test db)');
const pv2 = (await prev(t8.id)).json;
ok(pv2.driver === 125 && pv2.platform === 50 && pv2.share === 25, 'preview follows the setting: 125 driver, 50 platform');
await rs('BKX8', { token: ADMIN, body: { decision: 'refunded_outside', note: 'رد خارجي' } });
const pv3 = (await prev(t8.id)).json;
ok(pv3.seats === 2 && pv3.total === 70 && pv3.driver === 50 && pv3.platform === 20, 'refunded booking excluded from preview');
const c8 = await call('POST', `/trips/${t8.id}/confirm-end`, { token: ADMIN, body: {} });
const L8 = db.prepare('SELECT driver_amount,platform_amount,seats FROM ledger WHERE trip_id=?').get(t8.id);
ok(c8.status === 200 && L8.driver_amount === pv3.driver && L8.platform_amount === pv3.platform && L8.seats === pv3.seats, 'ledger equals the preview shown before confirming');
console.log(`${passed} passed, ${failed} failed`); server.close(); process.exit(failed ? 1 : 0);
