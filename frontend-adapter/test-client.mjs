// اختبار عميل الواجهة ضد الخادم المحلي: نفس دورة الاستخدام الكاملة
process.env.MEAD_DEMO = '1';
import { createServer, seedAdmin } from '../server.mjs';
import { createClient } from './api-client.mjs';

const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port;

let passed = 0, failed = 0;
const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };

const admin = createClient(base);
await admin.login('01000000000', 'admin-demo-123');
const passenger = createClient(base);
await passenger.register({ name: 'طه رزق', phone: '01011111111', password: 'pass123' });
const driver = createClient(base);
const d = await driver.applyDriver({ name: 'أحمد محمود', phone: '01033333333', password: 'driver1x' });
await admin.setDriverStatus(d.user.id, 'approved');
await driver.login('01033333333', 'driver1x');

const tm = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const { trips } = await driver.createTrip({ from: 'جهينة', to: 'الكوامل', date: tm, time: '08:00', end: '09:00' });
ok((await passenger.trips()).trips.length === 1, 'client: passenger lists open trip');

const { booking } = await passenger.book({ trip_id: trips[0].id, stop: 'عصارة سروجه', seats: 1 });
await admin.reviewBooking(booking.id, 'approved');
await passenger.board(booking.id, trips[0].id);
await driver.tripAction(trips[0].id, 'start');
await driver.tripAction(trips[0].id, 'end');
const ce = await admin.tripAction(trips[0].id, 'confirm-end');
ok(ce.ok, 'client: full cycle book→approve→board→start→end→confirm');

const w = await driver.wallet();
ok(w.available === 30, 'client: driver wallet shows 30 EGP');
const { withdrawal } = await driver.withdraw({ amount: 30, method: 'فودافون كاش', dest: '01055555555' });
await admin.reviewWithdrawal(withdrawal.id, 'transferred');
ok((await driver.wallet()).available === 0, 'client: withdrawal settles balance');

await passenger.markSeen('passenger:tickets@passenger:' + (await passenger.me()).id, [booking.id]);
const seen = await passenger.seen();
ok(Object.values(seen.seen).flat().includes(booking.id), 'client: seen state round-trips per account');

const stranger = createClient(base);
await stranger.register({ name: 'محمد أحمد', phone: '01022222222', password: 'pass123' });
ok((await stranger.bookings()).bookings.length === 0, 'client: other account isolated');

let err = null;
try { await stranger.withdraw({ amount: 5, method: 'فودافون كاش', dest: '01055555555' }); } catch (e) { err = e.message; }
ok(err === 'هذه العملية غير متاحة لهذا الحساب', 'client: Arabic error surfaces for forbidden action');

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
